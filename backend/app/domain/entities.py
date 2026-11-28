"""Synced entity definitions and validation.

Every synced record is {id, data: {field: value}, clocks: {field: [hlc, seq, device]}}.
The same rules are mirrored in frontend/src/data/entities.ts.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Callable

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MONTH_RE = re.compile(r"^\d{4}-\d{2}$")
CURRENCY_RE = re.compile(r"^[A-Z]{3}$")
TYPES = ("Outgoing", "Incoming", "Internal Transfer")
MAX_TEXT = 2000


class ValidationError(ValueError):
    pass


# ---------- field validators (value may be None when the field is optional) ----------
def _str(maxlen: int = MAX_TEXT):
    def v(x: Any) -> None:
        if not isinstance(x, str) or len(x) > maxlen:
            raise ValidationError(f"expected text up to {maxlen} characters")
    return v


def _date(x: Any) -> None:
    if not isinstance(x, str) or not DATE_RE.match(x):
        raise ValidationError("expected a YYYY-MM-DD date")


def _ts(x: Any) -> None:
    if not isinstance(x, str) or len(x) > 40:
        raise ValidationError("expected an ISO timestamp")


def _int(lo: int | None = None, hi: int | None = None):
    def v(x: Any) -> None:
        if isinstance(x, bool) or not isinstance(x, int):
            raise ValidationError("expected an integer")
        if lo is not None and x < lo:
            raise ValidationError(f"must be at least {lo}")
        if hi is not None and x > hi:
            raise ValidationError(f"must be at most {hi}")
    return v


def _enum(*values: str):
    def v(x: Any) -> None:
        if x not in values:
            raise ValidationError(f"must be one of {', '.join(values)}")
    return v


def _bool(x: Any) -> None:
    if not isinstance(x, bool):
        raise ValidationError("expected true/false")


def _currency(x: Any) -> None:
    if not isinstance(x, str) or not CURRENCY_RE.match(x):
        raise ValidationError("expected a 3-letter currency code")


def _rate(x: Any) -> None:
    if not isinstance(x, str):
        raise ValidationError("rate must be a decimal string")
    try:
        if float(x) <= 0:
            raise ValueError
    except ValueError:
        raise ValidationError("rate must be a positive decimal") from None


def _breakdown(x: Any) -> None:
    if not isinstance(x, list) or len(x) > 50:
        raise ValidationError("breakdown must be a list of up to 50 lines")
    for line in x:
        if not isinstance(line, dict) or set(line) - {"text", "amountPaise"}:
            raise ValidationError("breakdown line must be {text, amountPaise?}")
        _str(500)(line.get("text", ""))
        if line.get("amountPaise") is not None:
            _int(-10**12, 10**12)(line["amountPaise"])


def _json(x: Any) -> None:
    if not isinstance(x, (str, int, float, bool, list, dict)) and x is not None:
        raise ValidationError("unsupported value")


def _defaults(x: Any) -> None:
    if not isinstance(x, dict) or set(x) - {"currency", "means", "accountId", "categoryId", "fixedRate"}:
        raise ValidationError("defaults may hold currency, means, accountId, categoryId, fixedRate")
    if x.get("currency"):
        _currency(x["currency"])
    if x.get("fixedRate"):
        _rate(x["fixedRate"])


@dataclass(frozen=True)
class Entity:
    name: str
    fields: dict[str, Callable[[Any], None]]
    required: tuple[str, ...] = ()
    id_check: Callable[[str], None] | None = None
    record_check: Callable[[dict], None] | None = None
    nullable: frozenset[str] = field(default_factory=frozenset)


def _entry_check(d: dict) -> None:
    if d.get("type") == "Internal Transfer":
        if d.get("categoryId"):
            raise ValidationError("a transfer cannot have a category")
        if not d.get("toAccountId"):
            raise ValidationError("a transfer needs a destination account")
        if d.get("toAccountId") == d.get("accountId"):
            raise ValidationError("from and to accounts must differ")


def _month_id(i: str) -> None:
    if not MONTH_RE.match(i):
        raise ValidationError("month note id must be YYYY-MM")


DELETED = {"deletedAt": _ts}

ENTITIES: dict[str, Entity] = {e.name: e for e in [
    Entity("entry", {
        "date": _date, "type": _enum(*TYPES), "party": _str(200), "means": _str(200),
        "accountId": _str(64), "toAccountId": _str(64), "categoryId": _str(64),
        "amountPaise": _int(1, 10**13), "currency": _currency, "amountMinor": _int(1, 10**15),
        "fxRate": _rate, "fxSource": _enum("entry", "tag", "daily", "bank", "none"),
        "breakdown": _breakdown, "comments": _str(), "createdAt": _ts, **DELETED,
    }, required=("date", "type", "accountId", "amountPaise"), record_check=_entry_check,
        nullable=frozenset({"toAccountId", "categoryId", "fxRate", "amountMinor", "deletedAt"})),
    Entity("tag", {
        "name": _str(80), "emoji": _str(16), "color": _str(16), "kind": _enum("trip", "event", "project", "other"),
        "startDate": _date, "endDate": _date, "budgetPaise": _int(0, 10**13), "description": _str(),
        "activeMode": _enum("off", "on", "dates"), "archived": _bool, "pinned": _bool, "defaults": _defaults, **DELETED,
    }, required=("name",), nullable=frozenset({"startDate", "endDate", "budgetPaise", "deletedAt"})),
    Entity("entryTag", {"entryId": _str(64), "tagId": _str(64), "present": _bool},
           required=("entryId", "tagId", "present")),
    Entity("account", {"name": _str(40), "label": _str(40), "color": _str(16), "archived": _bool,
                       "sort": _int(), **DELETED}, required=("name",), nullable=frozenset({"deletedAt"})),
    Entity("means", {"name": _str(80), "archived": _bool, "sort": _int(), **DELETED},
           required=("name",), nullable=frozenset({"deletedAt"})),
    Entity("category", {"name": _str(60), "emoji": _str(16), "color": _str(16), "kind": _enum("spend", "income"),
                        "countsAs": _enum("everyday", "investment"), "archived": _bool, "sort": _int(), **DELETED},
           required=("name", "kind"), nullable=frozenset({"deletedAt"})),
    Entity("monthNote", {"text": _str(20000)}, id_check=_month_id),
    Entity("expected", {
        "direction": _enum("in", "out"), "party": _str(200), "amountPaise": _int(1, 10**13),
        "currency": _currency, "amountMinor": _int(1, 10**15), "expectedDate": _date, "comments": _str(),
        "sourceEntryId": _str(64), "writtenOffAt": _ts, "writeOffReason": _str(500), **DELETED,
    }, required=("direction", "party", "amountPaise"),
        nullable=frozenset({"expectedDate", "sourceEntryId", "writtenOffAt", "amountMinor", "deletedAt"})),
    Entity("expectedTag", {"expectedId": _str(64), "tagId": _str(64), "present": _bool},
           required=("expectedId", "tagId", "present")),
    Entity("settlement", {"expectedId": _str(64), "entryId": _str(64), "amountPaise": _int(1, 10**13), **DELETED},
           required=("expectedId", "entryId", "amountPaise"), nullable=frozenset({"deletedAt"})),
    Entity("notifState", {"readAt": _ts, "clearedAt": _ts}, nullable=frozenset({"readAt", "clearedAt"})),
    Entity("setting", {"value": _json}),
]}

# Every record may carry the time it was created on the device.
for _e in ENTITIES.values():
    _e.fields.setdefault("createdAt", _ts)

ID_RE = re.compile(r"^[A-Za-z0-9_:\-.]{1,128}$")


def validate_field(entity: str, name: str, value: Any) -> None:
    ent = ENTITIES.get(entity)
    if ent is None:
        raise ValidationError(f"unknown entity {entity}")
    check = ent.fields.get(name)
    if check is None:
        raise ValidationError(f"unknown field {entity}.{name}")
    if value is None:
        if name in ent.nullable or name not in ent.required:
            return
        raise ValidationError(f"{entity}.{name} is required")
    try:
        check(value)
    except ValidationError as e:
        raise ValidationError(f"{entity}.{name}: {e}") from None


def validate_record(entity: str, rid: str, data: dict) -> None:
    ent = ENTITIES[entity]
    if not ID_RE.match(rid):
        raise ValidationError("invalid id")
    if ent.id_check:
        ent.id_check(rid)
    if data.get("deletedAt"):
        return  # tombstones only need their id
    for r in ent.required:
        if data.get(r) is None:
            raise ValidationError(f"{entity}.{r} is required")
    if ent.record_check:
        ent.record_check(data)
