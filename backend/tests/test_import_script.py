"""The one-time import script (scripts/import_sheet.py) on a made-up workbook."""
import importlib.util
import io
import sys
from pathlib import Path

import openpyxl
import pytest

from sample_sheet import build

spec = importlib.util.spec_from_file_location("import_sheet", Path(__file__).parents[2] / "scripts" / "import_sheet.py")
imp = importlib.util.module_from_spec(spec)
sys.modules["import_sheet"] = imp  # dataclasses need the module registered
spec.loader.exec_module(imp)


@pytest.fixture(scope="module")
def parsed():
    return imp.parse_workbook(build())


def test_parse_structure(parsed):
    rows = parsed["rows"]
    assert len(rows) == 15
    shop = next(r for r in rows if r["party"] == "Shopsite")
    assert [b.get("amountPaise") for b in shop["breakdown"]] == [150000, 104950, -5000]
    atm = next(r for r in rows if r["means"] == "ATM")  # merged-cell block
    assert [b["text"] for b in atm["breakdown"]] == ["Parking", "Market"]
    june = next(r for r in rows if r["tab"] == "June, 2025")
    assert june["breakdown"] == []  # "-" means no breakdown
    assert sum(1 for r in rows if not r["date"]) == 3
    (sec,) = parsed["sections"]
    assert sec["name"] == "Goa" and len(sec["rows"]) == 3
    assert parsed["notes"] == {"2026-11": ["Goa trip expenses are in December's tab"]}
    assert parsed["warnings"] == []


def test_totals_check(parsed):
    rec = {t["tab"]: t for t in imp.reconcile(parsed)}
    assert rec["June, 2025"]["spentMatch"] is None and rec["June, 2025"]["sheetSpent"] == "#REF!"
    assert all(t["spentMatch"] is not False and t["receivedMatch"] is not False for t in rec.values())
    assert rec["November, 2026"]["spent"] == 1654883


def test_spelling_merges():
    auto, props = imp.merge_proposals(["Corner Fuels", "Corner Fuels ", "corner fuels", "Broker SEC", "Broker Securities", "Broker Securities"])
    assert auto == {"corner fuels": "Corner Fuels"}
    assert {"from": "Broker SEC", "to": "Broker Securities", "count": 1} in props


def test_build_ops_creates_accounts_no_categories_and_is_idempotent(parsed, svc):
    dates = {r["key"]: "2026-11-20" for r in parsed["rows"] if not r["date"]}
    ops, summary = imp.build_ops(parsed, dates, {}, {}, {})
    assert summary["accounts"] == ["Alpha Bank", "Beta Bank"] and summary["entries"] == 15 and summary["tags"] == 1
    res = svc.apply_ops(ops, imp.DEVICE, 0)
    assert res.rejected == []
    data = {}
    for c in svc.repo.changes_since(0, 10**6):
        data.setdefault(c["entity"], {})[c["id"]] = c["data"]
    entries = list(data["entry"].values())
    assert all(e["categoryId"] is None for e in entries)  # categories are learned in the app, never guessed
    xfer = [e for e in entries if e["type"] == "Internal Transfer"]
    assert len(xfer) == 1 and xfer[0]["toAccountId"] == "acc-alpha-bank" and xfer[0]["accountId"] == "acc-beta-bank"
    assert len(data["entryTag"]) == 3
    with pytest.raises(ValueError, match="no date"):
        imp.build_ops(parsed, {}, {}, {}, {})
    ops2, summary2 = imp.build_ops(parsed, dates, {}, {}, data)  # second run: everything already there
    assert ops2 == [] and summary2["entries"] == 0


def test_interactive_run_dry(tmp_path, monkeypatch):
    f = tmp_path / "s.xlsx"
    f.write_bytes(build())
    out, answers = [], iter(["y", "Goa trip", "2026-11-18", "", "", ])
    class FakeClient:
        def __init__(self, url): pass
        def login(self, pw): assert pw == "pw"
        def pull_all(self): return {}
        def push(self, ops): raise AssertionError("dry run must not write")
    monkeypatch.setattr(imp, "Client", FakeClient)
    code = imp.run([str(f), "--password", "pw", "--dry-run"], ask=lambda q: next(answers, ""), out=out.append)
    text = "\n".join(out)
    assert code == 0 and "Will add 15 entries" in text and "Accounts not in the app yet will be created: Alpha Bank, Beta Bank" in text
    assert "Dry run" in text


def test_export_layout_and_round_trip(parsed, svc, tmp_path):
    from app.dao.sqlite_repo import Repo
    from app.services.export_service import build_export
    from app.services.sync_service import SyncService

    dates = {r["key"]: "2026-11-20" for r in parsed["rows"] if not r["date"]}
    svc.apply_ops(imp.build_ops(parsed, dates, {}, {}, {})[0], imp.DEVICE, 0)
    data = build_export(svc.repo)
    wb = openpyxl.load_workbook(io.BytesIO(data))
    ws = wb["July, 2025"]
    assert [c.value for c in ws[1]][:8] == ["Date", "Type (incoming/outgoing)", "To (Outgoing, Transfer) /From (Incoming)",
                                            "Means(through)", "Account", "Amount", "Breakdown", "Comments"]
    assert ws["A2"].number_format == "dd/mm/yyyy" and ws["F2"].number_format == '[$₹]#,##0.00'
    assert any("Incoming,Outgoing,Internal Transfer" in (dv.formula1 or "") for dv in ws.data_validations.dataValidation)
    labels = {ws.cell(r, 3).value: ws.cell(r, 6).value for r in range(1, ws.max_row + 1)}
    assert labels["Total Amount Spent"].startswith("=SUMIF(B2:B") and '"Outgoing"' in labels["Total Amount Spent"]
    shop = next(r for r in range(2, ws.max_row) if ws.cell(r, 3).value == "Shopsite")
    assert ws.cell(shop, 7).value.split("\n") == ["1500 - Headset", "1049.5 - Cable", "-50 - Card discount"]
    assert not list(ws.merged_cells.ranges)
    assert wb["Lists"].sheet_state == "hidden"
    # importing the export into an empty app gives the same entries
    svc2 = SyncService(Repo(tmp_path / "rt.db"))
    p2 = imp.parse_workbook(data)
    assert not [r for r in p2["rows"] if not r["date"]]
    svc2.apply_ops(imp.build_ops(p2, {}, {}, {}, {})[0], imp.DEVICE, 0)
    key = lambda repo: sorted((d["date"], d["type"], d.get("party", ""), d["amountPaise"], tuple(b["text"] for b in d.get("breakdown", [])))  # noqa: E731
                              for c in repo.changes_since(0, 10**6) if c["entity"] == "entry" for d in [c["data"]])
    assert key(svc.repo) == key(svc2.repo)
