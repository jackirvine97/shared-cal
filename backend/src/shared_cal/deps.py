from collections.abc import Iterator
from datetime import timedelta
from typing import Annotated

from fastapi import Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from shared_cal.config import Settings
from shared_cal.db import utcnow
from shared_cal.models import AuthSession, User
from shared_cal.security import hash_token
from shared_cal.storage import Storage


def get_db(request: Request) -> Iterator[Session]:
    with request.app.state.session_factory() as session:
        yield session


def get_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_storage(request: Request) -> Storage:
    return request.app.state.storage


DB = Annotated[Session, Depends(get_db)]
AppSettings = Annotated[Settings, Depends(get_settings)]
AppStorage = Annotated[Storage, Depends(get_storage)]


def set_session_cookie(response: Response, token: str, settings: Settings) -> None:
    response.set_cookie(
        settings.cookie_name,
        token,
        max_age=settings.session_days * 24 * 3600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )


def current_user(request: Request, response: Response, db: DB, settings: AppSettings) -> User:
    token = request.cookies.get(settings.cookie_name)
    if not token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not signed in")

    auth_session = db.get(AuthSession, hash_token(token))
    now = utcnow()
    if auth_session is None or auth_session.expires_at <= now:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session expired")

    # Sliding expiry: anyone who opens the app at least once per `session_days` stays signed in.
    if now - auth_session.last_seen_at > timedelta(hours=1):
        auth_session.last_seen_at = now
        auth_session.expires_at = now + timedelta(days=settings.session_days)
        db.commit()
        set_session_cookie(response, token, settings)

    return auth_session.user


CurrentUser = Annotated[User, Depends(current_user)]
