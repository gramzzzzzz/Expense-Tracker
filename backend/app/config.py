"""Environment → Config. All settings use the ET_ prefix."""
from __future__ import annotations

import os
import secrets
from dataclasses import dataclass
from pathlib import Path


def _bool(v: str | None, default: bool) -> bool:
    if v is None:
        return default
    return v.strip().lower() in ("1", "true", "yes", "on")


@dataclass(frozen=True)
class Config:
    data_dir: Path
    static_dir: Path | None
    cookie_secure: bool
    session_days: int
    secret_key: bytes
    fx_online: bool

    @property
    def db_path(self) -> Path:
        return self.data_dir / "app.db"


def _load_secret(data_dir: Path) -> bytes:
    env = os.environ.get("ET_SECRET_KEY")
    if env:
        return env.encode()
    path = data_dir / "secret.key"
    if path.exists():
        return path.read_bytes()
    key = secrets.token_bytes(32)
    path.write_bytes(key)
    os.chmod(path, 0o600)
    return key


def load_config(data_dir: str | Path | None = None) -> Config:
    d = Path(data_dir or os.environ.get("ET_DATA_DIR", "./data")).resolve()
    d.mkdir(parents=True, exist_ok=True)
    static = os.environ.get("ET_STATIC_DIR")
    return Config(
        data_dir=d,
        static_dir=Path(static) if static else None,
        cookie_secure=_bool(os.environ.get("ET_COOKIE_SECURE"), False),
        session_days=int(os.environ.get("ET_SESSION_DAYS", "90")),
        secret_key=_load_secret(d),
        fx_online=_bool(os.environ.get("ET_FX_ONLINE"), True),
    )
