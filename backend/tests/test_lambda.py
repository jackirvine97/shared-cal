"""The Lambda entry point, fed the event shape a function URL sends (payload format 2.0)."""

import importlib
import json

import pytest

from shared_cal import config
from shared_cal.security import hash_password
from shared_cal.store import Store
from tests.conftest import PASSWORD, TABLE


def _event(method: str, path: str, body: dict | None = None, cookies: list[str] | None = None):
    return {
        "version": "2.0",
        "routeKey": "$default",
        "rawPath": path,
        "rawQueryString": "",
        "cookies": cookies or [],
        "headers": {"host": "abc.lambda-url.eu-west-2.on.aws", "content-type": "application/json"},
        "requestContext": {
            "http": {
                "method": method,
                "path": path,
                "protocol": "HTTP/1.1",
                "sourceIp": "203.0.113.1",
                "userAgent": "test",
            },
            "domainName": "abc.lambda-url.eu-west-2.on.aws",
            "stage": "$default",
        },
        "body": json.dumps(body) if body is not None else None,
        "isBase64Encoded": False,
    }


@pytest.fixture
def handler(store: Store, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("SHARED_CAL_ENV", "dev")
    monkeypatch.setenv("SHARED_CAL_TABLE_NAME", TABLE)
    monkeypatch.delenv("SHARED_CAL_AWS_PROFILE", raising=False)
    monkeypatch.chdir("/")  # no backend/.env in play
    config.get_settings.cache_clear()
    store.create_user("jack", "Jack", "#3f6fd8", hash_password(PASSWORD))
    import shared_cal.lambda_handler as module

    yield importlib.reload(module).handler
    config.get_settings.cache_clear()


def test_health_through_lambda(handler) -> None:
    res = handler(_event("GET", "/api/health"), None)
    assert res["statusCode"] == 200
    assert json.loads(res["body"]) == {"status": "ok", "env": "dev"}


def test_login_cookie_survives_the_lambda_round_trip(handler) -> None:
    res = handler(
        _event("POST", "/api/auth/login", {"username": "jack", "password": PASSWORD}), None
    )
    assert res["statusCode"] == 200
    cookie = next(c for c in res["cookies"] if c.startswith("shared_cal_session="))
    me = handler(_event("GET", "/api/auth/me", cookies=[cookie.split(";")[0]]), None)
    assert json.loads(me["body"])["username"] == "jack"
