import pytest
from fastapi.testclient import TestClient

from app.api.main import create_app
from app.config import load_config
from app.dao.sqlite_repo import Repo
from app.services.sync_service import SyncService

H = {"X-Requested-With": "expense-tracker"}


@pytest.fixture
def svc(tmp_path):
    return SyncService(Repo(tmp_path / "t.db"))


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.delenv("ET_SECRET_KEY", raising=False)
    monkeypatch.setenv("ET_BACKUPS", "false")
    app = create_app(load_config(tmp_path))
    return TestClient(app)


@pytest.fixture
def authed(client):
    r = client.post("/api/auth/setup", json={"password": "correct horse"}, headers=H)
    assert r.status_code == 200
    return client
