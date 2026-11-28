import pytest

from app.dao.sqlite_repo import Repo
from app.services.fx_service import FxService


def test_fetch_once_then_cache(tmp_path):
    calls = []
    fx = FxService(Repo(tmp_path / "f.db"), True, lambda u: calls.append(u) or {"date": "2026-11-20", "rates": {"INR": 84.1234}})
    assert fx.rate("2026-11-20", "USD")["rate"] == "84.1234"
    assert fx.rate("2026-11-20", "USD")["cached"] is True
    assert len(calls) == 1 and "base=USD" in calls[0] and "2026-11-20" in calls[0]


def test_inr_never_fetches(tmp_path):
    fx = FxService(Repo(tmp_path / "f.db"), True, lambda u: pytest.fail("fetched"))
    assert fx.rate("2026-11-20", "INR")["rate"] == "1"


def test_offline_switch_and_errors(tmp_path):
    with pytest.raises(LookupError):
        FxService(Repo(tmp_path / "a.db"), False).rate("2026-11-20", "USD")
    def boom(u):
        raise OSError("down")
    with pytest.raises(LookupError):
        FxService(Repo(tmp_path / "b.db"), True, boom).rate("2026-11-20", "USD")
    with pytest.raises(ValueError):
        FxService(Repo(tmp_path / "c.db"), True).rate("bad", "USD")
