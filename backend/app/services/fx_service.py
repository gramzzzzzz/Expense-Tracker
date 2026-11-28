"""Exchange rates on demand (design doc 4.9). A (date, currency) rate is fetched once, the first time an entry
needs it, and cached forever. Nothing is fetched while everything is in INR, and never in the background."""
from __future__ import annotations

import re
from datetime import date as Date
from typing import Callable

import httpx

from app.dao.sqlite_repo import Repo

CUR_RE = re.compile(r"^[A-Z]{3}$")
URL = "https://api.frankfurter.dev/v1/{date}?base={cur}&symbols=INR"


def _http_get(url: str) -> dict:
    r = httpx.get(url, timeout=8, follow_redirects=True)
    r.raise_for_status()
    return r.json()


class FxService:
    def __init__(self, repo: Repo, online: bool, fetch: Callable[[str], dict] = _http_get):
        self.repo, self.online, self.fetch = repo, online, fetch

    def rate(self, day: str, currency: str) -> dict:
        if not CUR_RE.match(currency):
            raise ValueError("currency must be a 3-letter code")
        try:
            Date.fromisoformat(day)
        except ValueError:
            raise ValueError("date must be YYYY-MM-DD") from None
        if currency == "INR":
            return {"date": day, "currency": "INR", "rate": "1", "source": "fixed"}
        c = self.repo.read()
        row = c.execute("SELECT inr_per_unit, source FROM fx_rates WHERE date=? AND currency=?", (day, currency)).fetchone()
        if row:
            return {"date": day, "currency": currency, "rate": row[0], "source": row[1], "cached": True}
        if not self.online:
            raise LookupError("Fetching rates is switched off (ET_FX_ONLINE=false). Type the rate.")
        try:
            data = self.fetch(URL.format(date=day, cur=currency))
            value = data["rates"]["INR"]
        except Exception as e:  # noqa: BLE001 - network/HTTP/shape problems all mean "no rate now"
            raise LookupError(f"No rate available for {currency} on {day} ({e.__class__.__name__})") from None
        rate = f"{float(value):.6f}".rstrip("0").rstrip(".")
        with self.repo.tx() as w:
            w.execute("INSERT OR REPLACE INTO fx_rates(date,currency,inr_per_unit,source) VALUES(?,?,?,?)",
                      (day, currency, rate, "frankfurter"))
        return {"date": day, "currency": currency, "rate": rate, "source": "frankfurter", "rateDate": data.get("date")}
