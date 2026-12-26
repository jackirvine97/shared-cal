from datetime import timedelta
from typing import Annotated

from fastapi import Depends, HTTPException, Request, Response, status

from shared_cal.config import Settings
from shared_cal.notify import TelegramChat
from shared_cal.security import hash_token
from shared_cal.store import Store, User, utcnow


def get_db(request: Request) -> Store:
    return request.app.state.store


def get_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_telegram(request: Request) -> TelegramChat:
    return request.app.state.telegram


DB = Annotated[Store, Depends(get_db)]
AppSettings = Annotated[Settings, Depends(get_settings)]
Telegram = Annotated[TelegramChat, Depends(get_telegram)]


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

    auth_session = db.get_session(hash_token(token))
    now = utcnow()
    if auth_session is None or auth_session.expires_at <= now:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session expired")

    user = db.get_user(auth_session.user_id)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session expired")

    # Sliding expiry: anyone who opens the app at least once per `session_days` stays signed in.
    if now - auth_session.last_seen_at > timedelta(hours=1):
        auth_session.last_seen_at = now
        auth_session.expires_at = now + timedelta(days=settings.session_days)
        db.save_session(auth_session)
        set_session_cookie(response, token, settings)

    return user


CurrentUser = Annotated[User, Depends(current_user)]


def require_reader(request: Request, response: Response, db: DB, settings: AppSettings) -> None:
    """Let in anyone who is signed in, and programs that send an API key."""
    api_key = request.headers.get("X-API-Key")
    if not api_key or not db.is_api_key(hash_token(api_key)):
        current_user(request, response, db, settings)
