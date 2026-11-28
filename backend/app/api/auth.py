"""Single-user auth: scrypt password hash, HMAC-signed sliding session cookie, CSRF header, login rate limit."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import threading
import time
from collections import deque

from fastapi import HTTPException, Request

COOKIE = "et_session"
CSRF_HEADER = "x-requested-with"
CSRF_VALUE = "expense-tracker"
RENEW_AFTER_S = 24 * 3600


def hash_password(pw: str) -> str:
    salt = os.urandom(16)
    h = hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return f"scrypt${base64.b64encode(salt).decode()}${base64.b64encode(h).decode()}"


def check_password(pw: str, stored: str) -> bool:
    try:
        _, s64, h64 = stored.split("$")
        salt, want = base64.b64decode(s64), base64.b64decode(h64)
    except ValueError:
        return False
    got = hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return hmac.compare_digest(got, want)


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def make_token(key: bytes, days: int, now: float | None = None) -> str:
    now = now or time.time()
    payload = json.dumps({"iat": int(now), "exp": int(now + days * 86400)}).encode()
    sig = hmac.new(key, payload, hashlib.sha256).digest()
    return f"{_b64(payload)}.{_b64(sig)}"


def read_token(key: bytes, token: str | None) -> dict | None:
    if not token or "." not in token:
        return None
    p64, s64 = token.rsplit(".", 1)
    try:
        payload = base64.urlsafe_b64decode(p64 + "=" * (-len(p64) % 4))
        sig = base64.urlsafe_b64decode(s64 + "=" * (-len(s64) % 4))
    except (ValueError, TypeError):
        return None
    if not hmac.compare_digest(hmac.new(key, payload, hashlib.sha256).digest(), sig):
        return None
    try:
        data = json.loads(payload)
    except ValueError:
        return None
    return data if data.get("exp", 0) > time.time() else None


class LoginLimiter:
    """At most `limit` failed logins per `window` seconds per client address."""

    def __init__(self, limit: int = 8, window: int = 300):
        self.limit, self.window = limit, window
        self._fails: dict[str, deque] = {}
        self._lock = threading.Lock()

    def blocked(self, ip: str) -> bool:
        with self._lock:
            q = self._fails.get(ip, deque())
            while q and q[0] < time.time() - self.window:
                q.popleft()
            return len(q) >= self.limit

    def fail(self, ip: str) -> None:
        with self._lock:
            self._fails.setdefault(ip, deque()).append(time.time())


def client_ip(request: Request) -> str:
    return request.headers.get("cf-connecting-ip") or (request.client.host if request.client else "?")


def require_session(request: Request) -> None:
    c = request.app.state.ctx
    tok = read_token(c.config.secret_key, request.cookies.get(COOKIE))
    if tok is None:
        raise HTTPException(status_code=401, detail="Not signed in")
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and request.headers.get(CSRF_HEADER) != CSRF_VALUE:
        raise HTTPException(status_code=403, detail="Missing CSRF header")
    request.state.renew = time.time() - tok.get("iat", 0) > RENEW_AFTER_S
