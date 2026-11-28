"""Sync: push ops + pull changes in one call. Per-field last-writer-wins on hybrid logical clocks.

Rules (design doc 6.3 / 6.4):
* an op is applied at most once (applied_ops by opId)                         -> idempotent resend
* each field keeps [hlc, seq, device]; the larger hlc wins                     -> all replicas converge
* when two devices changed the same field without having seen each other's
  change, the replaced value is logged in `conflicts`                          -> nothing lost silently
* deletes are a deletedAt field (tombstone), never a row delete
* every changed record gets the next global seq inside the write transaction;
  SQLite has one writer, so seq order == commit order and a cursor never skips a change
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from app.dao.sqlite_repo import Repo
from app.domain.entities import ENTITIES, ID_RE, ValidationError, validate_field, validate_record
from app.services import hlc

SCHEMA_VERSION = 1
MIN_CLIENT_SCHEMA = 1
MAX_OPS = 500
PULL_LIMIT = 1000


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class SyncError(ValueError):
    pass


@dataclass
class PushResult:
    acked: list[str] = field(default_factory=list)
    rejected: list[dict] = field(default_factory=list)
    conflicts: int = 0


def _parse_op(op: Any) -> tuple[str, str, str, dict[str, tuple[Any, str]]]:
    if not isinstance(op, dict):
        raise ValidationError("op must be an object")
    op_id, entity, rid, fields = op.get("opId"), op.get("entity"), op.get("id"), op.get("fields")
    if not isinstance(op_id, str) or not ID_RE.match(op_id):
        raise ValidationError("invalid opId")
    if entity not in ENTITIES:
        raise ValidationError(f"unknown entity {entity!r}")
    if not isinstance(rid, str) or not ID_RE.match(rid):
        raise ValidationError("invalid id")
    if not isinstance(fields, dict) or not fields:
        raise ValidationError("fields must be a non-empty object")
    out: dict[str, tuple[Any, str]] = {}
    for name, pair in fields.items():
        if not isinstance(pair, list) or len(pair) != 2 or not isinstance(pair[1], str):
            raise ValidationError(f"field {name} must be [value, clock]")
        validate_field(entity, name, pair[0])
        try:
            hlc.parse(pair[1])
        except ValueError as e:
            raise ValidationError(str(e)) from None
        out[name] = (pair[0], pair[1])
    return op_id, entity, rid, out


def _is_full(entity: str, own: dict) -> bool:
    """An op that carries every required field is a create (or full save) and gets record-level checks."""
    return all(own.get(r) is not None for r in ENTITIES[entity].required)


class SyncService:
    def __init__(self, repo: Repo):
        self.repo = repo

    def apply_ops(self, ops: list, device: str, seen_cursor: int, now_ms: int | None = None) -> PushResult:
        """Apply ops in order inside one write transaction."""
        if len(ops) > MAX_OPS:
            raise SyncError(f"at most {MAX_OPS} ops per request")
        now_ms = now_ms if now_ms is not None else int(time.time() * 1000)
        at = now_iso()
        res = PushResult()
        with self.repo.tx() as c:
            for raw in ops:
                try:
                    op_id, entity, rid, fields = _parse_op(raw)
                except ValidationError as e:
                    res.rejected.append({"opId": raw.get("opId") if isinstance(raw, dict) else None, "error": str(e)})
                    continue
                if Repo.op_applied(c, op_id):
                    res.acked.append(op_id)
                    continue
                current = Repo.get_record(c, entity, rid)
                data, clocks = (dict(current[0]), dict(current[1])) if current else ({}, {})
                changed: list[str] = []
                pending_conflicts: list[tuple] = []
                for name, (value, stamp) in fields.items():
                    stamp = hlc.clamp(stamp, now_ms)
                    stored = clocks.get(name)
                    concurrent = bool(stored) and stored[1] > seen_cursor and stored[2] != device
                    if stored is None or stamp > stored[0]:
                        if stored is not None and concurrent and data.get(name) != value:
                            pending_conflicts.append((name, value, stamp, data.get(name), stored[0]))
                        data[name] = value
                        clocks[name] = [stamp, 0, device]
                        changed.append(name)
                    elif stamp < stored[0] and data.get(name) != value:
                        pending_conflicts.append((name, data.get(name), stored[0], value, stamp))
                # Record rules are checked on the op's own values only, never on the merged state:
                # the result must not depend on the order ops arrive in (convergence, E3).
                own = {k: v for k, (v, _) in fields.items()}
                if _is_full(entity, own):
                    try:
                        validate_record(entity, rid, own)
                    except ValidationError as e:
                        res.rejected.append({"opId": op_id, "error": str(e)})
                        continue
                if changed:
                    seq = Repo.next_seq(c)
                    for name in changed:
                        clocks[name][1] = seq
                    Repo.put_record(c, entity, rid, data, clocks, seq)
                for name, kept, kept_h, replaced, replaced_h in pending_conflicts:
                    Repo.add_conflict(c, entity, rid, name, kept, kept_h, replaced, replaced_h, at)
                    res.conflicts += 1
                Repo.mark_applied(c, op_id, device, at)
                res.acked.append(op_id)
        return res

    def sync(self, body: dict, user_agent: str = "") -> dict:
        device = body.get("deviceId")
        if not isinstance(device, str) or not hlc.HLC_RE.match(f"{0:015d}-{0:05d}-{device}"):
            raise SyncError("invalid deviceId")
        schema = body.get("schema", 1)
        if not isinstance(schema, int) or schema < MIN_CLIENT_SCHEMA:
            raise SyncError("client too old")  # mapped to 426 by the API
        cursor = body.get("cursor", 0)
        if not isinstance(cursor, int) or cursor < 0:
            raise SyncError("invalid cursor")
        ops = body.get("ops") or []
        if not isinstance(ops, list):
            raise SyncError("ops must be a list")

        db_id = self.repo.db_id()
        reset = bool(body.get("dbId")) and body.get("dbId") != db_id
        if reset:
            cursor = 0  # server was replaced/restored: client must re-push everything and pull from zero
        result = self.apply_ops(ops, device, cursor)
        changes = self.repo.changes_since(cursor, PULL_LIMIT)
        # Never jump the cursor past what was actually returned: a concurrent writer may commit later seqs.
        new_cursor = changes[-1]["seq"] if changes else cursor
        has_more = len(changes) == PULL_LIMIT
        with self.repo.tx() as c:
            Repo.touch_device(c, device, str(body.get("deviceName") or "")[:80], user_agent[:200], new_cursor, now_iso())
        return {
            "acked": result.acked, "rejected": result.rejected, "changes": changes, "cursor": new_cursor,
            "hasMore": has_more, "serverTime": int(time.time() * 1000), "dbId": db_id, "reset": reset,
            "conflicts": result.conflicts, "schema": SCHEMA_VERSION,
        }

    # ---------- server-side writes (seed data) ----------
    def server_write(self, entity: str, rid: str, data: dict, op_id: str) -> None:
        ms = int(time.time() * 1000)
        stamp = hlc.fmt(ms, 0, "server")
        res = self.apply_ops([{"opId": op_id, "entity": entity, "id": rid,
                               "fields": {k: [v, stamp] for k, v in data.items()}}], "server", 0, ms)
        if res.rejected:
            raise SyncError(res.rejected[0]["error"])
