from datetime import date

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status

from shared_cal.deps import DB, CurrentUser, EventAuthor, Telegram, require_reader
from shared_cal.notify import event_added
from shared_cal.schemas import (
    YEARLY_TOO_LONG,
    EventIn,
    EventOut,
    EventPatch,
    RetagRequest,
    RetagResult,
)
from shared_cal.store import Event, utcnow

router = APIRouter(prefix="/api/events", tags=["events"])

MAX_RANGE_DAYS = 800
REQUIRED_FIELDS = ("title", "start_date", "end_date", "repeats_yearly")


def shift_years(day: date, years: int) -> date:
    try:
        return day.replace(year=day.year + years)
    except ValueError:  # 29 February outside a leap year
        return day.replace(year=day.year + years, day=28)


def occurrences(event: Event, start: date, end: date) -> list[EventOut]:
    years = (
        range(max(0, start.year - event.end_date.year), end.year - event.start_date.year + 1)
        if event.repeats_yearly
        else range(1)
    )
    found = []
    for offset in years:
        first, last = shift_years(event.start_date, offset), shift_years(event.end_date, offset)
        if first <= end and last >= start:
            update = {"start_date": first, "end_date": last, "year_offset": offset}
            found.append(EventOut.model_validate(event).model_copy(update=update))
    return found


def get_event_or_404(db: DB, event_id: int) -> Event:
    event = db.get_event(event_id)
    if event is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Event not found")
    return event


def _check_references(db: DB, category_id: int | None, person_id: int | None) -> None:
    if category_id is not None and db.get_category(category_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown category")
    if person_id is not None and db.get_user(person_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown person")


@router.get("", response_model=list[EventOut], dependencies=[Depends(require_reader)])
def list_events(
    db: DB,
    start: date = Query(description="First day of the window (inclusive)"),
    end: date = Query(description="Last day of the window (inclusive)"),
) -> list[EventOut]:
    if end < start:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "end must be on or after start")
    if (end - start).days > MAX_RANGE_DAYS:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Window too large")
    overlapping = [o for e in db.list_events() for o in occurrences(e, start, end)]
    # Earliest first; on the same day, longer plans first so they take the top lanes.
    return sorted(overlapping, key=lambda e: (e.start_date, -e.end_date.toordinal(), e.id))


@router.get("/uncategorised", response_model=list[EventOut])
def list_uncategorised(db: DB, _: CurrentUser) -> list[Event]:
    """Every plan in "Other" (no category), across all years — the re-tag queue."""
    queue = [e for e in db.list_events() if e.category_id is None]
    return sorted(queue, key=lambda e: (e.start_date, e.id))


@router.post("/retag", response_model=RetagResult)
def retag_events(body: RetagRequest, db: DB, user: CurrentUser) -> RetagResult:
    """Give several plans the same category at once (category_id=null moves them to Other)."""
    _check_references(db, body.category_id, None)
    wanted = set(body.event_ids)
    events = [e for e in db.list_events() if e.id in wanted]
    now = utcnow()
    for event in events:
        event.category_id = body.category_id
        event.updated_by_id = user.id
        event.updated_at = now
    db.save_events(events)
    return RetagResult(updated=len(events))


@router.post("", response_model=EventOut, status_code=status.HTTP_201_CREATED)
def create_event(
    body: EventIn,
    db: DB,
    user: EventAuthor,
    telegram: Telegram,
    tasks: BackgroundTasks,
    post_to_telegram: bool = Query(
        default=True, description="Whether to post the new event to the Telegram chat"
    ),
) -> Event:
    _check_references(db, body.category_id, body.person_id)
    event = db.create_event(**body.model_dump(), created_by_id=user.id, updated_by_id=user.id)
    if post_to_telegram and telegram.enabled:
        person = db.get_user(event.person_id) if event.person_id else None
        text = event_added(event, user.display_name, person.display_name if person else None)
        tasks.add_task(telegram.post, text)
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
    if changes.get("repeats_yearly", event.repeats_yearly) and (end - start).days >= 365:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, YEARLY_TOO_LONG)

    for field, value in changes.items():
        setattr(event, field, value)
    event.updated_by_id = user.id
    event.updated_at = utcnow()
    db.save_event(event)
    return event


@router.delete("/{event_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_event(event_id: int, db: DB, _: CurrentUser) -> None:
    db.delete_event(get_event_or_404(db, event_id).id)
