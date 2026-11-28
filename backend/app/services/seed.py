"""Default category list created on first setup (design doc 4.8). No accounts or means: those are added by the
owner. Idempotent: fixed ids and op ids."""
from __future__ import annotations

import re

from app.services.sync_service import SyncService

SPEND = [
    ("Food & Dining", "🍽", "#d97706"), ("Groceries & Household", "🛒", "#65a30d"), ("Fuel & Vehicle", "⛽", "#ea580c"),
    ("Travel", "🚆", "#0f766e"), ("Shopping", "🛍", "#c026d3"), ("Bills & Recharges", "🧾", "#2563eb"),
    ("Health & Fitness", "💪", "#16a34a"), ("Entertainment", "🎬", "#7c3aed"), ("Gifts & Donations", "🎁", "#db2777"),
    ("Family", "👪", "#a16207"), ("Investments", "📈", "#4b45d6"), ("Fees & Charges", "🏦", "#64748b"),
    ("Other", "•", "#94a3b8"),
]
INCOME = [("Salary", "💼"), ("Interest", "％"), ("Dividend", "📊"), ("Refund", "↩"), ("Repayment", "🤝"),
          ("Other income", "•")]


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def seed_defaults(sync: SyncService) -> None:
    for i, (name, emoji, color) in enumerate(SPEND):
        rid = f"cat-{slug(name)}"
        sync.server_write("category", rid, {"name": name, "emoji": emoji, "color": color, "kind": "spend",
                                            "countsAs": "investment" if name == "Investments" else "everyday",
                                            "archived": False, "sort": i}, f"seed-{rid}")
    for i, (name, emoji) in enumerate(INCOME):
        rid = f"cat-{slug(name)}"
        sync.server_write("category", rid, {"name": name, "emoji": emoji, "color": "#0f7a4e", "kind": "income",
                                            "countsAs": "everyday", "archived": False, "sort": 100 + i}, f"seed-{rid}")
