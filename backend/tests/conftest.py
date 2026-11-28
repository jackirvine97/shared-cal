from collections.abc import Iterator
from pathlib import Path

import boto3
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from moto import mock_aws

from shared_cal.config import Settings
from shared_cal.main import create_app
from shared_cal.security import hash_password
from shared_cal.store import Store

PASSWORD = "correct-horse-battery"
TABLE = "shared-cal-test"
REGION = "eu-west-2"


def create_table(name: str = TABLE) -> None:
    """The same shape infra/app gives the real tables."""
    boto3.client("dynamodb", region_name=REGION).create_table(
        TableName=name,
        BillingMode="PAY_PER_REQUEST",
        AttributeDefinitions=[
            {"AttributeName": "pk", "AttributeType": "S"},
            {"AttributeName": "sk", "AttributeType": "S"},
        ],
        KeySchema=[
            {"AttributeName": "pk", "KeyType": "HASH"},
            {"AttributeName": "sk", "KeyType": "RANGE"},
        ],
    )


APP_JS = "console.log('the year planner');\n" * 100


@pytest.fixture
def web_dir(tmp_path: Path) -> Path:
    """A stand-in for frontend/dist, with a file beside it that must never be served."""
    web = tmp_path / "web"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<!doctype html><title>Our year</title>")
    (web / "assets" / "index-abc123.js").write_text(APP_JS)
    (web / "icon.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg'/>")
    (tmp_path / "secret.txt").write_text("not for the web")
    return web


@pytest.fixture
def settings() -> Settings:
    return Settings(_env_file=None, env="test", table_name=TABLE, aws_region=REGION)


@pytest.fixture
def aws(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """An in-memory stand-in for DynamoDB (moto): nothing to run, and nothing reaches AWS."""
    for var in ("AWS_PROFILE", "AWS_SESSION_TOKEN"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        create_table()
        yield


@pytest.fixture
def store(aws: None) -> Store:
    return Store.connect(TABLE, REGION)


@pytest.fixture
def app(settings: Settings, store: Store) -> FastAPI:
    store.create_user("jack", "Jack", "#3f6fd8", hash_password(PASSWORD))
    store.create_user("liv", "Liv", "#d4527f", hash_password(PASSWORD))
    store.create_category("Travel", "#8fa8e8", 0)
    return create_app(settings)


def _login(app: FastAPI, username: str) -> TestClient:
    client = TestClient(app)
    res = client.post("/api/auth/login", json={"username": username, "password": PASSWORD})
    assert res.status_code == 200, res.text
    return client


@pytest.fixture
def anon(app: FastAPI) -> TestClient:
    return TestClient(app)


@pytest.fixture
def jack(app: FastAPI) -> TestClient:
    return _login(app, "jack")


@pytest.fixture
def liv(app: FastAPI) -> TestClient:
    return _login(app, "liv")
