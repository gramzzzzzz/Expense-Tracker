#!/usr/bin/env python3
"""One-time import of an "Expenses" workbook (Google Sheets → File → Download → .xlsx) into a running Ledger.

    python scripts/import_sheet.py Expenses.xlsx --url http://localhost:8001

What it does:
  1. Reads every tab named like "November, 2026" (columns found by their header labels).
  2. Shows what it found: entries per tab, a totals check against the sheet's own totals, spelling variants,
     accounts that don't exist yet, trip-style sections, and rows without a date.
  3. Asks you: a date for each undated row, which spelling merges to apply, the tag name for each section.
  4. Writes everything through the app's normal sync API (signs in with your password). Nothing is written
     until you confirm. Running it again only adds rows that are not in the app yet.

No categories are set: the app learns categories from what you enter. Accounts that don't exist are created.
Needs: Python 3.10+ and openpyxl (`pip install openpyxl`).
"""
from __future__ import annotations

import argparse
import getpass
import hashlib
import http.cookiejar
import io
import json
import re
import sys
import time
import urllib.error
import urllib.request
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Callable

try:
    import openpyxl
except ImportError:  # pragma: no cover
    sys.exit("This script needs openpyxl: pip install openpyxl")

TAB_RE = re.compile(r"^\s*([A-Za-z]+),?\s+(\d{4})\s*$")
MONTHS = {m: i + 1 for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july",
                                          "august", "september", "october", "november", "december"])}
HEADERS = {"date": ("date",), "type": ("type",), "party": ("to", "from"), "means": ("means",),
           "account": ("account",), "amount": ("amount",), "breakdown": ("breakdown",), "comments": ("comment", "comments")}
TYPES = {"incoming": "Incoming", "outgoing": "Outgoing", "internal transfer": "Internal Transfer"}
SKIP_NOTES = re.compile(r"^\s*refer notes below\s*$", re.I)
TOTAL_RE = re.compile(r"total amount (spent|received)", re.I)
LINE_RE = re.compile(r"^\s*(-?\d+(?:\.\d+)?)\s*-\s*(.+)$")
SECTION_RE = re.compile(r"\b(expenses?|trip)\b.*$", re.I)
DEVICE = "sheet-import"


# ---------------------------------------------------------------- parsing
def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def text(v: Any) -> str:
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip()


def paise(v: Any) -> int | None:
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)):
        return int(round(v * 100))
    try:
        return int(round(float(str(v).replace("₹", "").replace(",", "").strip()) * 100))
    except ValueError:
        return None


def as_date(v: Any) -> str | None:
    if isinstance(v, datetime):
        return v.date().isoformat()
    if isinstance(v, date):
        return v.isoformat()
    if isinstance(v, str):
        m = re.match(r"^\s*(\d{1,2})/(\d{1,2})/(\d{4})\s*$", v)  # dd/mm/yyyy
        if m:
            return date(int(m.group(3)), int(m.group(2)), int(m.group(1))).isoformat()
    return None


def breakdown_line(t: str) -> dict:
    m = LINE_RE.match(t)
    return {"text": m.group(2).strip(), "amountPaise": int(round(float(m.group(1)) * 100))} if m else {"text": t}


@dataclass
class Cols:
    idx: dict[str, int]
    header_row: int


def find_header(ws) -> Cols | None:
    for r in range(1, 11):
        found: dict[str, int] = {}
        for c in range(1, min(ws.max_column, 30) + 1):
            label = norm(text(ws.cell(r, c).value))
            for key, words in HEADERS.items():
                if label and key not in found and label.split(" ")[0] in words:
                    found[key] = c
        if {"date", "type", "party", "amount"} <= found.keys():
            return Cols(found, r)
    return None


def parse_workbook(data: bytes) -> dict:
    """Rows, notes per month, sections (trip blocks), per-tab sheet totals, warnings."""
    try:
        wb = openpyxl.load_workbook(io.BytesIO(data), data_only=True)
    except Exception as e:  # noqa: BLE001
        raise ValueError(f"Not a readable .xlsx file ({e.__class__.__name__})") from None
    rows: list[dict] = []
    notes: dict[str, list[str]] = defaultdict(list)
    sections: list[dict] = []
    tabs: list[dict] = []
    warnings: list[str] = []
    for ws in wb.worksheets:
        m = TAB_RE.match(ws.title)
        if not m or m.group(1).lower() not in MONTHS:
            if ws.sheet_state == "visible":
                warnings.append(f"Skipped tab “{ws.title}” (not named like “November, 2026”).")
            continue
        month = f"{int(m.group(2)):04d}-{MONTHS[m.group(1).lower()]:02d}"
        cols = find_header(ws)
        if cols is None:
            warnings.append(f"Skipped tab “{ws.title}”: no header row with Date, Type, To/From and Amount.")
            continue
        cell = lambda r, k: ws.cell(r, cols.idx[k]).value if k in cols.idx else None  # noqa: E731
        totals: dict[str, Any] = {}
        last = section = None
        seen_totals = False
        for r in range(cols.header_row + 1, ws.max_row + 1):
            vals = {k: cell(r, k) for k in HEADERS}
            typ = TYPES.get(text(vals["type"]).lower())
            party, g = text(vals["party"]), text(vals["breakdown"])
            lines = [x.strip() for x in g.split("\n") if x.strip() and x.strip() != "-"]
            if typ:
                amount = paise(vals["amount"])
                if not amount or amount <= 0:
                    warnings.append(f"{ws.title} row {r}: no amount, skipped.")
                    last = None
                    continue
                last = {"key": f"{ws.title}#{r}", "tab": ws.title, "month": month, "row": r, "date": as_date(vals["date"]),
                        "type": typ, "party": party, "means": text(vals["means"]), "account": text(vals["account"]),
                        "amountPaise": amount, "lines": lines, "comments": text(vals["comments"]),
                        "section": section["key"] if section else None}
                rows.append(last)
                if section:
                    section["rows"].append(last["key"])
                continue
            if not any(text(v) for v in vals.values()):
                continue
            tm = TOTAL_RE.search(f"{party} {text(vals['means'])}")
            if tm:
                totals[tm.group(1).lower()] = vals["amount"]
                seen_totals, last, section = True, None, None
                continue
            if lines and not party and not text(vals["amount"]) and last is not None:
                last["lines"] += lines  # continuation row (merged cells or plain)
                continue
            if party and not text(vals["amount"]) and not g:
                if SKIP_NOTES.match(party):
                    continue
                nxt = any(TYPES.get(text(cell(rr, "type")).lower()) for rr in range(r + 1, min(r + 4, ws.max_row + 1)))
                if not seen_totals and nxt:
                    section = {"key": f"{ws.title}#{r}", "heading": party, "name": SECTION_RE.sub("", party).strip() or party, "rows": []}
                    sections.append(section)
                else:
                    notes[month].append(re.sub(r"^\s*note:\s*", "", party, flags=re.I))
                continue
            warnings.append(f"{ws.title} row {r}: not recognised, skipped ({party or g or '…'}).")
        tabs.append({"tab": ws.title, "month": month, "sheetSpent": totals.get("spent"), "sheetReceived": totals.get("received")})
    for r in rows:
        r["breakdown"] = [breakdown_line(t) for t in r.pop("lines")]
    return {"rows": rows, "notes": dict(notes), "sections": sections, "tabs": tabs, "warnings": warnings}


def merge_proposals(values: list[str]) -> tuple[dict[str, str], list[dict]]:
    """(automatic: spellings differing only in case/spaces/punctuation -> most used, proposals for similar names)."""
    groups: dict[str, Counter] = defaultdict(Counter)
    for v in values:
        if v.strip():
            groups[norm(v)][v.strip()] += 1
    canon = {k: sorted(c.items(), key=lambda kv: (-kv[1], not kv[0][:1].isupper(), kv[0]))[0][0] for k, c in groups.items()}
    auto = {sp: canon[k] for k, c in groups.items() for sp in c if sp != canon[k]}
    count = {k: sum(c.values()) for k, c in groups.items()}

    def variant(a: str, b: str) -> bool:
        ta, tb = a.split(), b.split()
        if not ta or ta == tb:
            return False
        if len(ta) == len(tb) and all(y.startswith(x) for x, y in zip(ta, tb)):
            return True
        return len(ta) < len(tb) and set(ta) <= set(tb)

    props = {}
    for a in groups:
        for b in groups:
            if a != b and variant(a, b):
                small, big = (a, b) if count[a] <= count[b] else (b, a)
                props[(canon[small], canon[big])] = {"from": canon[small], "to": canon[big], "count": count[small]}
    return auto, sorted(props.values(), key=lambda p: (p["to"], p["from"]))


def reconcile(parsed: dict) -> list[dict]:
    by = defaultdict(lambda: [0, 0, 0])
    for r in parsed["rows"]:
        b = by[r["tab"]]
        b[2] += 1
        if r["type"] == "Outgoing":
            b[0] += r["amountPaise"]
        elif r["type"] == "Incoming":
            b[1] += r["amountPaise"]
    out = []
    for t in parsed["tabs"]:
        s, rc = paise(t["sheetSpent"]), paise(t["sheetReceived"])
        sp, rv, n = by[t["tab"]]
        out.append({**t, "entries": n, "spent": sp, "received": rv,
                    "spentMatch": None if s is None else s == sp, "receivedMatch": None if rc is None else rc == rv})
    return out


# ---------------------------------------------------------------- building changes
def hlc(ms: int) -> str:
    return f"{ms:015d}-00000-{DEVICE}"


def build_ops(parsed: dict, dates: dict[str, str], merges: dict[tuple[str, str], str], tag_names: dict[str, str | None],
              existing: dict[str, dict[str, dict]], now_ms: int | None = None) -> tuple[list[dict], dict]:
    """Changes to send. `existing` = {entity: {id: data}} already in the app (records there are never overwritten)."""
    stamp = hlc(now_ms or int(time.time() * 1000))
    ops: list[dict] = []

    def op(entity: str, rid: str, fields: dict) -> None:
        if rid in existing.get(entity, {}):
            return
        h = hashlib.sha1(json.dumps([entity, rid, fields], sort_keys=True).encode()).hexdigest()[:20]
        ops.append({"opId": f"imp-{h}", "entity": entity, "id": rid, "fields": {k: [v, stamp] for k, v in fields.items()}})
        existing.setdefault(entity, {})[rid] = fields

    acct_ids = {norm(d.get("name", "")): rid for rid, d in existing.get("account", {}).items() if not d.get("deletedAt")}
    created_accounts = []
    names = {r["account"] for r in parsed["rows"] if r["account"]} | {r["party"] for r in parsed["rows"] if r["type"] == "Internal Transfer" and r["party"]}
    for name in sorted(names, key=norm):
        if norm(name) not in acct_ids:
            rid = f"acc-{slug(name)}"
            op("account", rid, {"name": name, "label": name, "color": "#64748b", "archived": False, "sort": len(acct_ids)})
            acct_ids[norm(name)] = rid
            created_accounts.append(name)
    have_means = {norm(d.get("name", "")) for d in existing.get("means", {}).values() if not d.get("deletedAt")}
    for name in sorted({merges.get(("means", r["means"]), r["means"]) for r in parsed["rows"] if r["means"]}):
        if norm(name) not in have_means:
            op("means", f"means-{slug(name)}", {"name": name, "archived": False, "sort": 500})
            have_means.add(norm(name))
    tag_of: dict[str, str] = {}
    for s in parsed["sections"]:
        name = tag_names.get(s["key"], s["name"])
        if not name:
            continue
        rid = f"tag-{hashlib.sha1(s['key'].encode()).hexdigest()[:12]}"
        op("tag", rid, {"name": name[:80], "emoji": "⛰", "color": "#0f766e", "kind": "trip", "activeMode": "off",
                        "archived": False, "description": s["heading"], "defaults": {}})
        for k in s["rows"]:
            tag_of[k] = rid
    n = 0
    for r in parsed["rows"]:
        rid = "imp-" + hashlib.sha1(r["key"].encode()).hexdigest()[:16]
        d = r["date"] or dates.get(r["key"])
        if not d:
            raise ValueError(f"{r['tab']} row {r['row']} has no date.")
        f: dict[str, Any] = {"date": d, "type": r["type"], "amountPaise": r["amountPaise"], "currency": "INR",
                             "accountId": acct_ids[norm(r["account"])], "means": merges.get(("means", r["means"]), r["means"]),
                             "breakdown": r["breakdown"], "comments": r["comments"], "categoryId": None,
                             "createdAt": f"{d}T00:{r['row'] // 60 % 60:02d}:{r['row'] % 60:02d}.000Z"}  # keeps sheet order within a day
        if r["type"] == "Internal Transfer":
            to = acct_ids.get(norm(r["party"]))
            f |= {"party": r["party"], "toAccountId": to}
            if not to or to == f["accountId"]:
                f |= {"type": "Outgoing", "toAccountId": None}  # same account on both sides: not a transfer
        else:
            f["party"] = merges.get(("party", r["party"]), r["party"])
        before = len(ops)
        op("entry", rid, f)
        if r["key"] in tag_of:
            op("entryTag", f"{rid}:{tag_of[r['key']]}", {"entryId": rid, "tagId": tag_of[r["key"]], "present": True})
        n += len(ops) > before
    notes = 0
    for month, texts in parsed["notes"].items():
        before = len(ops)
        op("monthNote", month, {"text": "\n".join(dict.fromkeys(texts))})
        notes += len(ops) > before
    return ops, {"entries": n, "notes": notes, "accounts": created_accounts, "tags": len(set(tag_of.values()))}


# ---------------------------------------------------------------- talking to the app
class Client:
    def __init__(self, url: str):
        self.url = url.rstrip("/")
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def post(self, path: str, body: dict) -> dict:
        req = urllib.request.Request(self.url + path, data=json.dumps(body).encode(), method="POST",
                                     headers={"Content-Type": "application/json", "X-Requested-With": "expense-tracker"})
        try:
            with self.opener.open(req, timeout=60) as r:
                if "json" not in r.headers.get("content-type", ""):
                    raise SystemExit(f"{self.url} did not answer like the Ledger API (a login page in front of it?). "
                                     "Run the script on the server against http://localhost:8001.")
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")[:300]
            raise SystemExit(f"{path}: HTTP {e.code} {detail}") from None
        except urllib.error.URLError as e:
            raise SystemExit(f"Can't reach {self.url}: {e.reason}") from None

    def login(self, password: str) -> None:
        self.post("/api/auth/login", {"password": password})

    def pull_all(self) -> dict[str, dict[str, dict]]:
        out: dict[str, dict[str, dict]] = defaultdict(dict)
        cursor = 0
        while True:
            r = self.post("/api/sync", {"deviceId": DEVICE, "cursor": cursor, "ops": [], "schema": 1})
            for c in r["changes"]:
                out[c["entity"]][c["id"]] = c["data"]
            cursor = r["cursor"]
            if not r["hasMore"]:
                return out

    def push(self, ops: list[dict]) -> tuple[int, list[dict]]:
        acked, rejected = 0, []
        for i in range(0, len(ops), 500):
            r = self.post("/api/sync", {"deviceId": DEVICE, "cursor": 10**12, "ops": ops[i:i + 500], "schema": 1})
            acked += len(r["acked"])
            rejected += r["rejected"]
        return acked, rejected


# ---------------------------------------------------------------- interactive flow
def rupees(p: int | None) -> str:
    return "—" if p is None else f"₹{p / 100:,.2f}"


def run(argv: list[str], ask: Callable[[str], str] = input, out=print) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("xlsx")
    ap.add_argument("--url", default="http://localhost:8001", help="address of the app (default http://localhost:8001)")
    ap.add_argument("--password", help="app password (asked if omitted)")
    ap.add_argument("--dry-run", action="store_true", help="show what would be imported, write nothing")
    ap.add_argument("--yes", action="store_true", help="no questions: needs --undated-date if rows have no date")
    ap.add_argument("--undated-date", help="date (YYYY-MM-DD) for every row without one, instead of asking")
    a = ap.parse_args(argv)

    with open(a.xlsx, "rb") as fh:
        parsed = parse_workbook(fh.read())
    rows = parsed["rows"]
    out(f"\nRead {len(rows)} entries from {len(parsed['tabs'])} tabs.")
    for w in parsed["warnings"]:
        out(f"  ! {w}")
    out("\nTotals check (✓ = same as the sheet's own total; #REF! etc. = the sheet's formula failed):")
    for t in reconcile(parsed):
        mark = lambda ok, sheet: "✓" if ok else ("✗ sheet " + rupees(paise(sheet)) if ok is False else str(sheet or "—"))  # noqa: E731
        out(f"  {t['tab']:<18} {t['entries']:>4}  spent {rupees(t['spent']):>15} {mark(t['spentMatch'], t['sheetSpent']):<18}"
            f" received {rupees(t['received']):>15} {mark(t['receivedMatch'], t['sheetReceived'])}")

    merges: dict[tuple[str, str], str] = {}
    for field, values in (("party", [r["party"] for r in rows if r["type"] != "Internal Transfer"]), ("means", [r["means"] for r in rows])):
        auto, props = merge_proposals(values)
        for a_, b_ in auto.items():
            merges[(field, a_)] = b_
        if auto:
            out(f"\n{'To/From' if field == 'party' else 'Means'}: merged automatically (case/space only): " + ", ".join(f"“{x}”→“{y}”" for x, y in auto.items()))
        for p in props:
            if a.yes:
                continue
            if ask(f"  Rename {field} “{p['from']}” ({p['count']} rows) to “{p['to']}”? [y/N] ").strip().lower() == "y":
                merges[(field, p["from"])] = p["to"]

    tag_names: dict[str, str | None] = {}
    for s in parsed["sections"]:
        out(f"\nSection “{s['heading']}” ({len(s['rows'])} entries) becomes a tag; the entries stay in their months.")
        if not a.yes:
            v = ask(f"  Tag name [{s['name']}] (or '-' for no tag): ").strip()
            tag_names[s["key"]] = None if v == "-" else (v or s["name"])

    dates: dict[str, str] = {}
    undated = [r for r in rows if not r["date"]]
    if undated:
        out(f"\n{len(undated)} row(s) have no date.")
        for r in undated:
            if a.undated_date:
                dates[r["key"]] = a.undated_date
                continue
            if a.yes:
                out("  Use --undated-date with --yes.")
                return 2
            near = sorted(x["date"] for x in rows if x["tab"] == r["tab"] and x["date"])
            hint = f" (dated rows in this tab: {near[0]} … {near[-1]})" if near else ""
            prev = list(dates.values())[-1] if dates else ""
            while True:
                v = ask(f"  {r['tab']} row {r['row']}: {r['party']} {rupees(r['amountPaise'])} "
                        f"{' · '.join(b['text'] for b in r['breakdown'])}{hint}\n    date YYYY-MM-DD{f' [{prev}]' if prev else ''}: ").strip() or prev
                if re.match(r"^\d{4}-\d{2}-\d{2}$", v):
                    try:
                        date.fromisoformat(v)
                        dates[r["key"]] = v
                        break
                    except ValueError:
                        pass
                out("    Please enter a date like 2026-11-18.")

    client = Client(a.url)
    client.login(a.password or getpass.getpass("App password: "))
    existing = client.pull_all()
    ops, summary = build_ops(parsed, dates, merges, tag_names, existing)
    out(f"\nWill add {summary['entries']} entries, {summary['notes']} month notes, {summary['tags']} tag(s).")
    if summary["accounts"]:
        out(f"Accounts not in the app yet will be created: {', '.join(summary['accounts'])}")
    if not ops:
        out("Nothing new to add (everything from this file is already in the app).")
        return 0
    if a.dry_run:
        out("Dry run: nothing written.")
        return 0
    if not a.yes and ask("\nWrite this to the app? [y/N] ").strip().lower() != "y":
        out("Cancelled. Nothing written.")
        return 1
    acked, rejected = client.push(ops)
    out(f"Done: {acked} change(s) written." + (f" {len(rejected)} refused: {rejected[0]['error']}" if rejected else ""))
    out("Open the app; it syncs the imported data automatically.")
    return 1 if rejected else 0


if __name__ == "__main__":
    sys.exit(run(sys.argv[1:]))
