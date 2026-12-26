from fastapi import APIRouter, Depends, HTTPException, status

from shared_cal.deps import DB, CurrentUser, require_reader
from shared_cal.schemas import UserOut, UserPatch
from shared_cal.store import User

router = APIRouter(prefix="/api/users", tags=["users"])


@router.get("", response_model=list[UserOut], dependencies=[Depends(require_reader)])
def list_users(db: DB) -> list[User]:
    return db.list_users()


@router.patch("/{user_id}", response_model=UserOut)
def update_user(user_id: int, body: UserPatch, db: DB, _: CurrentUser) -> User:
    """Display name and colour only — it's a shared planner, so either of us can tidy these.
    Usernames and passwords stay CLI-only."""
    user = db.get_user(user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    if "color" in changes:
        changes["color"] = changes["color"].lower()
    for field, value in changes.items():
        setattr(user, field, value)
    db.save_user(user)
    return user
