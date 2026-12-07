import json
import logging
import urllib.request
from datetime import date

import boto3
from botocore.exceptions import BotoCoreError, ClientError

from shared_cal.config import Settings
from shared_cal.store import Event

log = logging.getLogger(__name__)


class DiscordWebhook:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._url: str | None = None

    @property
    def enabled(self) -> bool:
        return bool(self._settings.discord_webhook_param)

    def _webhook_url(self) -> str | None:
        if self._url is None and self.enabled:
            s = self._settings
            session = boto3.Session(profile_name=s.aws_profile or None, region_name=s.aws_region)
            try:
                param = session.client("ssm").get_parameter(
                    Name=s.discord_webhook_param, WithDecryption=True
                )
                self._url = param["Parameter"]["Value"]
            except (BotoCoreError, ClientError) as err:
                log.warning("No Discord webhook URL, so no update was posted: %s", err)
        return self._url

    def post(self, text: str) -> None:
        url = self._webhook_url()
        if url is None:
            return
        request = urllib.request.Request(
            url,
            data=json.dumps({"content": text, "allowed_mentions": {"parse": []}}).encode(),
            headers={"Content-Type": "application/json", "User-Agent": "shared-cal"},
        )
        try:
            with urllib.request.urlopen(request, timeout=5):
                pass
        except OSError as err:
            log.warning("Couldn't post the update to Discord: %s", err)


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
        f"{author} added **{event.title}**" + (f" for {person}" if person else ""),
        _when(event),
    ]
    if event.repeats_yearly:
        parts.append("every year")
    return " · ".join(parts)
