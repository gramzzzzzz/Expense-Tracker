from conftest import H


def test_setup_login_csrf_and_seed(client):
    assert client.get("/api/auth/status").json() == {"setup": False, "authenticated": False}
    assert client.post("/api/sync", json={}, headers=H).status_code == 401
    assert client.post("/api/auth/setup", json={"password": "short"}, headers=H).status_code == 422
    assert client.post("/api/auth/setup", json={"password": "correct horse"}, headers=H).status_code == 200
    assert client.post("/api/auth/setup", json={"password": "correct horse"}, headers=H).status_code == 409
    assert client.post("/api/sync", json={"deviceId": "d1"}).status_code == 403  # no CSRF header
    r = client.post("/api/sync", json={"deviceId": "d1", "cursor": 0, "ops": [], "schema": 1}, headers=H).json()
    kinds = {x["entity"] for x in r["changes"]}
    assert kinds == {"category"}  # no starting accounts or means: the owner adds their own
    cats = [x["data"] for x in r["changes"] if x["entity"] == "category"]
    assert len([c for c in cats if c["kind"] == "spend"]) == 13 and len([c for c in cats if c["kind"] == "income"]) == 6
    assert [c["name"] for c in cats if c["countsAs"] == "investment"] == ["Investments"]


def test_login_rate_limit(client):
    client.post("/api/auth/setup", json={"password": "correct horse"}, headers=H)
    client.post("/api/auth/logout", headers=H)
    client.cookies.clear()
    codes = [client.post("/api/auth/login", json={"password": "wrong password"}, headers=H).status_code
             for _ in range(9)]
    assert codes[:8] == [401] * 8 and codes[8] == 429


def test_headers(authed):
    r = authed.get("/api/health")
    assert r.headers["cache-control"] == "no-store"
    assert "default-src 'self'" in r.headers["content-security-policy"]


def test_too_old_client(authed):
    r = authed.post("/api/sync", json={"deviceId": "d1", "schema": 0}, headers=H)
    assert r.status_code == 426


def test_reauth_redirects_home_without_a_session(client):
    # "Sign in again" opens /api/reauth; it must not need the app's own login, and must lead back to the app.
    r = client.get("/api/reauth", follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/"
    assert r.headers["cache-control"] == "no-store"
