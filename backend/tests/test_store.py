"""The DynamoDB layer itself: ids, uniqueness, round-tripping and session expiry."""

from datetime import UTC, date, time, timedelta

import pytest

from shared_cal.store import AuthSession, Store, UsernameTaken, utcnow


def test_ids_count_up_per_kind(store: Store) -> None:
    a = store.create_category("A", "#111111", 0)
    b = store.create_category("B", "#222222", 1)
    e = store.create_event(title="x", start_date=date(2027, 1, 1), end_date=date(2027, 1, 1))
    assert (a.id, b.id, e.id) == (1, 2, 1)


def test_usernames_are_unique(store: Store) -> None:
    store.create_user("jack", "Jack", "#3f6fd8", "hash")
    with pytest.raises(UsernameTaken):
        store.create_user("jack", "Other", "#000000", "hash")
    assert [u.display_name for u in store.list_users()] == ["Jack"]


def test_event_round_trips_every_field(store: Store) -> None:
    created = store.create_event(
        title="Dentist",
        notes=None,
        start_date=date(2027, 6, 9),
        end_date=date(2027, 6, 9),
        start_time=time(9, 30),
        end_time=None,
        category_id=3,
        person_id=None,
    )
    assert store.get_event(created.id) == created


def test_sessions_carry_a_ttl_matching_their_expiry(store: Store) -> None:
    expires = utcnow().replace(microsecond=0) + timedelta(days=90)
    store.save_session(AuthSession(id="abc", user_id=1, expires_at=expires))
    item = store.table.get_item(Key={"pk": "SESSION", "sk": "abc"})["Item"]
    assert int(item["expires_ttl"]) == int(expires.replace(tzinfo=UTC).timestamp())
    assert store.get_session("abc").expires_at == expires


def test_bulk_save_handles_more_than_one_batch(store: Store) -> None:
    events = [
        store.create_event(title=f"e{i}", start_date=date(2027, 1, 1), end_date=date(2027, 1, 1))
        for i in range(60)
    ]
    for event in events:
        event.category_id = 7
    store.save_events(events)
    assert {e.category_id for e in store.list_events()} == {7}
