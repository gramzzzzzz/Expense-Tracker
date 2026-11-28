"""A made-up "Expenses" workbook with the same structure as a real one: monthly tabs, the Type dropdown,
a multi-line breakdown on merged rows and on plain continuation rows, a trip section with undated rows, notes,
"REFER NOTES BELOW", and totals cells (one of them a failed #REF! formula). No real data."""
from __future__ import annotations

import io
from datetime import datetime

import openpyxl
from openpyxl.worksheet.datavalidation import DataValidation

HEAD = ["Date", "Type (incoming/outgoing)", "To (Outgoing, Transfer) /From (Incoming)", "Means(through)", "Account",
        "Amount", "Breakdown", "Comments"]

# (date or None, type, party, means, account, amount, [breakdown lines], comments)
TABS = {
    "June, 2025": [
        ("2025-06-30", "Incoming", "Example Corp", "Bank Transfer", "Beta Bank", 50000, ["-"], "June pay"),
    ],
    "July, 2025": [
        ("2025-07-03", "Outgoing", "Cash", "ATM", "Beta Bank", 1000, ["100 - Parking", "900 - Market"], ""),
        ("2025-07-05", "Internal Transfer", "Alpha Bank", "Bank Transfer", "Beta Bank", 5000, [], "Move money"),
        ("2025-07-08", "Outgoing", "Shopsite", "Debit Card", "Alpha Bank", 2499.5, ["1500-Headset", "1049.5 - Cable", "-50 - Card discount"], ""),
        ("2025-07-10", "Outgoing", "corner fuels", "Gpay", "Alpha Bank", 850, [], ""),
        ("2025-07-12", "Outgoing", "Corner Fuels ", "NEt Banking - Bank Transfer", "Alpha Bank", 900, [], ""),
        ("2025-07-31", "Incoming", "Example Corp", "Net Banking - Bank Transfer", "Beta Bank", 50000, [], "July pay"),
    ],
    "November, 2026": [
        ("2026-11-02", "Outgoing", "Lunch Place", "Gpay", "Alpha Bank", 231, ["Lunch with Meera"], ""),
        ("2026-11-05", "Outgoing", "Corner Fuels", "Gpay", "Alpha Bank", 1317.83, [], ""),
        ("2026-11-06", "Incoming", "Beta Bank", "Net Banking - Bank Transfer", "Beta Bank", 340, ["Interest"], ""),
        ("2026-11-07", "Outgoing", "Acme Securities", "Broker App", "Alpha Bank", 10000, ["Index fund"], ""),
        ("2026-11-09", "Outgoing", "Acme Securities", "Broker SEC", "Alpha Bank", 5000, [], ""),
    ],
}
TRIP = [  # December tab: a section heading, then undated rows
    (None, "Outgoing", "Arjun", "Gpay", "Alpha Bank", 300, ["Bus to Goa"], ""),
    (None, "Outgoing", "Rail Co", "Gpay", "Alpha Bank", 1000, ["Train for 5"], ""),
    (None, "Incoming", "Kabir, Nisha", "Gpay", "Alpha Bank", 400, ["Paid back"], "Meera still owes"),
]


def _write_rows(ws, rows, start=2, merge_first_multiline=False):
    r = start
    for i, (d, t, p, m, a, amt, lines, c) in enumerate(rows):
        ws.cell(r, 1, datetime.fromisoformat(d) if d else None).number_format = "dd/mm/yyyy"
        for col, v in enumerate([t, p, m, a, amt, lines[0] if lines else None, c or None], start=2):
            ws.cell(r, col, v)
        ws.cell(r, 6).number_format = '[$₹]#,##0.00'
        for j, extra in enumerate(lines[1:], start=1):
            ws.cell(r + j, 7, extra)
        if merge_first_multiline and len(lines) > 1:
            for col in range(1, 7):
                ws.merge_cells(start_row=r, end_row=r + len(lines) - 1, start_column=col, end_column=col)
            merge_first_multiline = False
        r += max(1, len(lines))
    return r


def build() -> bytes:
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    for title, rows in [*TABS.items(), ("December, 2026", None)]:
        ws = wb.create_sheet(title)
        ws.append(HEAD)
        dv = DataValidation(type="list", formula1='"Incoming,Outgoing,Internal Transfer"')
        dv.add("B2:B1997")
        ws.add_data_validation(dv)
        if rows is None:
            ws.cell(16, 3, "Goa Expenses so far")
            end = _write_rows(ws, TRIP, 17)
        else:
            end = _write_rows(ws, rows, merge_first_multiline=(title == "July, 2025"))
        rows = rows or TRIP
        spent = round(sum(x[5] for x in rows if x[1] == "Outgoing"), 2)
        recv = round(sum(x[5] for x in rows if x[1] == "Incoming"), 2)
        ws.cell(end + 2, 3, "Total Amount Spent")
        ws.cell(end + 2, 6, "#REF!" if title == "June, 2025" else spent)
        ws.cell(end + 3, 3, "Total Amount Received")
        ws.cell(end + 3, 6, recv)
        if title == "November, 2026":
            ws.cell(end + 5, 3, "REFER NOTES BELOW")
            ws.cell(end + 6, 3, "NOTE: Goa trip expenses are in December's tab")
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


if __name__ == "__main__":  # python tests/sample_sheet.py out.xlsx
    import sys
    open(sys.argv[1], "wb").write(build())
