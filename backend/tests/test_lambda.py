"""The Lambda entry point, fed the event shape a function URL sends (payload format 2.0)."""

import base64
import gzip
import importlib
import json
from pathlib import Path

import pytest

from shared_cal import config
from shared_cal.security import hash_password
from shared_cal.store import Store
from tests.conftest import APP_JS, PASSWORD, TABLE


def _event(
    method: str,
    path: str,
    body: dict | None = None,
    cookies: list[str] | None = None,
    headers: dict[str, str] | None = None,
):
    return {
        "version": "2.0",
        "routeKey": "$default",
        "rawPath": path,
        "rawQueryString": "",
        "cookies": cookies or [],
        "headers": {"host": "abc.lambda-url.eu-west-2.on.aws", "content-type": "application/json"}
        | (headers or {}),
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


def _body(res: dict) -> bytes:
    raw = base64.b64decode(res["body"]) if res["isBase64Encoded"] else res["body"].encode()
    return gzip.decompress(raw) if res["headers"].get("content-encoding") == "gzip" else raw


@pytest.fixture
def lambda_env(store: Store, web_dir: Path, monkeypatch: pytest.MonkeyPatch):
    """The environment infra/app gives the function."""
    monkeypatch.setenv("SHARED_CAL_ENV", "dev")
    monkeypatch.setenv("SHARED_CAL_TABLE_NAME", TABLE)
    monkeypatch.setenv("SHARED_CAL_WEB_DIR", str(web_dir))
    monkeypatch.delenv("SHARED_CAL_AWS_PROFILE", raising=False)
    monkeypatch.chdir("/")  # no backend/.env in play
    config.get_settings.cache_clear()
    store.create_user("jack", "Jack", "#3f6fd8", hash_password(PASSWORD))
    yield
    config.get_settings.cache_clear()


@pytest.fixture
def handler(lambda_env: None):
    import shared_cal.lambda_handler as module

    return importlib.reload(module).handler


def test_health_through_lambda(handler) -> None:
    res = handler(_event("GET", "/api/health"), None)
    assert res["statusCode"] == 200
    assert json.loads(_body(res)) == {"status": "ok", "env": "dev"}


def test_login_cookie_survives_the_lambda_round_trip(handler) -> None:
    res = handler(
        _event("POST", "/api/auth/login", {"username": "jack", "password": PASSWORD}), None
    )
    assert res["statusCode"] == 200
    cookie = next(c for c in res["cookies"] if c.startswith("shared_cal_session="))
    me = handler(_event("GET", "/api/auth/me", cookies=[cookie.split(";")[0]]), None)
    assert json.loads(_body(me))["username"] == "jack"


def test_web_app_through_lambda(handler) -> None:
    page = handler(_event("GET", "/settings"), None)
    assert page["statusCode"] == 200
    assert _body(page).startswith(b"<!doctype html>")

    gzip_ok = {"accept-encoding": "gzip"}
    js = handler(_event("GET", "/assets/index-abc123.js", headers=gzip_ok), None)
    assert js["statusCode"] == 200
    assert js["isBase64Encoded"]  # gzip is binary, so it must travel base64-encoded
    assert js["headers"]["content-encoding"] == "gzip"
    assert _body(js).decode() == APP_JS

    icon = handler(_event("GET", "/icon.svg"), None)
    assert _body(icon).startswith(b"<svg")
