from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime configuration, read from SHARED_CAL_* environment variables (or backend/.env)."""

    model_config = SettingsConfigDict(env_prefix="SHARED_CAL_", env_file=".env", extra="ignore")

    env: Literal["local", "test", "dev", "prd"] = "local"
    database_url: str = "sqlite:///./data/shared_cal.db"

    # Auth
    session_days: int = 90
    cookie_name: str = "shared_cal_session"
    cookie_secure: bool = False
    max_failed_logins: int = 5
    lockout_minutes: int = 15

    # Attachments
    storage_dir: Path = Path("./data/uploads")
    max_upload_mb: int = 10

    # When set, every request must carry `X-Origin-Verify: <secret>`. CloudFront adds this header
    # in AWS so the Lambda function URL can't be called directly, bypassing the CDN.
    origin_verify_secret: str | None = None

    # Password for the demo users created by `shared-cal seed-demo` (local only).
    seed_password: str | None = None

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024


@lru_cache
def get_settings() -> Settings:
    return Settings()
