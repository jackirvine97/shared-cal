import contextlib
import json
import urllib.error
import urllib.request
from datetime import date, time

import boto3
import pytest
from fastapi.testclient import TestClient

from shared_cal.config import Settings
from shared_cal.notify import event_added
from shared_cal.store import Event

from .conftest import REGION

SSM_FOLDER = "/shared-cal-test/"


@pytest.fixture
def settings(settings: Settings) -> Settings:
    return settings.model_copy(update={"telegram_ssm_folder": SSM_FOLDER})


@pytest.fixture
def posts(monkeypatch: pytest.MonkeyPatch) -> list[urllib.request.Request]:
    sent: list[urllib.request.Request] = []

    def urlopen(request: urllib.request.Request, timeout: float):
        sent.append(request)
        return contextlib.nullcontext()

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    return sent


@pytest.fixture
def telegram_bot(aws: None) -> None:
    ssm = boto3.client("ssm", region_name=REGION)
    for name, value in {"TELEGRAM_BOT_TOKEN": "1:token", "TELEGRAM_CHAT_ID": "-100"}.items():
        ssm.put_parameter(Name=SSM_FOLDER + name, Value=value, Type="SecureString")


def _create(client: TestClient, **body) -> None:
    res = client.post("/api/events", json={"title": "Lisbon", **body})
    assert res.status_code == 201, res.text


def test_posts_new_events_to_telegram(
    jack: TestClient, telegram_bot: None, posts: list[urllib.request.Request]
) -> None:
    liv_id = next(u["id"] for u in jack.get("/api/users").json() if u["username"] == "liv")
    _create(
        jack,
        title="Dentist",
        start_date="2027-06-09",
        end_date="2027-06-09",
        start_time="09:30",
        end_time="10:00",
        person_id=liv_id,
    )

    [request] = posts
    assert request.full_url == "https://api.telegram.org/bot1:token/sendMessage"
    assert request.get_header("User-agent") == "shared-cal"
    assert json.loads(request.data) == {
        "chat_id": "-100",
        "text": "Jack added Dentist for Liv · Wed 9 Jun 2027, 09:30–10:00",
    }


@pytest.mark.parametrize(("flag", "expected_posts"), [("true", 1), ("false", 0)])
def test_whoever_adds_an_event_can_choose_not_to_post_it(
    jack: TestClient,
    telegram_bot: None,
    posts: list[urllib.request.Request],
    flag: str,
    expected_posts: int,
) -> None:
    event = {"title": "Lisbon", "start_date": "2027-03-10", "end_date": "2027-03-14"}
    added = jack.post(f"/api/events?post_to_telegram={flag}", json=event)
    assert (added.status_code, len(posts)) == (201, expected_posts)


def test_describes_ranges_and_yearly_plans() -> None:
    trip = Event(id=1, title="Lisbon", start_date=date(2027, 3, 10), end_date=date(2027, 3, 14))
    nye = Event(id=2, title="NYE", start_date=date(2026, 12, 30), end_date=date(2027, 1, 2))
    bday = Event(
        id=3,
        title="Liv's birthday",
        start_date=date(2027, 5, 2),
        end_date=date(2027, 5, 2),
        start_time=time(19),
        repeats_yearly=True,
    )

    assert event_added(trip, "Liv", None) == "Liv added Lisbon · Wed 10 Mar – Sun 14 Mar 2027"
    assert event_added(nye, "Jack", None) == "Jack added NYE · Wed 30 Dec 2026 – Sat 2 Jan 2027"
    assert (
        event_added(bday, "Jack", None)
        == "Jack added Liv's birthday · Sun 2 May 2027, 19:00 · every year"
    )


def test_saves_the_event_without_a_telegram_bot(
    jack: TestClient, posts: list[urllib.request.Request]
) -> None:
    _create(jack, start_date="2027-03-10", end_date="2027-03-14")
    assert posts == []


def test_saves_the_event_when_telegram_is_down(
    jack: TestClient, telegram_bot: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    def urlopen(request: urllib.request.Request, timeout: float):
        raise urllib.error.URLError("unreachable")

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    _create(jack, start_date="2027-03-10", end_date="2027-03-14")
    assert len(jack.get("/api/events/uncategorised").json()) == 1
