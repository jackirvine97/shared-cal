from collections import Counter
from collections.abc import Iterable

from fastapi import APIRouter, Depends, HTTPException, Query, status

from shared_cal.deps import DB, CurrentUser, require_reader
from shared_cal.schemas import (
    CategoryDeleted,
    CategoryIn,
    CategoryOrder,
    CategoryOut,
    CategoryPatch,
)
from shared_cal.store import Category, utcnow

router = APIRouter(prefix="/api/categories", tags=["categories"])


def _get_or_404(db: DB, category_id: int) -> Category:
    category = db.get_category(category_id)
    if category is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Category not found")
    return category


def _check_name_free(db: DB, name: str, category_id: int | None = None) -> None:
    if any(c.name == name and c.id != category_id for c in db.list_categories()):
        raise HTTPException(status.HTTP_409_CONFLICT, "A category with that name exists")


def _with_counts(db: DB, categories: Iterable[Category]) -> list[CategoryOut]:
    counts = Counter(e.category_id for e in db.list_events() if e.category_id is not None)
    return [
        CategoryOut.model_validate(c).model_copy(update={"event_count": counts.get(c.id, 0)})
        for c in categories
    ]


@router.get("", response_model=list[CategoryOut], dependencies=[Depends(require_reader)])
def list_categories(db: DB) -> list[CategoryOut]:
    return _with_counts(db, db.list_categories())


@router.post("", response_model=CategoryOut, status_code=status.HTTP_201_CREATED)
def create_category(body: CategoryIn, db: DB, _: CurrentUser) -> CategoryOut:
    _check_name_free(db, body.name)
    sort_order = body.sort_order
    if sort_order is None:
        sort_order = max((c.sort_order for c in db.list_categories()), default=0) + 1
    category = db.create_category(body.name, body.color.lower(), sort_order)
    return CategoryOut.model_validate(category)


@router.put("/order", response_model=list[CategoryOut])
def reorder_categories(body: CategoryOrder, db: DB, _: CurrentUser) -> list[CategoryOut]:
    categories = {c.id: c for c in db.list_categories()}
    if len(body.ids) != len(categories) or set(body.ids) != set(categories):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Send every category id exactly once"
        )
    for position, category_id in enumerate(body.ids):
        categories[category_id].sort_order = position
    db.save_categories(categories.values())
    return _with_counts(db, db.list_categories())


@router.patch("/{category_id}", response_model=CategoryOut)
def update_category(category_id: int, body: CategoryPatch, db: DB, _: CurrentUser) -> CategoryOut:
    category = _get_or_404(db, category_id)
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    if "name" in changes:
        _check_name_free(db, changes["name"], category_id)
    if "color" in changes:
        changes["color"] = changes["color"].lower()
    for field, value in changes.items():
        setattr(category, field, value)
    db.save_category(category)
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
    _get_or_404(db, category_id)
    if move_to is not None and (move_to == category_id or db.get_category(move_to) is None):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick another category")

    # Move the plans first, then delete the category: if anything fails partway, the category is
    # still there and deleting it again finishes the job.
    moved = sorted(
        (e for e in db.list_events() if e.category_id == category_id), key=lambda e: e.id
    )
    now = utcnow()
    for event in moved:
        event.category_id = move_to
        event.updated_by_id = user.id
        event.updated_at = now
    db.save_events(moved)
    db.delete_category(category_id)
    return CategoryDeleted(moved_to=move_to, moved_event_ids=[e.id for e in moved])
