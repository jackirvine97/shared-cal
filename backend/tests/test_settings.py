"""Settings page APIs: category usage counts, delete-and-move, reordering, re-tagging, people."""

from fastapi.testclient import TestClient


def _category(client: TestClient, name: str, color: str = "#123456") -> dict:
    res = client.post("/api/categories", json={"name": name, "color": color})
    assert res.status_code == 201, res.text
    return res.json()


def _event(client: TestClient, title: str, category_id: int | None = None) -> dict:
    body = {"title": title, "start_date": "2027-05-01", "end_date": "2027-05-02"}
    res = client.post("/api/events", json=body | {"category_id": category_id})
    assert res.status_code == 201, res.text
    return res.json()


def _categories(client: TestClient) -> dict[str, dict]:
    return {c["name"]: c for c in client.get("/api/categories").json()}


def test_categories_report_how_many_plans_use_them(jack: TestClient) -> None:
    work = _category(jack, "Work")
    _event(jack, "Offsite", work["id"])
    _event(jack, "Conference", work["id"])
    cats = _categories(jack)
    assert cats["Work"]["event_count"] == 2
    assert cats["Travel"]["event_count"] == 0


def test_deleting_a_used_category_moves_its_plans_to_other(jack: TestClient) -> None:
    work = _category(jack, "Work")
    a = _event(jack, "Offsite", work["id"])
    b = _event(jack, "Conference", work["id"])

    res = jack.delete(f"/api/categories/{work['id']}")
    assert res.status_code == 200
    assert res.json() == {"moved_to": None, "moved_event_ids": [a["id"], b["id"]]}

    queue = jack.get("/api/events/uncategorised").json()
    assert [e["title"] for e in queue] == ["Offsite", "Conference"]
    assert "Work" not in _categories(jack)


def test_deleting_can_move_plans_to_another_category(jack: TestClient, liv: TestClient) -> None:
    work = _category(jack, "Work")
    travel = _categories(jack)["Travel"]
    event = _event(jack, "Offsite", work["id"])

    res = liv.delete(f"/api/categories/{work['id']}", params={"move_to": travel["id"]})
    assert res.json()["moved_to"] == travel["id"]
    moved = jack.get(f"/api/events/{event['id']}").json()
    assert moved["category_id"] == travel["id"]
    assert moved["updated_by_id"] != moved["created_by_id"]  # Liv did the move


def test_delete_rejects_moving_to_itself_or_nowhere(jack: TestClient) -> None:
    work = _category(jack, "Work")
    assert (
        jack.delete(f"/api/categories/{work['id']}", params={"move_to": work["id"]}).status_code
        == 422
    )
    assert jack.delete(f"/api/categories/{work['id']}", params={"move_to": 999}).status_code == 422
    assert "Work" in _categories(jack)


def test_deleting_an_unused_category(jack: TestClient) -> None:
    temp = _category(jack, "Temp")
    res = jack.delete(f"/api/categories/{temp['id']}")
    assert res.json() == {"moved_to": None, "moved_event_ids": []}


def test_reorder_categories(jack: TestClient) -> None:
    a = _category(jack, "A")
    b = _category(jack, "B")
    travel = _categories(jack)["Travel"]
    res = jack.put("/api/categories/order", json={"ids": [b["id"], travel["id"], a["id"]]})
    assert res.status_code == 200
    assert [c["name"] for c in res.json()] == ["B", "Travel", "A"]
    assert [c["name"] for c in jack.get("/api/categories").json()] == ["B", "Travel", "A"]


def test_reorder_needs_every_category_once(jack: TestClient) -> None:
    a = _category(jack, "A")
    assert jack.put("/api/categories/order", json={"ids": [a["id"]]}).status_code == 422
    travel = _categories(jack)["Travel"]
    dupes = {"ids": [a["id"], a["id"], travel["id"]]}
    assert jack.put("/api/categories/order", json=dupes).status_code == 422


def test_bulk_retag(jack: TestClient) -> None:
    travel = _categories(jack)["Travel"]
    a = _event(jack, "One")
    b = _event(jack, "Two")
    c = _event(jack, "Three")

    res = jack.post(
        "/api/events/retag", json={"event_ids": [a["id"], b["id"]], "category_id": travel["id"]}
    )
    assert res.json() == {"updated": 2}
    assert [e["title"] for e in jack.get("/api/events/uncategorised").json()] == ["Three"]
    assert _categories(jack)["Travel"]["event_count"] == 2

    # And back to Other.
    jack.post("/api/events/retag", json={"event_ids": [a["id"]], "category_id": None})
    assert len(jack.get("/api/events/uncategorised").json()) == 2
    assert jack.get(f"/api/events/{c['id']}").json()["category_id"] is None


def test_retag_rejects_unknown_category(jack: TestClient) -> None:
    a = _event(jack, "One")
    res = jack.post("/api/events/retag", json={"event_ids": [a["id"]], "category_id": 999})
    assert res.status_code == 422


def test_people_can_change_name_and_colour(jack: TestClient, liv: TestClient) -> None:
    liv_id = next(u["id"] for u in jack.get("/api/users").json() if u["username"] == "liv")
    res = jack.patch(f"/api/users/{liv_id}", json={"display_name": "Olivia", "color": "#AA3366"})
    assert res.status_code == 200
    assert res.json() | {"id": 0} == {
        "id": 0,
        "username": "liv",
        "display_name": "Olivia",
        "color": "#aa3366",
    }
    assert liv.get("/api/auth/me").json()["display_name"] == "Olivia"
    assert jack.patch(f"/api/users/{liv_id}", json={"display_name": " "}).status_code == 422
    assert jack.patch(f"/api/users/{liv_id}", json={"username": "x"}).json()["username"] == "liv"
