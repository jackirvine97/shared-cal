from datetime import date, datetime, time
from typing import Annotated, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

HexColor = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)]


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ── Auth / users ──────────────────────────────────────────────────────────────


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=50)
    password: str = Field(min_length=1, max_length=200)


class UserOut(ORMModel):
    id: int
    username: str
    display_name: str
    color: str


class UserPatch(BaseModel):
    display_name: (
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
        | None
    ) = None
    color: HexColor | None = None


# ── Categories ────────────────────────────────────────────────────────────────


class CategoryIn(BaseModel):
    name: Name
    color: HexColor
    sort_order: int | None = None


class CategoryPatch(BaseModel):
    name: Name | None = None
    color: HexColor | None = None
    sort_order: int | None = None


class CategoryOut(ORMModel):
    id: int
    name: str
    color: str
    sort_order: int
    event_count: int = 0


class CategoryOrder(BaseModel):
    ids: list[int] = Field(min_length=1)


class CategoryDeleted(BaseModel):
    """What happened to the deleted category's events. moved_to=None means they're now "Other"."""

    moved_to: int | None
    moved_event_ids: list[int]


class RetagRequest(BaseModel):
    event_ids: list[int] = Field(min_length=1, max_length=2000)
    category_id: int | None


class RetagResult(BaseModel):
    updated: int


# ── Events ────────────────────────────────────────────────────────────────────


YEARLY_TOO_LONG = "A plan that repeats every year must be shorter than a year"


class _EventFields(BaseModel):
    @model_validator(mode="after")
    def _check_ranges(self) -> Self:
        start, end = getattr(self, "start_date", None), getattr(self, "end_date", None)
        if start and end and end < start:
            raise ValueError("end_date must be on or after start_date")
        if start and end and self.repeats_yearly and (end - start).days >= 365:
            raise ValueError(YEARLY_TOO_LONG)
        return self


class EventIn(_EventFields):
    title: Title
    notes: str | None = Field(default=None, max_length=10_000)
    start_date: date
    end_date: date
    start_time: time | None = None
    end_time: time | None = None
    category_id: int | None = None
    person_id: int | None = None
    repeats_yearly: bool = False


class EventPatch(_EventFields):
    """Partial update. Fields that are omitted are left alone; explicit nulls clear them."""

    title: Title | None = None
    notes: str | None = Field(default=None, max_length=10_000)
    start_date: date | None = None
    end_date: date | None = None
    start_time: time | None = None
    end_time: time | None = None
    category_id: int | None = None
    person_id: int | None = None
    repeats_yearly: bool | None = None


class EventOut(ORMModel):
    id: int
    title: str
    notes: str | None
    start_date: date
    end_date: date
    start_time: time | None
    end_time: time | None
    category_id: int | None
    person_id: int | None
    repeats_yearly: bool
    # How many years after the plan's first year this copy of a yearly plan falls.
    year_offset: int = 0
    created_by_id: int | None
    updated_by_id: int | None
    created_at: datetime
    updated_at: datetime
