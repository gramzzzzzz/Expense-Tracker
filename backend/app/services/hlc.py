"""Hybrid logical clock stamps.

Format: "<ms:15 digits>-<counter:5 digits>-<device id>". Fixed-width fields make plain string
comparison equal to (ms, counter, device) ordering, so every replica picks the same winner.
Mirrored in frontend/src/sync/hlc.ts.
"""
from __future__ import annotations

import re

HLC_RE = re.compile(r"^(\d{15})-(\d{5})-([A-Za-z0-9_\-]{1,64})$")
MAX_SKEW_MS = 60_000


def parse(stamp: str) -> tuple[int, int, str]:
    m = HLC_RE.match(stamp or "")
    if not m:
        raise ValueError(f"invalid clock {stamp!r}")
    return int(m.group(1)), int(m.group(2)), m.group(3)


def fmt(ms: int, counter: int, device: str) -> str:
    return f"{ms:015d}-{counter:05d}-{device}"


def clamp(stamp: str, now_ms: int) -> str:
    """Pull stamps more than MAX_SKEW_MS ahead of the server back to the limit (wrong device clocks)."""
    ms, counter, device = parse(stamp)
    limit = now_ms + MAX_SKEW_MS
    return fmt(limit, counter, device) if ms > limit else stamp
