import argparse

import pytest
from fastapi.testclient import TestClient

from shared_cal import cli
from shared_cal.config import Settings

EVENTS = "/api/events?start=2027-01-01&end=2027-12-31"


@pytest.fixture
def create_key(settings: Settings, monkeypatch: pytest.MonkeyPatch, capsys):
    monkeypatch.setattr(cli, "get_settings", lambda: settings)

    def create() -> dict[str, str]:
        cli.cmd_create_api_key(argparse.Namespace(env=None, name="hub"))
        return {"X-API-Key": capsys.readouterr().out.strip()}

    return create


def test_a_key_can_read_the_calendar(jack: TestClient, anon: TestClient, create_key) -> None:
    event = {"title": "Lisbon", "start_date": "2027-03-10", "end_date": "2027-03-14"}
    jack.post("/api/events", json=event)
    key = create_key()
    assert [e["title"] for e in anon.get(EVENTS, headers=key).json()] == ["Lisbon"]
    assert [u["display_name"] for u in anon.get("/api/users", headers=key).json()] == [
        "Jack",
        "Liv",
    ]
    assert [c["name"] for c in anon.get("/api/categories", headers=key).json()] == ["Travel"]


def test_a_key_cannot_change_anything(anon: TestClient, create_key) -> None:
    key = create_key()
    changes = {
        (method.upper(), route)
        for route, methods in anon.app.openapi()["paths"].items()
        for method in methods
        if method != "get" and not route.startswith("/api/auth")
    }
    assert changes
    for method, route in changes:
        url = route.format(event_id=1, category_id=1, user_id=1)
        assert anon.request(method, url, headers=key, json={}).status_code == 401, (method, route)


def test_wrong_and_replaced_keys_are_turned_away(anon: TestClient, create_key) -> None:
    old, new = create_key(), create_key()
    assert anon.get(EVENTS, headers=new).status_code == 200
    for key in (old, {"X-API-Key": "wrong"}, {"X-API-Key": ""}, {}):
        assert anon.get(EVENTS, headers=key).status_code == 401


def test_only_a_hash_of_the_key_is_stored(store, app, create_key) -> None:
    key = create_key()["X-API-Key"]
    assert key not in str(store.table.scan()["Items"])
