from collections.abc import Sequence
from datetime import date

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import select, update

from shared_cal.db import utcnow
from shared_cal.deps import DB, AppStorage, CurrentUser
from shared_cal.models import Category, Event, User
from shared_cal.schemas import EventIn, EventOut, EventPatch, RetagRequest, RetagResult

router = APIRouter(prefix="/api/events", tags=["events"])

MAX_RANGE_DAYS = 800
REQUIRED_FIELDS = ("title", "start_date", "end_date")


def get_event_or_404(db: DB, event_id: int) -> Event:
    event = db.get(Event, event_id)
    if event is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Event not found")
    return event


def _check_references(db: DB, category_id: int | None, person_id: int | None) -> None:
    if category_id is not None and db.get(Category, category_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown category")
    if person_id is not None and db.get(User, person_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown person")


@router.get("", response_model=list[EventOut])
def list_events(
    db: DB,
    _: CurrentUser,
    start: date = Query(description="First day of the window (inclusive)"),
    end: date = Query(description="Last day of the window (inclusive)"),
) -> Sequence[Event]:
    if end < start:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "end must be on or after start")
    if (end - start).days > MAX_RANGE_DAYS:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Window too large")
    stmt = (
        select(Event)
        .where(Event.start_date <= end, Event.end_date >= start)
        .order_by(Event.start_date, Event.end_date.desc(), Event.id)
    )
    return db.scalars(stmt).all()


@router.get("/uncategorised", response_model=list[EventOut])
def list_uncategorised(db: DB, _: CurrentUser) -> Sequence[Event]:
    """Every plan in "Other" (no category), across all years — the re-tag queue."""
    stmt = select(Event).where(Event.category_id.is_(None)).order_by(Event.start_date, Event.id)
    return db.scalars(stmt).all()


@router.post("/retag", response_model=RetagResult)
def retag_events(body: RetagRequest, db: DB, user: CurrentUser) -> RetagResult:
    """Give several plans the same category at once (category_id=null moves them to Other)."""
    _check_references(db, body.category_id, None)
    result = db.execute(
        update(Event)
        .where(Event.id.in_(body.event_ids))
        .values(category_id=body.category_id, updated_by_id=user.id, updated_at=utcnow())
    )
    db.commit()
    return RetagResult(updated=result.rowcount)


@router.post("", response_model=EventOut, status_code=status.HTTP_201_CREATED)
def create_event(body: EventIn, db: DB, user: CurrentUser) -> Event:
    _check_references(db, body.category_id, body.person_id)
    event = Event(**body.model_dump(), created_by_id=user.id, updated_by_id=user.id)
    db.add(event)
    db.commit()
    return event


@router.get("/{event_id}", response_model=EventOut)
def get_event(event_id: int, db: DB, _: CurrentUser) -> Event:
    return get_event_or_404(db, event_id)


@router.patch("/{event_id}", response_model=EventOut)
def update_event(event_id: int, body: EventPatch, db: DB, user: CurrentUser) -> Event:
    event = get_event_or_404(db, event_id)
    changes = body.model_dump(exclude_unset=True)

    for field in REQUIRED_FIELDS:
        if field in changes and changes[field] is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"{field} can't be empty")

    _check_references(db, changes.get("category_id"), changes.get("person_id"))
    start = changes.get("start_date", event.start_date)
    end = changes.get("end_date", event.end_date)
    if end < start:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "end_date must be on or after start_date"
        )

    for field, value in changes.items():
        setattr(event, field, value)
    event.updated_by_id = user.id
    db.commit()
    return event


@router.delete("/{event_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_event(event_id: int, db: DB, storage: AppStorage, _: CurrentUser) -> None:
    event = get_event_or_404(db, event_id)
    keys = [a.storage_key for a in event.attachments]
    db.delete(event)
    db.commit()
    for key in keys:
        storage.delete(key)
