"""The web app, served from the same Lambda as the API (SHARED_CAL_WEB_DIR)."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from shared_cal.config import Settings
from shared_cal.main import create_app
from shared_cal.web import CACHE_FOREVER, CACHE_REVALIDATE
from tests.conftest import APP_JS


@pytest.fixture
def client(settings: Settings, aws: None, web_dir: Path) -> TestClient:
    return TestClient(create_app(settings.model_copy(update={"web_dir": web_dir})))


@pytest.mark.parametrize("path", ["/", "/settings", "/settings/people"])
def test_pages_get_the_app_shell(client: TestClient, path: str) -> None:
    res = client.get(path)
    assert res.status_code == 200
    assert res.text.startswith("<!doctype html>")
    assert res.headers["content-type"].startswith("text/html")
    assert res.headers["cache-control"] == CACHE_REVALIDATE


def test_hashed_assets_are_cached_for_a_year_and_compressed(client: TestClient) -> None:
    res = client.get("/assets/index-abc123.js", headers={"Accept-Encoding": "gzip"})
    assert res.status_code == 200
    assert res.text == APP_JS
    assert res.headers["cache-control"] == CACHE_FOREVER
    assert res.headers["content-encoding"] == "gzip"


def test_other_files_are_checked_on_every_load(client: TestClient) -> None:
    res = client.get("/icon.svg")
    assert res.status_code == 200
    assert res.headers["content-type"] == "image/svg+xml"
    assert res.headers["cache-control"] == CACHE_REVALIDATE


@pytest.mark.parametrize("path", ["/missing.png", "/assets/index-old999.js"])
def test_missing_files_are_404s_not_the_app_shell(client: TestClient, path: str) -> None:
    assert client.get(path).status_code == 404


def test_api_paths_never_get_the_app_shell(client: TestClient) -> None:
    assert client.get("/api/nope").json() == {"detail": "Not Found"}
    assert client.get("/api").status_code == 404
    assert client.get("/api/health").json()["status"] == "ok"
    assert client.get("/api/auth/me").status_code == 401


@pytest.mark.parametrize("path", ["/..%2fsecret.txt", "/assets/..%2f..%2fsecret.txt"])
def test_nothing_outside_the_build_is_served(client: TestClient, path: str) -> None:
    res = client.get(path)
    assert res.status_code == 404
    assert "not for the web" not in res.text


def test_security_headers(client: TestClient) -> None:
    for path in ("/", "/api/health"):
        headers = client.get(path).headers
        assert headers["x-content-type-options"] == "nosniff"
        assert headers["x-frame-options"] == "DENY"


def test_without_a_build_only_the_api_is_served(anon: TestClient) -> None:
    assert anon.get("/").status_code == 404
    assert anon.get("/api/health").status_code == 200


def test_a_bundle_without_index_html_fails_at_startup(
    settings: Settings, aws: None, tmp_path: Path
) -> None:
    with pytest.raises(RuntimeError, match=r"No index\.html"):
        create_app(settings.model_copy(update={"web_dir": tmp_path}))
