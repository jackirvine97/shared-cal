from fastapi.testclient import TestClient


def _create(client: TestClient, **overrides) -> dict:
    body = {"title": "Lisbon", "start_date": "2027-03-10", "end_date": "2027-03-14"} | overrides
    res = client.post("/api/events", json=body)
    assert res.status_code == 201, res.text
    return res.json()


def _list(client: TestClient, start: str, end: str) -> list[dict]:
    res = client.get("/api/events", params={"start": start, "end": end})
    assert res.status_code == 200, res.text
    return res.json()


def test_create_and_list_by_overlap(jack: TestClient) -> None:
    nye = _create(jack, title="New Year", start_date="2026-12-30", end_date="2027-01-02")
    _create(jack, title="Spring", start_date="2027-04-01", end_date="2027-04-01")

    january = _list(jack, "2027-01-01", "2027-01-31")
    assert [e["id"] for e in january] == [nye["id"]]
    assert len(_list(jack, "2027-01-01", "2027-12-31")) == 2


def test_single_day_with_times_and_person(jack: TestClient) -> None:
    liv_id = next(u["id"] for u in jack.get("/api/users").json() if u["username"] == "liv")
    event = _create(
        jack,
        title="Dentist",
        start_date="2027-06-09",
        end_date="2027-06-09",
        start_time="09:30",
        end_time="10:00",
        person_id=liv_id,
    )
    assert event["start_time"] == "09:30:00"
    assert event["person_id"] == liv_id


def test_rejects_end_before_start(jack: TestClient) -> None:
    res = jack.post(
        "/api/events", json={"title": "x", "start_date": "2027-03-10", "end_date": "2027-03-09"}
    )
    assert res.status_code == 422


def test_rejects_blank_title_and_unknown_refs(jack: TestClient) -> None:
    base = {"start_date": "2027-03-10", "end_date": "2027-03-10"}
    assert jack.post("/api/events", json={**base, "title": "   "}).status_code == 422
    assert (
        jack.post("/api/events", json={**base, "title": "x", "category_id": 999}).status_code == 422
    )
    assert (
        jack.post("/api/events", json={**base, "title": "x", "person_id": 999}).status_code == 422
    )


def test_patch_is_partial_and_tracks_editor(jack: TestClient, liv: TestClient) -> None:
    event = _create(jack, notes="flights booked")
    res = liv.patch(f"/api/events/{event['id']}", json={"title": "Lisbon & Porto"})
    assert res.status_code == 200
    updated = res.json()
    assert updated["title"] == "Lisbon & Porto"
    assert updated["notes"] == "flights booked"
    assert updated["created_by_id"] != updated["updated_by_id"]


def test_patch_validates_merged_dates(jack: TestClient) -> None:
    event = _create(jack)
    res = jack.patch(f"/api/events/{event['id']}", json={"end_date": "2027-03-01"})
    assert res.status_code == 422
    res = jack.patch(f"/api/events/{event['id']}", json={"title": None})
    assert res.status_code == 422


def test_patch_can_clear_optional_fields(jack: TestClient) -> None:
    cat_id = jack.get("/api/categories").json()[0]["id"]
    event = _create(jack, category_id=cat_id, notes="x")
    res = jack.patch(f"/api/events/{event['id']}", json={"category_id": None, "notes": None})
    assert res.json()["category_id"] is None
    assert res.json()["notes"] is None


def test_delete_event(jack: TestClient) -> None:
    event = _create(jack)
    assert jack.delete(f"/api/events/{event['id']}").status_code == 204
    assert jack.get(f"/api/events/{event['id']}").status_code == 404


def test_list_window_validation(jack: TestClient) -> None:
    assert (
        jack.get("/api/events", params={"start": "2027-02-01", "end": "2027-01-01"}).status_code
        == 400
    )
    assert (
        jack.get("/api/events", params={"start": "2020-01-01", "end": "2027-01-01"}).status_code
        == 400
    )


def _dates(events: list[dict]) -> list[tuple[str, str, int]]:
    return [(e["start_date"], e["end_date"], e["year_offset"]) for e in events]


def test_yearly_plan_shows_every_year_from_its_first(jack: TestClient) -> None:
    event = _create(
        jack,
        title="Mum's birthday",
        start_date="2026-05-03",
        end_date="2026-05-03",
        repeats_yearly=True,
    )
    assert event["repeats_yearly"] is True

    assert _list(jack, "2025-01-01", "2025-12-31") == []
    assert _dates(_list(jack, "2026-01-01", "2026-12-31")) == [("2026-05-03", "2026-05-03", 0)]
    later = _list(jack, "2030-01-01", "2030-12-31")
    assert _dates(later) == [("2030-05-03", "2030-05-03", 4)]
    assert later[0]["id"] == event["id"]

    res = jack.patch(f"/api/events/{event['id']}", json={"repeats_yearly": False})
    assert res.status_code == 200
    assert _list(jack, "2030-01-01", "2030-12-31") == []


def test_yearly_plan_on_29_february(jack: TestClient) -> None:
    _create(jack, start_date="2028-02-29", end_date="2028-02-29", repeats_yearly=True)
    assert _dates(_list(jack, "2029-01-01", "2029-12-31")) == [("2029-02-28", "2029-02-28", 1)]
    assert _dates(_list(jack, "2032-01-01", "2032-12-31")) == [("2032-02-29", "2032-02-29", 4)]


def test_yearly_plan_over_new_year_shows_twice_in_a_year(jack: TestClient) -> None:
    _create(jack, start_date="2026-12-31", end_date="2027-01-01", repeats_yearly=True)
    assert _dates(_list(jack, "2027-01-01", "2027-12-31")) == [
        ("2026-12-31", "2027-01-01", 0),
        ("2027-12-31", "2028-01-01", 1),
    ]


def test_yearly_plan_must_be_shorter_than_a_year(jack: TestClient) -> None:
    long = {"start_date": "2027-01-01", "end_date": "2028-01-01"}
    res = jack.post("/api/events", json={"title": "Year out", "repeats_yearly": True} | long)
    assert res.status_code == 422

    event = _create(jack, **long)
    res = jack.patch(f"/api/events/{event['id']}", json={"repeats_yearly": True})
    assert res.status_code == 422
    res = jack.patch(f"/api/events/{event['id']}", json={"repeats_yearly": None})
    assert res.status_code == 422


def test_categories_crud(jack: TestClient) -> None:
    res = jack.post("/api/categories", json={"name": "Gigs", "color": "#AABBCC"})
    assert res.status_code == 201
    gigs = res.json()
    assert gigs["color"] == "#aabbcc"
    assert (
        jack.post("/api/categories", json={"name": "Gigs", "color": "#000000"}).status_code == 409
    )
    assert jack.post("/api/categories", json={"name": "Bad", "color": "red"}).status_code == 422

    res = jack.patch(f"/api/categories/{gigs['id']}", json={"color": "#112233"})
    assert res.json()["color"] == "#112233"

    names = [c["name"] for c in jack.get("/api/categories").json()]
    assert names == ["Travel", "Gigs"]
