from collections.abc import Sequence

from fastapi import APIRouter
from sqlalchemy import select

from shared_cal.deps import DB, CurrentUser
from shared_cal.models import User
from shared_cal.schemas import UserOut

router = APIRouter(prefix="/api/users", tags=["users"])


@router.get("", response_model=list[UserOut])
def list_users(db: DB, _: CurrentUser) -> Sequence[User]:
    return db.scalars(select(User).order_by(User.id)).all()
