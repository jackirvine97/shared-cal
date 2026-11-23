from functools import lru_cache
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

    # When set, every request must carry `X-Origin-Verify: <secret>`. CloudFront adds this header
    # in AWS so the Lambda function URL can't be called directly, bypassing the CDN.
    origin_verify_secret: str | None = None


@lru_cache
def get_settings() -> Settings:
    return Settings()
