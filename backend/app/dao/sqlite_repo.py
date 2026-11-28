"""All SQL lives here. SQLite in WAL mode; one writer at a time (BEGIN IMMEDIATE)."""
from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

SCHEMA = """
CREATE TABLE IF NOT EXISTS records(
  entity TEXT NOT NULL, id TEXT NOT NULL,
  data TEXT NOT NULL, clocks TEXT NOT NULL, seq INTEGER NOT NULL,
  PRIMARY KEY(entity, id));
CREATE INDEX IF NOT EXISTS records_seq ON records(seq);
CREATE TABLE IF NOT EXISTS applied_ops(op_id TEXT PRIMARY KEY, device_id TEXT, applied_at TEXT);
CREATE TABLE IF NOT EXISTS conflicts(
  id INTEGER PRIMARY KEY AUTOINCREMENT, entity TEXT, entity_id TEXT, field TEXT,
  kept_value TEXT, kept_hlc TEXT, replaced_value TEXT, replaced_hlc TEXT,
  created_at TEXT, resolved_at TEXT);
CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, name TEXT, user_agent TEXT,
  first_seen TEXT, last_sync_at TEXT, last_cursor INTEGER);
CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS fx_rates(date TEXT, currency TEXT, inr_per_unit TEXT, source TEXT,
  PRIMARY KEY(date, currency));
"""


class Repo:
    def __init__(self, path: Path):
        self.path = path
        self._local = threading.local()
        self._conn().executescript(SCHEMA)
        with self.tx() as c:
            if self._kv_get(c, "db_id") is None:
                self._kv_set(c, "db_id", uuid.uuid4().hex)
                self._kv_set(c, "seq", "0")

    # ---------- connection / transactions ----------
    def _conn(self) -> sqlite3.Connection:
        c = getattr(self._local, "conn", None)
        if c is None:
            c = sqlite3.connect(self.path, isolation_level=None, timeout=10, check_same_thread=False)
            c.execute("PRAGMA journal_mode=WAL")
            c.execute("PRAGMA synchronous=NORMAL")
            c.execute("PRAGMA busy_timeout=10000")
            self._local.conn = c
        return c

    @contextmanager
    def tx(self) -> Iterator[sqlite3.Connection]:
        c = self._conn()
        c.execute("BEGIN IMMEDIATE")
        try:
            yield c
            c.execute("COMMIT")
        except BaseException:
            c.execute("ROLLBACK")
            raise

    def read(self) -> sqlite3.Connection:
        return self._conn()

    # ---------- kv ----------
    @staticmethod
    def _kv_get(c: sqlite3.Connection, key: str) -> str | None:
        r = c.execute("SELECT value FROM kv WHERE key=?", (key,)).fetchone()
        return r[0] if r else None

    @staticmethod
    def _kv_set(c: sqlite3.Connection, key: str, value: str) -> None:
        c.execute("INSERT INTO kv(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                  (key, value))

    def kv_get(self, key: str) -> str | None:
        return self._kv_get(self.read(), key)

    def kv_set(self, key: str, value: str) -> None:
        with self.tx() as c:
            self._kv_set(c, key, value)

    def db_id(self) -> str:
        return self.kv_get("db_id") or ""

    # ---------- records (call inside tx) ----------
    @staticmethod
    def next_seq(c: sqlite3.Connection) -> int:
        n = int(Repo._kv_get(c, "seq") or "0") + 1
        Repo._kv_set(c, "seq", str(n))
        return n

    @staticmethod
    def current_seq(c: sqlite3.Connection) -> int:
        return int(Repo._kv_get(c, "seq") or "0")

    @staticmethod
    def get_record(c: sqlite3.Connection, entity: str, rid: str) -> tuple[dict, dict] | None:
        r = c.execute("SELECT data, clocks FROM records WHERE entity=? AND id=?", (entity, rid)).fetchone()
        return (json.loads(r[0]), json.loads(r[1])) if r else None

    @staticmethod
    def put_record(c: sqlite3.Connection, entity: str, rid: str, data: dict, clocks: dict, seq: int) -> None:
        c.execute(
            "INSERT INTO records(entity,id,data,clocks,seq) VALUES(?,?,?,?,?) "
            "ON CONFLICT(entity,id) DO UPDATE SET data=excluded.data, clocks=excluded.clocks, seq=excluded.seq",
            (entity, rid, json.dumps(data, separators=(",", ":")), json.dumps(clocks, separators=(",", ":")), seq))

    @staticmethod
    def op_applied(c: sqlite3.Connection, op_id: str) -> bool:
        return c.execute("SELECT 1 FROM applied_ops WHERE op_id=?", (op_id,)).fetchone() is not None

    @staticmethod
    def mark_applied(c: sqlite3.Connection, op_id: str, device: str, at: str) -> None:
        c.execute("INSERT OR IGNORE INTO applied_ops(op_id,device_id,applied_at) VALUES(?,?,?)", (op_id, device, at))

    @staticmethod
    def add_conflict(c: sqlite3.Connection, entity: str, rid: str, fname: str, kept: Any, kept_hlc: str,
                     replaced: Any, replaced_hlc: str, at: str) -> None:
        c.execute("INSERT INTO conflicts(entity,entity_id,field,kept_value,kept_hlc,replaced_value,replaced_hlc,created_at)"
                  " VALUES(?,?,?,?,?,?,?,?)",
                  (entity, rid, fname, json.dumps(kept), kept_hlc, json.dumps(replaced), replaced_hlc, at))

    @staticmethod
    def touch_device(c: sqlite3.Connection, device: str, name: str, ua: str, cursor: int, at: str) -> None:
        c.execute("INSERT INTO devices(id,name,user_agent,first_seen,last_sync_at,last_cursor) VALUES(?,?,?,?,?,?) "
                  "ON CONFLICT(id) DO UPDATE SET name=excluded.name, user_agent=excluded.user_agent, "
                  "last_sync_at=excluded.last_sync_at, last_cursor=excluded.last_cursor",
                  (device, name, ua, at, at, cursor))

    def changes_since(self, cursor: int, limit: int) -> list[dict]:
        rows = self.read().execute(
            "SELECT entity, id, data, clocks, seq FROM records WHERE seq > ? ORDER BY seq LIMIT ?",
            (cursor, limit)).fetchall()
        return [{"entity": e, "id": i, "data": json.loads(d), "clocks": json.loads(k), "seq": s}
                for e, i, d, k, s in rows]

    def max_seq(self) -> int:
        return self.current_seq(self.read())

    def open_conflicts(self) -> list[dict]:
        rows = self.read().execute(
            "SELECT id, entity, entity_id, field, kept_value, kept_hlc, replaced_value, replaced_hlc, created_at "
            "FROM conflicts WHERE resolved_at IS NULL ORDER BY id").fetchall()
        return [{"id": r[0], "entity": r[1], "entityId": r[2], "field": r[3], "keptValue": json.loads(r[4]),
                 "keptClock": r[5], "replacedValue": json.loads(r[6]), "replacedClock": r[7], "createdAt": r[8]}
                for r in rows]

    def resolve_conflict(self, cid: int, at: str) -> bool:
        with self.tx() as c:
            return c.execute("UPDATE conflicts SET resolved_at=? WHERE id=? AND resolved_at IS NULL",
                             (at, cid)).rowcount > 0

    def devices(self) -> list[dict]:
        rows = self.read().execute(
            "SELECT id, name, user_agent, first_seen, last_sync_at FROM devices ORDER BY last_sync_at DESC").fetchall()
        return [{"id": r[0], "name": r[1], "userAgent": r[2], "firstSeen": r[3], "lastSyncAt": r[4]} for r in rows]

    def record_count(self) -> int:
        return self.read().execute("SELECT COUNT(*) FROM records").fetchone()[0]
