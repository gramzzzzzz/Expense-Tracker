"""HTTP layer: thin routes, auth, static files with the cache headers from design doc 12.1."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import RedirectResponse, FileResponse, JSONResponse
from pydantic import BaseModel, Field

from app.api.auth import (COOKIE, LoginLimiter, check_password, client_ip, hash_password, make_token, read_token,
                          require_session)
from app.config import Config
from app.dao.sqlite_repo import Repo
from app.services.backup_service import start_nightly
from app.services.export_service import build_export
from app.services.fx_service import FxService
from app.services.seed import seed_defaults
from app.services.sync_service import SyncError, SyncService, now_iso

CSP = ("default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; "
       "connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'self'")


@dataclass
class Ctx:
    config: Config
    repo: Repo
    sync: SyncService
    limiter: LoginLimiter


class Password(BaseModel):
    password: str = Field(min_length=8, max_length=200)


def create_app(config: Config) -> FastAPI:
    repo = Repo(config.db_path)
    ctx = Ctx(config, repo, SyncService(repo), LoginLimiter())
    app = FastAPI(title="Expense Tracker", docs_url="/api/docs", openapi_url="/api/openapi.json")
    app.state.ctx = ctx
    if os.environ.get("ET_BACKUPS", "true").lower() != "false":
        start_nightly(config.db_path, config.data_dir / "backups")

    @app.middleware("http")
    async def headers(request: Request, call_next):
        resp: Response = await call_next(request)
        resp.headers.setdefault("Content-Security-Policy", CSP)
        resp.headers["X-Frame-Options"] = "DENY"
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["Referrer-Policy"] = "same-origin"
        path = request.url.path
        if path.startswith("/api/"):
            resp.headers["Cache-Control"] = "no-store"
        elif path.startswith("/assets/"):
            resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        else:
            resp.headers["Cache-Control"] = "no-cache"
        if getattr(request.state, "renew", False) and resp.status_code < 400:
            _set_cookie(resp)
        return resp

    def _set_cookie(resp: Response) -> None:
        resp.set_cookie(COOKIE, make_token(config.secret_key, config.session_days), httponly=True, samesite="strict",
                        secure=config.cookie_secure, max_age=config.session_days * 86400, path="/")

    # ---------- public ----------
    @app.get("/api/health")
    def health():
        return {"ok": True, "dbId": repo.db_id(), "setup": repo.kv_get("login_hash") is not None}

    @app.get("/api/reauth", include_in_schema=False)
    def reauth():
        # "Sign in again" opens this as a full page load. The service worker never serves /api/, so the request
        # really reaches the network, where a login proxy (Authelia) can redirect to its sign-in page and come back here.
        return RedirectResponse("/", status_code=303)

    @app.get("/api/auth/status")
    def status(request: Request):
        return {"setup": repo.kv_get("login_hash") is not None,
                "authenticated": read_token(config.secret_key, request.cookies.get(COOKIE)) is not None}

    @app.post("/api/auth/setup")
    def setup(body: Password, response: Response):
        if repo.kv_get("login_hash") is not None:
            raise HTTPException(409, "Already set up")
        repo.kv_set("login_hash", hash_password(body.password))
        seed_defaults(ctx.sync)
        _set_cookie(response)
        return {"ok": True}

    @app.post("/api/auth/login")
    def login(body: Password, request: Request, response: Response):
        ip = client_ip(request)
        if ctx.limiter.blocked(ip):
            raise HTTPException(429, "Too many attempts. Try again in a few minutes.")
        stored = repo.kv_get("login_hash")
        if not stored or not check_password(body.password, stored):
            ctx.limiter.fail(ip)
            raise HTTPException(401, "Wrong password")
        _set_cookie(response)
        return {"ok": True}

    @app.post("/api/auth/logout")
    def logout(response: Response):
        response.delete_cookie(COOKIE, path="/")
        return {"ok": True}

    # ---------- authenticated ----------
    api = APIRouter(prefix="/api", dependencies=[Depends(require_session)])

    @api.post("/sync")
    async def sync(request: Request):
        try:
            body = await request.json()
        except ValueError:
            raise HTTPException(400, "Invalid JSON") from None
        if not isinstance(body, dict):
            raise HTTPException(400, "Body must be an object")
        try:
            return ctx.sync.sync(body, request.headers.get("user-agent", ""))
        except SyncError as e:
            raise HTTPException(426 if "too old" in str(e) else 400, str(e)) from None

    @api.get("/conflicts")
    def conflicts():
        return repo.open_conflicts()

    @api.post("/conflicts/{cid}/resolve")
    def resolve(cid: int):
        if not repo.resolve_conflict(cid, now_iso()):
            raise HTTPException(404, "No such open conflict")
        return {"ok": True}

    fx = FxService(repo, config.fx_online)
    app.state.fx = fx

    @api.get("/fx")
    def fx_rate(date: str, currency: str):
        try:
            return app.state.fx.rate(date, currency.upper())
        except ValueError as e:
            raise HTTPException(400, str(e)) from None
        except LookupError as e:
            raise HTTPException(503, str(e)) from None

    @api.get("/export.xlsx")
    def export(start: str | None = None, end: str | None = None, tags: str | None = None):
        data = build_export(repo, start, end, [t for t in (tags or "").split(",") if t])
        name = f"ledger-export-{now_iso()[:10]}.xlsx"
        return Response(data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        headers={"Content-Disposition": f'attachment; filename="{name}"'})

    @api.get("/devices")
    def devices():
        return repo.devices()

    app.include_router(api)

    @app.exception_handler(404)
    async def not_found(request: Request, exc):
        if request.url.path.startswith("/api/"):
            return JSONResponse({"detail": getattr(exc, "detail", "Not found")}, status_code=404)
        return _spa(request.url.path)

    # ---------- static UI ----------
    static = config.static_dir

    def _spa(path: str):
        if static is None or not (static / "index.html").exists():
            return JSONResponse({"detail": "UI not built"}, status_code=404)
        return FileResponse(static / "index.html", media_type="text/html")

    if static is not None:
        @app.get("/{path:path}", include_in_schema=False)
        def files(path: str):
            if path.startswith("api/"):
                raise HTTPException(404, "Not found")
            target = (static / path).resolve()
            if path and target.is_file() and Path(static).resolve() in target.parents:
                return FileResponse(target)
            return _spa("/" + path)

    return app
