"""Nightly copy of app.db (SQLite online backup API) into data/backups, keeping the last 30."""
from __future__ import annotations

import sqlite3
import threading
from datetime import date
from pathlib import Path

KEEP = 30


def backup_once(db_path: Path, out_dir: Path, today: date | None = None) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    target = out_dir / f"app-{(today or date.today()).isoformat()}.db"
    if not target.exists():
        src = sqlite3.connect(db_path)
        dst = sqlite3.connect(target)
        try:
            src.backup(dst)
        finally:
            dst.close()
            src.close()
    for old in sorted(out_dir.glob("app-*.db"))[:-KEEP]:
        old.unlink()
    return target


def start_nightly(db_path: Path, out_dir: Path) -> threading.Event:
    stop = threading.Event()

    def loop() -> None:
        while not stop.is_set():
            try:
                backup_once(db_path, out_dir)
            except Exception:  # noqa: BLE001 - never crash the server over a backup; retried next hour
                pass
            stop.wait(3600)
    threading.Thread(target=loop, name="nightly-backup", daemon=True).start()
    return stop
