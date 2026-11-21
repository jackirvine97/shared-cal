import os
from collections.abc import Iterator

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from shared_cal.config import Settings
from shared_cal.db import Base
from shared_cal.main import create_app
from shared_cal.models import Category, User
from shared_cal.security import hash_password

PASSWORD = "correct-horse-battery"


@pytest.fixture
def settings(tmp_path) -> Settings:
    # CI also runs the suite against Postgres by setting TEST_DATABASE_URL.
    url = os.environ.get("TEST_DATABASE_URL") or f"sqlite:///{tmp_path}/test.db"
    return Settings(
        _env_file=None,
        env="test",
        database_url=url,
        storage_dir=tmp_path / "uploads",
        max_upload_mb=1,
    )


@pytest.fixture
def app(settings: Settings) -> Iterator[FastAPI]:
    app = create_app(settings)
    engine = app.state.engine
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    with app.state.session_factory() as db:
        db.add_all(
            [
                User(
                    username="jack",
                    display_name="Jack",
                    color="#3f6fd8",
                    password_hash=hash_password(PASSWORD),
                ),
                User(
                    username="liv",
                    display_name="Liv",
                    color="#d4527f",
                    password_hash=hash_password(PASSWORD),
                ),
                Category(name="Travel", color="#8fa8e8", sort_order=0),
            ]
        )
        db.commit()
    yield app
    Base.metadata.drop_all(engine)
    engine.dispose()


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
