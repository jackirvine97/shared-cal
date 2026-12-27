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


def test_a_key_can_add_an_event_for_someone(anon: TestClient, create_key) -> None:
    key = create_key()
    liv_id = next(
        u["id"] for u in anon.get("/api/users", headers=key).json() if u["username"] == "liv"
    )
    event = {"title": "Dentist", "start_date": "2027-03-10", "end_date": "2027-03-10"}
    added = anon.post(f"/api/events?added_by_id={liv_id}", headers=key, json=event)
    assert (added.status_code, added.json()["created_by_id"]) == (201, liv_id)
    for unknown in ("", "?added_by_id=99"):
        assert anon.post(f"/api/events{unknown}", headers=key, json=event).status_code == 422
    assert len(anon.get(EVENTS, headers=key).json()) == 1


def test_people_can_only_add_events_as_themselves(jack: TestClient, anon: TestClient) -> None:
    jack_id = jack.get("/api/auth/me").json()["id"]
    event = {"title": "Dentist", "start_date": "2027-03-10", "end_date": "2027-03-10"}
    added = jack.post(f"/api/events?added_by_id={jack_id + 1}", json=event)
    assert added.json()["created_by_id"] == jack_id
    assert anon.post(f"/api/events?added_by_id={jack_id}", json=event).status_code == 401


def test_a_key_cannot_change_anything_else(anon: TestClient, create_key) -> None:
    key = create_key()
    changes = {
        (method.upper(), route)
        for route, methods in anon.app.openapi()["paths"].items()
        for method in methods
        if method != "get" and not route.startswith("/api/auth")
        if (method, route) != ("post", "/api/events")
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
