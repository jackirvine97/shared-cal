from datetime import timedelta

from fastapi import APIRouter, HTTPException, Request, Response, status
from sqlalchemy import delete, select

from shared_cal.db import utcnow
from shared_cal.deps import DB, AppSettings, CurrentUser, set_session_cookie
from shared_cal.models import AuthSession, User
from shared_cal.schemas import LoginRequest, UserOut
from shared_cal.security import hash_token, new_session_token, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/login", response_model=UserOut)
def login(
    body: LoginRequest, request: Request, response: Response, db: DB, settings: AppSettings
) -> User:
    user = db.scalar(select(User).where(User.username == body.username.strip().lower()))
    now = utcnow()

    if user and user.locked_until and user.locked_until > now:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, "Too many attempts — try again in a few minutes"
        )

    if user is None or not verify_password(user.password_hash, body.password):
        if user is None:
            verify_password(None, body.password)  # keep timing the same for unknown usernames
        else:
            user.failed_logins += 1
            if user.failed_logins >= settings.max_failed_logins:
                user.locked_until = now + timedelta(minutes=settings.lockout_minutes)
                user.failed_logins = 0
            db.commit()
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Wrong username or password")

    user.failed_logins = 0
    user.locked_until = None
    token = new_session_token()
    db.add(
        AuthSession(
            id=hash_token(token),
            user_id=user.id,
            expires_at=now + timedelta(days=settings.session_days),
            user_agent=(request.headers.get("user-agent") or "")[:255],
        )
    )
    db.execute(
        delete(AuthSession).where(AuthSession.user_id == user.id, AuthSession.expires_at < now)
    )
    db.commit()
    set_session_cookie(response, token, settings)
    return user


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, db: DB, settings: AppSettings) -> Response:
    if token := request.cookies.get(settings.cookie_name):
        db.execute(delete(AuthSession).where(AuthSession.id == hash_token(token)))
        db.commit()
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    response.delete_cookie(
        settings.cookie_name, path="/", secure=settings.cookie_secure, httponly=True, samesite="lax"
    )
    return response


@router.get("/me", response_model=UserOut)
def me(user: CurrentUser) -> User:
    return user
