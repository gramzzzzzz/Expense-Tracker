from datetime import date, timedelta

from app.dao.sqlite_repo import Repo
from app.services.backup_service import backup_once


def test_daily_copy_and_retention(tmp_path):
    Repo(tmp_path / "app.db").kv_set("x", "1")
    out = tmp_path / "backups"
    for i in range(35):
        backup_once(tmp_path / "app.db", out, date(2026, 1, 1) + timedelta(days=i))
    files = sorted(p.name for p in out.glob("*.db"))
    assert len(files) == 30 and files[-1] == "app-2026-02-04.db"
    assert Repo(out / files[-1]).kv_get("x") == "1"
