from collections.abc import Iterable

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError

from shared_cal.db import utcnow
from shared_cal.deps import DB, CurrentUser
from shared_cal.models import Category, Event
from shared_cal.schemas import (
    CategoryDeleted,
    CategoryIn,
    CategoryOrder,
    CategoryOut,
    CategoryPatch,
)

router = APIRouter(prefix="/api/categories", tags=["categories"])


def _get_or_404(db: DB, category_id: int) -> Category:
    category = db.get(Category, category_id)
    if category is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Category not found")
    return category


def _commit_unique(db: DB) -> None:
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "A category with that name exists") from exc


def _with_counts(db: DB, categories: Iterable[Category]) -> list[CategoryOut]:
    counts = dict(
        db.execute(
            select(Event.category_id, func.count())
            .where(Event.category_id.is_not(None))
            .group_by(Event.category_id)
        ).all()
    )
    return [
        CategoryOut.model_validate(c).model_copy(update={"event_count": counts.get(c.id, 0)})
        for c in categories
    ]


def _ordered(db: DB) -> list[CategoryOut]:
    return _with_counts(db, db.scalars(select(Category).order_by(Category.sort_order, Category.id)))


@router.get("", response_model=list[CategoryOut])
def list_categories(db: DB, _: CurrentUser) -> list[CategoryOut]:
    return _ordered(db)


@router.post("", response_model=CategoryOut, status_code=status.HTTP_201_CREATED)
def create_category(body: CategoryIn, db: DB, _: CurrentUser) -> CategoryOut:
    sort_order = body.sort_order
    if sort_order is None:
        sort_order = (db.scalar(select(func.max(Category.sort_order))) or 0) + 1
    category = Category(name=body.name, color=body.color.lower(), sort_order=sort_order)
    db.add(category)
    _commit_unique(db)
    return CategoryOut.model_validate(category)


@router.put("/order", response_model=list[CategoryOut])
def reorder_categories(body: CategoryOrder, db: DB, _: CurrentUser) -> list[CategoryOut]:
    categories = {c.id: c for c in db.scalars(select(Category))}
    if len(body.ids) != len(categories) or set(body.ids) != set(categories):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Send every category id exactly once"
        )
    for position, category_id in enumerate(body.ids):
        categories[category_id].sort_order = position
    db.commit()
    return _ordered(db)


@router.patch("/{category_id}", response_model=CategoryOut)
def update_category(category_id: int, body: CategoryPatch, db: DB, _: CurrentUser) -> CategoryOut:
    category = _get_or_404(db, category_id)
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    if "color" in changes:
        changes["color"] = changes["color"].lower()
    for field, value in changes.items():
        setattr(category, field, value)
    _commit_unique(db)
    return _with_counts(db, [category])[0]


@router.delete("/{category_id}", response_model=CategoryDeleted)
def delete_category(
    category_id: int,
    db: DB,
    user: CurrentUser,
    move_to: int | None = Query(
        default=None, description="Category to move its plans to; omit to move them to Other"
    ),
) -> CategoryDeleted:
    category = _get_or_404(db, category_id)
    if move_to is not None and (move_to == category_id or db.get(Category, move_to) is None):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick another category")

    moved_ids = list(db.scalars(select(Event.id).where(Event.category_id == category_id)))
    if moved_ids:
        db.execute(
            update(Event)
            .where(Event.id.in_(moved_ids))
            .values(category_id=move_to, updated_by_id=user.id, updated_at=utcnow())
        )
    db.delete(category)
    db.commit()
    return CategoryDeleted(moved_to=move_to, moved_event_ids=moved_ids)
