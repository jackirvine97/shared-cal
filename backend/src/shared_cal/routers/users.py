from collections.abc import Sequence

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from shared_cal.deps import DB, CurrentUser
from shared_cal.models import User
from shared_cal.schemas import UserOut, UserPatch

router = APIRouter(prefix="/api/users", tags=["users"])


@router.get("", response_model=list[UserOut])
def list_users(db: DB, _: CurrentUser) -> Sequence[User]:
    return db.scalars(select(User).order_by(User.id)).all()


@router.patch("/{user_id}", response_model=UserOut)
def update_user(user_id: int, body: UserPatch, db: DB, _: CurrentUser) -> User:
    """Display name and colour only — it's a shared planner, so either of us can tidy these.
    Usernames and passwords stay CLI-only."""
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    if "color" in changes:
        changes["color"] = changes["color"].lower()
    for field, value in changes.items():
        setattr(user, field, value)
    db.commit()
    return user
