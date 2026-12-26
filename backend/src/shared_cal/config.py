from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime configuration, read from SHARED_CAL_* environment variables (or backend/.env)."""

    model_config = SettingsConfigDict(env_prefix="SHARED_CAL_", env_file=".env", extra="ignore")

    env: Literal["local", "test", "dev", "prd"] = "local"

    # The DynamoDB table holding everything. Locally that's dev's table, reached with your SSO
    # login; in AWS the Lambda's own role is used and no profile is set.
    table_name: str = "shared-cal-dev"
    aws_region: str = "eu-west-2"
    aws_profile: str | None = None

    # Auth
    session_days: int = 90
    cookie_name: str = "shared_cal_session"
    cookie_secure: bool = False
    max_failed_logins: int = 5
    lockout_minutes: int = 15

    # The built web app (frontend/dist), served alongside the API. Set in AWS, where the deploy
    # bundles it into the Lambda; unset locally, where Vite serves the app.
    web_dir: Path | None = None

    # SSM parameter holding the URL that posts to a Telegram chat. Set in AWS; new events go there.
    telegram_post_url_param: str | None = None


@lru_cache
def get_settings() -> Settings:
    return Settings()
