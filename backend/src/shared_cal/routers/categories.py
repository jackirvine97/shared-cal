from collections.abc import Sequence

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from shared_cal.deps import DB, CurrentUser
from shared_cal.models import Category
from shared_cal.schemas import CategoryIn, CategoryOut, CategoryPatch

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


@router.get("", response_model=list[CategoryOut])
def list_categories(db: DB, _: CurrentUser) -> Sequence[Category]:
    return db.scalars(select(Category).order_by(Category.sort_order, Category.id)).all()


@router.post("", response_model=CategoryOut, status_code=status.HTTP_201_CREATED)
def create_category(body: CategoryIn, db: DB, _: CurrentUser) -> Category:
    sort_order = body.sort_order
    if sort_order is None:
        sort_order = (db.scalar(select(func.max(Category.sort_order))) or 0) + 1
    category = Category(name=body.name, color=body.color.lower(), sort_order=sort_order)
    db.add(category)
    _commit_unique(db)
    return category


@router.patch("/{category_id}", response_model=CategoryOut)
def update_category(category_id: int, body: CategoryPatch, db: DB, _: CurrentUser) -> Category:
    category = _get_or_404(db, category_id)
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    if "color" in changes:
        changes["color"] = changes["color"].lower()
    for field, value in changes.items():
        setattr(category, field, value)
    _commit_unique(db)
    return category


@router.delete("/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_category(category_id: int, db: DB, _: CurrentUser) -> None:
    db.delete(_get_or_404(db, category_id))
    db.commit()
