"""Export to .xlsx in the sheet's layout (design doc 10.2). One row per entry; multi-line breakdowns inside G."""
from __future__ import annotations

import io
from collections import defaultdict
from datetime import date

import openpyxl
from openpyxl.styles import Alignment, Font
from openpyxl.worksheet.datavalidation import DataValidation

from app.dao.sqlite_repo import Repo

HEAD = ["Date", "Type (incoming/outgoing)", "To (Outgoing, Transfer) /From (Incoming)", "Means(through)", "Account",
        "Amount", "Breakdown", "Comments", "Category", "Tags", "Currency", "Original amount", "Rate"]
WIDTHS = [12, 22, 34, 28, 10, 15, 48, 36, 20, 22, 9, 15, 10]
INR = '[$₹]#,##0.00'


def _line(b: dict) -> str:
    if b.get("amountPaise") is not None:
        v = b["amountPaise"] / 100
        return f"{v:g} - {b.get('text', '')}"
    return b.get("text", "")


def build_export(repo: Repo, start: str | None = None, end: str | None = None, tag_ids: list[str] | None = None) -> bytes:
    recs = defaultdict(dict)
    for ch in repo.changes_since(0, 10**9):
        recs[ch["entity"]][ch["id"]] = ch["data"]
    alive = lambda d: not d.get("deletedAt")  # noqa: E731
    accounts = {k: v.get("name", "") for k, v in recs["account"].items()}
    cats = {k: v.get("name", "") for k, v in recs["category"].items() if alive(v)}
    tags = {k: v.get("name", "") for k, v in recs["tag"].items() if alive(v) and v.get("name")}
    entry_tags = defaultdict(list)
    for v in recs["entryTag"].values():
        if v.get("present") and v.get("tagId") in tags:
            entry_tags[v["entryId"]].append(v["tagId"])
    entries = [dict(v, id=k) for k, v in recs["entry"].items() if alive(v) and v.get("date") and v.get("type")
               and v.get("amountPaise") and (not start or v["date"] >= start) and (not end or v["date"] <= end)]
    entries.sort(key=lambda e: (e["date"], e.get("createdAt", "")))
    notes = {k: v.get("text", "") for k, v in recs["monthNote"].items() if v.get("text")}

    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    lists = wb.create_sheet("Lists")
    lists.sheet_state = "hidden"
    names = {"accounts": sorted({a for a in accounts.values() if a}), "means": sorted({v.get("name") for v in recs["means"].values() if alive(v) and v.get("name")}),
             "categories": sorted(set(cats.values()))}
    for col, (k, vals) in enumerate(names.items(), start=1):
        lists.cell(1, col, k)
        for i, v in enumerate(vals, start=2):
            lists.cell(i, col, v)

    def sheet(title: str, rows: list[dict], note: str | None) -> None:
        ws = wb.create_sheet(title[:31])
        ws.append(HEAD)
        for c in ws[1]:
            c.font = Font(bold=True)
        ws.freeze_panes = "A2"
        for i, w in enumerate(WIDTHS, start=1):
            ws.column_dimensions[openpyxl.utils.get_column_letter(i)].width = w
        for e in rows:
            party = e.get("party", "")
            if e["type"] == "Internal Transfer" and e.get("toAccountId"):
                party = accounts.get(e["toAccountId"], party)
            foreign = e.get("currency") and e["currency"] != "INR"
            ws.append([date.fromisoformat(e["date"]), e["type"], party, e.get("means", ""), accounts.get(e.get("accountId"), ""),
                       e["amountPaise"] / 100, "\n".join(_line(b) for b in e.get("breakdown") or []), e.get("comments", ""),
                       cats.get(e.get("categoryId") or "", ""), ", ".join(tags[t] for t in entry_tags.get(e["id"], [])),
                       e.get("currency", "INR"), (e.get("amountMinor") or 0) / 100 if foreign else None,
                       float(e["fxRate"]) if foreign and e.get("fxRate") else None])
            r = ws.max_row
            ws.cell(r, 1).number_format = "dd/mm/yyyy"
            ws.cell(r, 6).number_format = INR
            ws.cell(r, 7).alignment = Alignment(wrap_text=True, vertical="top")
            ws.cell(r, 13).number_format = "0.0000"
        last = max(ws.max_row, 2)
        dv = DataValidation(type="list", formula1='"Incoming,Outgoing,Internal Transfer"', allow_blank=True, showDropDown=False)
        dv.add("B2:B2000")
        ws.add_data_validation(dv)
        for col, key, rng in (("E", "accounts", "A"), ("D", "means", "B"), ("I", "categories", "C")):
            if names[key]:
                v = DataValidation(type="list", formula1=f"=Lists!${rng}$2:${rng}${len(names[key]) + 1}", allow_blank=True)
                v.error, v.showErrorMessage = "Pick from the list", key == "accounts"
                v.add(f"{col}2:{col}2000")
                ws.add_data_validation(v)
        spent_row = last + 3
        ws.cell(spent_row, 3, "Total Amount Spent")
        ws.cell(spent_row, 6, f'=SUMIF(B2:B{last},"Outgoing",F2:F{last})').number_format = INR
        ws.cell(spent_row + 1, 3, "Total Amount Received")
        ws.cell(spent_row + 1, 6, f'=SUMIF(B2:B{last},"Incoming",F2:F{last})').number_format = INR
        for i, line in enumerate((note or "").split("\n")):
            if line.strip():
                ws.cell(spent_row + 3 + i, 3, line)

    months = defaultdict(list)
    for e in entries:
        months[e["date"][:7]].append(e)
    for m in sorted(set(months) | {k for k in notes if (not start or k >= start[:7]) and (not end or k <= end[:7])}):
        y, mo = int(m[:4]), int(m[5:])
        sheet(date(y, mo, 1).strftime("%B, %Y"), months.get(m, []), notes.get(m))
    for tid in tag_ids or []:
        if tid in tags:
            sheet(f"Tag - {tags[tid]}", [e for e in entries if tid in entry_tags.get(e["id"], [])], None)
    exp = wb.create_sheet("Expected")
    exp.append(["Party", "Direction", "Amount", "Expected date", "Settled", "Status", "Comments"])
    for c in exp[1]:
        c.font = Font(bold=True)
    settled = defaultdict(int)
    for s in recs["settlement"].values():
        # A settlement counts only while its payment entry exists (same rule as the app).
        if alive(s) and s.get("entryId") in recs["entry"] and alive(recs["entry"][s["entryId"]]):
            settled[s["expectedId"]] += s.get("amountPaise", 0)
    for k, v in recs["expected"].items():
        if not alive(v) or not v.get("party"):
            continue
        got = settled[k]
        status = "written off" if v.get("writtenOffAt") else "settled" if got >= v["amountPaise"] else "partly settled" if got else "open"
        exp.append([v["party"], "owed to me" if v.get("direction") == "in" else "I owe", v["amountPaise"] / 100,
                    date.fromisoformat(v["expectedDate"]) if v.get("expectedDate") else None, got / 100, status, v.get("comments", "")])
        exp.cell(exp.max_row, 3).number_format = INR
        exp.cell(exp.max_row, 5).number_format = INR
    wb.move_sheet("Lists", offset=len(wb.sheetnames))
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
