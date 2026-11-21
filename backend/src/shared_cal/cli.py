"""Admin commands: `uv run shared-cal --help`.

There is deliberately no sign-up page — the only way to create a login is this CLI.
"""

import argparse
import getpass
import sys
from datetime import date, timedelta

from alembic import command
from alembic.config import Config
from sqlalchemy import select
from sqlalchemy.orm import Session

from shared_cal.config import get_settings
from shared_cal.db import make_engine, make_session_factory
from shared_cal.models import Category, Event, User
from shared_cal.security import hash_password

DEFAULT_CATEGORIES = [
    ("Travel", "#8fa8e8"),
    ("Holiday", "#7cc4b0"),
    ("Birthday", "#eba1c8"),
    ("Social", "#f4ae6f"),
    ("Family", "#9cc58b"),
    ("Work", "#b6a6db"),
    ("Home", "#e6cc6e"),
    ("Health", "#ef8f86"),
]

DEMO_USERS = [("jack", "Jack", "#3f6fd8"), ("liv", "Liv", "#d4527f")]
LOGIN_HINT = "Sign in as jack or liv; the password is SHARED_CAL_SEED_PASSWORD in backend/.env"


def alembic_config(database_url: str) -> Config:
    cfg = Config()
    cfg.set_main_option("script_location", "shared_cal:migrations")
    cfg.attributes["database_url"] = database_url
    cfg.attributes["configure_logger"] = False
    return cfg


def _session() -> Session:
    return make_session_factory(make_engine(get_settings().database_url))()


def ensure_default_categories(db: Session) -> int:
    if db.scalar(select(Category.id).limit(1)) is not None:
        return 0
    for i, (name, color) in enumerate(DEFAULT_CATEGORIES):
        db.add(Category(name=name, color=color, sort_order=i))
    db.commit()
    return len(DEFAULT_CATEGORIES)


def _prompt_password() -> str:
    if not sys.stdin.isatty():
        return sys.stdin.readline().rstrip("\n")
    first = getpass.getpass("Password: ")
    if first != getpass.getpass("Repeat password: "):
        sys.exit("Passwords didn't match")
    return first


def cmd_migrate(_: argparse.Namespace) -> None:
    command.upgrade(alembic_config(get_settings().database_url), "head")
    with _session() as db:
        added = ensure_default_categories(db)
    print(f"Database is up to date{f' (added {added} default categories)' if added else ''}.")


def cmd_create_user(args: argparse.Namespace) -> None:
    password = _prompt_password()
    if len(password) < 10:
        sys.exit("Use at least 10 characters")
    with _session() as db:
        username = args.username.strip().lower()
        if db.scalar(select(User).where(User.username == username)):
            sys.exit(f"User {username!r} already exists (use set-password)")
        db.add(
            User(
                username=username,
                display_name=args.name or username.title(),
                color=args.color,
                password_hash=hash_password(password),
            )
        )
        db.commit()
    print(f"Created {username}.")


def cmd_set_password(args: argparse.Namespace) -> None:
    password = _prompt_password()
    if len(password) < 10:
        sys.exit("Use at least 10 characters")
    with _session() as db:
        user = db.scalar(select(User).where(User.username == args.username.strip().lower()))
        if user is None:
            sys.exit("No such user")
        user.password_hash = hash_password(password)
        user.failed_logins = 0
        user.locked_until = None
        db.commit()
    print(f"Password updated for {user.username}.")


def cmd_seed_demo(_: argparse.Namespace) -> None:
    settings = get_settings()
    if settings.env != "local":
        sys.exit("seed-demo only runs with SHARED_CAL_ENV=local")
    if not settings.seed_password or len(settings.seed_password) < 10:
        sys.exit(
            "Set SHARED_CAL_SEED_PASSWORD in backend/.env to 10+ characters "
            "(./dev.sh generates a random one)"
        )

    cmd_migrate(argparse.Namespace())
    with _session() as db:
        users = {}
        for username, name, color in DEMO_USERS:
            user = db.scalar(select(User).where(User.username == username))
            if user is None:
                user = User(username=username, display_name=name, color=color, password_hash="")
                db.add(user)
            user.password_hash = hash_password(settings.seed_password)
            users[username] = user
        db.commit()

        if db.scalar(select(Event.id).limit(1)) is not None:
            print("Demo users ready (events already exist, left untouched).")
            print(LOGIN_HINT)
            return

        cats = {c.name: c.id for c in db.scalars(select(Category))}
        year = date.today().year
        d = lambda m, day: date(year, m, day)  # noqa: E731
        samples = [
            ("Ski trip — Chamonix", d(1, 24), d(1, 31), "Travel", None),
            ("Mum's birthday", d(2, 14), d(2, 14), "Birthday", None),
            ("Easter at home", d(4, 3), d(4, 6), "Family", None),
            ("Quarterly offsite", d(3, 10), d(3, 12), "Work", users["jack"].id),
            ("Hen do", d(5, 15), d(5, 17), "Social", users["liv"].id),
            ("Summer holiday — Puglia", d(7, 18), d(8, 2), "Holiday", None),
            ("Dentist", d(6, 9), d(6, 9), "Health", users["liv"].id),
            ("Wedding — Tom & Ellie", d(9, 5), d(9, 5), "Social", None),
            ("Paint the spare room", d(10, 10), d(10, 11), "Home", None),
            ("Christmas in Copenhagen", d(12, 21), d(12, 28), "Travel", None),
        ]
        for title, start, end, cat, person in samples:
            db.add(
                Event(
                    title=title,
                    start_date=start,
                    end_date=end,
                    category_id=cats.get(cat),
                    person_id=person,
                    created_by_id=users["jack"].id,
                    updated_by_id=users["jack"].id,
                )
            )
        today = date.today()
        db.add(
            Event(
                title="Plan next year together",
                start_date=today + timedelta(days=2),
                end_date=today + timedelta(days=2),
                category_id=cats.get("Home"),
                created_by_id=users["liv"].id,
                updated_by_id=users["liv"].id,
            )
        )
        db.commit()
    print("Demo users and sample events created.")
    print(LOGIN_HINT)


def main() -> None:
    parser = argparse.ArgumentParser(prog="shared-cal")
    sub = parser.add_subparsers(required=True)

    p = sub.add_parser("migrate", help="Apply DB migrations and default categories")
    p.set_defaults(func=cmd_migrate)

    p = sub.add_parser("create-user", help="Create a login (password read from prompt/stdin)")
    p.add_argument("username")
    p.add_argument("--name", help="Display name, e.g. Jack")
    p.add_argument("--color", default="#3f6fd8", help="Hex colour for this person")
    p.set_defaults(func=cmd_create_user)

    p = sub.add_parser("set-password", help="Reset a user's password")
    p.add_argument("username")
    p.set_defaults(func=cmd_set_password)

    p = sub.add_parser("seed-demo", help="Local only: demo users + sample events")
    p.set_defaults(func=cmd_seed_demo)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
