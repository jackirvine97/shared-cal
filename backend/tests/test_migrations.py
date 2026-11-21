import os

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext

from shared_cal.cli import alembic_config
from shared_cal.db import Base, make_engine


def test_migrations_match_models(tmp_path) -> None:
    """Fails if someone changes models.py without generating a migration."""
    url = os.environ.get("TEST_DATABASE_URL") or f"sqlite:///{tmp_path}/migrate.db"
    command.upgrade(alembic_config(url), "head")
    try:
        engine = make_engine(url)
        with engine.connect() as conn:
            diff = compare_metadata(MigrationContext.configure(conn), Base.metadata)
        engine.dispose()
        assert diff == []
    finally:
        command.downgrade(alembic_config(url), "base")
