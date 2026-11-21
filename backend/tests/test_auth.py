from fastapi.testclient import TestClient

from shared_cal.config import Settings
from shared_cal.main import create_app
from tests.conftest import PASSWORD


def test_health_is_public(anon: TestClient) -> None:
    res = anon.get("/api/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_api_requires_login(anon: TestClient) -> None:
    for path in ("/api/auth/me", "/api/events?start=2027-01-01&end=2027-12-31", "/api/categories"):
        assert anon.get(path).status_code == 401


def test_login_sets_http_only_cookie(anon: TestClient) -> None:
    res = anon.post("/api/auth/login", json={"username": "Jack ", "password": PASSWORD})
    assert res.status_code == 200
    assert res.json()["display_name"] == "Jack"
    cookie = res.headers["set-cookie"]
    assert "HttpOnly" in cookie
    assert "SameSite=lax" in cookie
    assert anon.get("/api/auth/me").json()["username"] == "jack"


def test_wrong_password_and_unknown_user_look_the_same(anon: TestClient) -> None:
    wrong = anon.post("/api/auth/login", json={"username": "jack", "password": "nope"})
    unknown = anon.post("/api/auth/login", json={"username": "ghost", "password": "nope"})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()


def test_logout_revokes_session(jack: TestClient) -> None:
    assert jack.get("/api/auth/me").status_code == 200
    assert jack.post("/api/auth/logout").status_code == 204
    assert jack.get("/api/auth/me").status_code == 401


def test_lockout_after_repeated_failures(anon: TestClient, settings: Settings) -> None:
    for _ in range(settings.max_failed_logins):
        anon.post("/api/auth/login", json={"username": "liv", "password": "wrong"})
    res = anon.post("/api/auth/login", json={"username": "liv", "password": PASSWORD})
    assert res.status_code == 429


def test_users_listed_for_who_picker(jack: TestClient) -> None:
    names = [u["display_name"] for u in jack.get("/api/users").json()]
    assert names == ["Jack", "Liv"]


def test_origin_verify_secret_blocks_direct_calls(settings: Settings) -> None:
    app = create_app(settings.model_copy(update={"origin_verify_secret": "s3cret"}))
    client = TestClient(app)
    assert client.get("/api/health").status_code == 403
    assert client.get("/api/health", headers={"X-Origin-Verify": "s3cret"}).status_code == 200
    app.state.engine.dispose()
