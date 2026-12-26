import json
import logging
import urllib.request
from datetime import date

import boto3
from botocore.exceptions import BotoCoreError, ClientError

from shared_cal.config import Settings
from shared_cal.store import Event

log = logging.getLogger(__name__)


class TelegramChat:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._bot: tuple[str, str] | None = None

    @property
    def enabled(self) -> bool:
        return bool(self._settings.telegram_ssm_folder)

    def _token_and_chat_id(self) -> tuple[str, str] | None:
        if self._bot is None and self.enabled:
            s = self._settings
            session = boto3.Session(profile_name=s.aws_profile or None, region_name=s.aws_region)
            ssm = session.client("ssm")

            def read(name: str) -> str:
                param = ssm.get_parameter(Name=s.telegram_ssm_folder + name, WithDecryption=True)
                return param["Parameter"]["Value"]

            try:
                self._bot = read("TELEGRAM_BOT_TOKEN"), read("TELEGRAM_CHAT_ID")
            except (BotoCoreError, ClientError) as err:
                log.warning("No Telegram bot or chat, so no update was posted: %s", err)
        return self._bot

    def post(self, text: str) -> None:
        bot = self._token_and_chat_id()
        if bot is None:
            return
        token, chat_id = bot
        request = urllib.request.Request(
            f"https://api.telegram.org/bot{token}/sendMessage",
            data=json.dumps({"chat_id": chat_id, "text": text}).encode(),
            headers={"Content-Type": "application/json", "User-Agent": "shared-cal"},
        )
        try:
            with urllib.request.urlopen(request, timeout=5):
                pass
        except OSError as err:
            log.warning("Couldn't post the update to Telegram: %s", err)


def _day(day: date, with_year: bool = True) -> str:
    return f"{day:%a} {day.day} {day:%b}" + (f" {day.year}" if with_year else "")


def _when(event: Event) -> str:
    start, end = event.start_date, event.end_date
    if start != end:
        return f"{_day(start, start.year != end.year)} – {_day(end)}"
    times = "–".join(f"{t:%H:%M}" for t in (event.start_time, event.end_time) if t)
    return f"{_day(start)}, {times}" if times else _day(start)


def event_added(event: Event, author: str, person: str | None) -> str:
    parts = [
        f"{author} added {event.title}" + (f" for {person}" if person else ""),
        _when(event),
    ]
    if event.repeats_yearly:
        parts.append("every year")
    return " · ".join(parts)
