"""Everything the app stores, in one DynamoDB table per environment.

Items, by partition key (pk) and sort key (sk):

    pk        sk                         what
    COUNTER   users | categories | events  the last id handed out for each kind
    USER      0000000001                 a login
    USERNAME  jack                       username -> user id, which keeps usernames unique
    SESSION   <sha256 of cookie token>   a signed-in browser; DynamoDB deletes it after expiry (TTL)
    CATEGORY  0000000001                 a category
    EVENT     0000000001                 a plan

Each kind lives in a single partition. Two people make a few hundred items at most, so listing a
kind is one Query and any filtering happens in Python: simpler than secondary indexes, and still a
fraction of a cent a month.
"""

from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field, fields
from datetime import UTC, date, datetime, time
from types import NoneType, UnionType
from typing import Any, Union, get_args, get_origin, get_type_hints

import boto3
from boto3.dynamodb.conditions import Key
from botocore.config import Config
from botocore.exceptions import ClientError


def utcnow() -> datetime:
    """Naive UTC timestamp. The API has always returned timestamps without a zone."""
    return datetime.now(UTC).replace(tzinfo=None)


# ── Records ───────────────────────────────────────────────────────────────────


@dataclass
class User:
    id: int
    username: str
    display_name: str
    color: str
    password_hash: str
    failed_logins: int = 0
    locked_until: datetime | None = None
    created_at: datetime = field(default_factory=utcnow)


@dataclass
class AuthSession:
    """A login session. `id` is the SHA-256 of the cookie token, so a leaked table can't be
    replayed as cookies."""

    id: str
    user_id: int
    expires_at: datetime
    created_at: datetime = field(default_factory=utcnow)
    last_seen_at: datetime = field(default_factory=utcnow)
    user_agent: str | None = None


@dataclass
class Category:
    id: int
    name: str
    color: str
    sort_order: int = 0
    created_at: datetime = field(default_factory=utcnow)


@dataclass
class Event:
    """Something on the planner. Dates are calendar days; `end_date` is inclusive."""

    id: int
    title: str
    start_date: date
    end_date: date
    notes: str | None = None
    start_time: time | None = None
    end_time: time | None = None
    category_id: int | None = None
    # Who the event is for; None means both of us.
    person_id: int | None = None
    created_by_id: int | None = None
    updated_by_id: int | None = None
    created_at: datetime = field(default_factory=utcnow)
    updated_at: datetime = field(default_factory=utcnow)


class UsernameTaken(Exception):
    pass


# ── Item encoding ─────────────────────────────────────────────────────────────


def _sk(record_id: int) -> str:
    # Zero-padded so items sort by id within their partition.
    return f"{record_id:010d}"


def _encode(value: Any) -> Any:
    if isinstance(value, datetime | date | time):
        return value.isoformat()
    return value


def _decode(hint: Any, value: Any) -> Any:
    if value is None:
        return None
    if get_origin(hint) in (Union, UnionType):
        hint = next(arg for arg in get_args(hint) if arg is not NoneType)
    if hint is datetime:
        return datetime.fromisoformat(value)
    if hint is date:
        return date.fromisoformat(value)
    if hint is time:
        return time.fromisoformat(value)
    if hint is int:
        return int(value)  # DynamoDB numbers come back as Decimal
    return value


def _to_item(pk: str, sk: str, record: Any, **extra: Any) -> dict[str, Any]:
    item = {"pk": pk, "sk": sk}
    item.update({f.name: _encode(getattr(record, f.name)) for f in fields(record)})
    item.update(extra)
    return item


def _from_item[T](cls: type[T], item: dict[str, Any]) -> T:
    hints = get_type_hints(cls)
    return cls(
        **{f.name: _decode(hints[f.name], item[f.name]) for f in fields(cls) if f.name in item}
    )


# ── Store ─────────────────────────────────────────────────────────────────────


class Store:
    """The app's data, read and written straight from DynamoDB. One instance per process."""

    def __init__(self, table: Any) -> None:
        self.table = table

    @classmethod
    def connect(cls, table_name: str, region: str, profile: str | None = None) -> "Store":
        session = boto3.Session(profile_name=profile or None, region_name=region)
        dynamodb = session.resource("dynamodb", config=Config(retries={"mode": "standard"}))
        return cls(dynamodb.Table(table_name))

    # Generic helpers

    def _get[T](self, cls: type[T], pk: str, sk: str) -> T | None:
        item = self.table.get_item(Key={"pk": pk, "sk": sk}).get("Item")
        return _from_item(cls, item) if item else None

    def _query(self, pk: str) -> Iterator[dict[str, Any]]:
        kwargs: dict[str, Any] = {"KeyConditionExpression": Key("pk").eq(pk)}
        while True:
            page = self.table.query(**kwargs)
            yield from page["Items"]
            if "LastEvaluatedKey" not in page:
                return
            kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]

    def _next_id(self, kind: str) -> int:
        res = self.table.update_item(
            Key={"pk": "COUNTER", "sk": kind},
            UpdateExpression="ADD #value :one",
            ExpressionAttributeNames={"#value": "value"},
            ExpressionAttributeValues={":one": 1},
            ReturnValues="UPDATED_NEW",
        )
        return int(res["Attributes"]["value"])

    # Users

    def list_users(self) -> list[User]:
        return [_from_item(User, item) for item in self._query("USER")]

    def get_user(self, user_id: int) -> User | None:
        return self._get(User, "USER", _sk(user_id))

    def get_user_by_username(self, username: str) -> User | None:
        link = self.table.get_item(Key={"pk": "USERNAME", "sk": username}).get("Item")
        return self.get_user(int(link["user_id"])) if link else None

    def create_user(self, username: str, display_name: str, color: str, password_hash: str) -> User:
        user = User(
            id=self._next_id("users"),
            username=username,
            display_name=display_name,
            color=color,
            password_hash=password_hash,
        )
        items = [
            _to_item("USER", _sk(user.id), user),
            {"pk": "USERNAME", "sk": username, "user_id": user.id},
        ]
        # Both items or neither: the USERNAME item is what makes a duplicate username fail. (The
        # table's own client converts Python values, like table.put_item does.)
        try:
            self.table.meta.client.transact_write_items(
                TransactItems=[
                    {
                        "Put": {
                            "TableName": self.table.name,
                            "Item": item,
                            "ConditionExpression": "attribute_not_exists(pk)",
                        }
                    }
                    for item in items
                ]
            )
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "TransactionCanceledException":
                raise UsernameTaken(username) from exc
            raise
        return user

    def save_user(self, user: User) -> None:
        self.table.put_item(Item=_to_item("USER", _sk(user.id), user))

    # Sessions

    def get_session(self, session_id: str) -> AuthSession | None:
        return self._get(AuthSession, "SESSION", session_id)

    def save_session(self, session: AuthSession) -> None:
        # DynamoDB's TTL deletes expired sessions by itself (within a day or two); reads still
        # check expires_at, so a session that's waiting to be deleted is already unusable.
        ttl = int(session.expires_at.replace(tzinfo=UTC).timestamp())
        self.table.put_item(Item=_to_item("SESSION", session.id, session, expires_ttl=ttl))

    def delete_session(self, session_id: str) -> None:
        self.table.delete_item(Key={"pk": "SESSION", "sk": session_id})

    # Categories

    def list_categories(self) -> list[Category]:
        categories = [_from_item(Category, item) for item in self._query("CATEGORY")]
        return sorted(categories, key=lambda c: (c.sort_order, c.id))

    def get_category(self, category_id: int) -> Category | None:
        return self._get(Category, "CATEGORY", _sk(category_id))

    def create_category(self, name: str, color: str, sort_order: int) -> Category:
        category = Category(
            id=self._next_id("categories"), name=name, color=color, sort_order=sort_order
        )
        self.save_category(category)
        return category

    def save_category(self, category: Category) -> None:
        self.table.put_item(Item=_to_item("CATEGORY", _sk(category.id), category))

    def save_categories(self, categories: Iterable[Category]) -> None:
        with self.table.batch_writer() as batch:
            for category in categories:
                batch.put_item(Item=_to_item("CATEGORY", _sk(category.id), category))

    def delete_category(self, category_id: int) -> None:
        self.table.delete_item(Key={"pk": "CATEGORY", "sk": _sk(category_id)})

    # Events

    def list_events(self) -> list[Event]:
        return [_from_item(Event, item) for item in self._query("EVENT")]

    def get_event(self, event_id: int) -> Event | None:
        return self._get(Event, "EVENT", _sk(event_id))

    def create_event(self, **values: Any) -> Event:
        event = Event(id=self._next_id("events"), **values)
        self.save_event(event)
        return event

    def save_event(self, event: Event) -> None:
        self.table.put_item(Item=_to_item("EVENT", _sk(event.id), event))

    def save_events(self, events: Iterable[Event]) -> None:
        """Many at once, 25 per request. Not all-or-nothing: if it fails partway, running the same
        change again finishes it."""
        with self.table.batch_writer() as batch:
            for event in events:
                batch.put_item(Item=_to_item("EVENT", _sk(event.id), event))

    def delete_event(self, event_id: int) -> None:
        self.table.delete_item(Key={"pk": "EVENT", "sk": _sk(event_id)})
