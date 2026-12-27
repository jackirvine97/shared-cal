import argparse
import getpass
import os
import sys

from shared_cal.config import get_settings
from shared_cal.security import hash_password, hash_token, new_session_token
from shared_cal.store import Store, UsernameTaken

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


def _store(args: argparse.Namespace) -> Store:
    settings = get_settings()
    table, profile = settings.table_name, settings.aws_profile
    if args.env:
        table = f"shared-cal-{args.env}"
        profile = None if os.environ.get("AWS_ACCESS_KEY_ID") else f"shared-cal-{args.env}-admin"
    return Store.connect(table, settings.aws_region, profile)


def ensure_default_categories(store: Store) -> int:
    if store.list_categories():
        return 0
    for i, (name, color) in enumerate(DEFAULT_CATEGORIES):
        store.create_category(name, color, i)
    return len(DEFAULT_CATEGORIES)


def _prompt_password() -> str:
    if not sys.stdin.isatty():
        return sys.stdin.readline().rstrip("\n")
    first = getpass.getpass("Password: ")
    if first != getpass.getpass("Repeat password: "):
        sys.exit("Passwords didn't match")
    if len(first) < 10:
        sys.exit("Use at least 10 characters")
    return first


def cmd_init(args: argparse.Namespace) -> None:
    store = _store(args)
    added = ensure_default_categories(store)
    print(f"{store.table.name} is ready{f' (added {added} default categories)' if added else ''}.")


def cmd_create_user(args: argparse.Namespace) -> None:
    store = _store(args)
    username = args.username.strip().lower()
    if store.get_user_by_username(username):
        sys.exit(f"User {username!r} already exists (use set-password)")
    password = _prompt_password()
    try:
        store.create_user(
            username=username,
            display_name=args.name or username.title(),
            color=args.color,
            password_hash=hash_password(password),
        )
    except UsernameTaken:
        sys.exit(f"User {username!r} already exists (use set-password)")
    print(f"Created {username} in {store.table.name}.")


def cmd_set_password(args: argparse.Namespace) -> None:
    store = _store(args)
    user = store.get_user_by_username(args.username.strip().lower())
    if user is None:
        sys.exit("No such user")
    user.password_hash = hash_password(_prompt_password())
    user.failed_logins = 0
    user.locked_until = None
    store.save_user(user)
    print(f"Password updated for {user.username} in {store.table.name}.")


def cmd_create_api_key(args: argparse.Namespace) -> None:
    api_key = new_session_token()
    _store(args).save_api_key(args.name, hash_token(api_key))
    print(api_key)


def main() -> None:
    parser = argparse.ArgumentParser(prog="shared-cal")
    parser.add_argument(
        "--env", choices=["dev", "prd"], help="Target this env's table (default: backend/.env)"
    )
    sub = parser.add_subparsers(required=True)

    p = sub.add_parser("init", help="Add the default categories if there are none (safe to rerun)")
    p.set_defaults(func=cmd_init)

    p = sub.add_parser("create-user", help="Create a login (password read from prompt/stdin)")
    p.add_argument("username")
    p.add_argument("--name", help="Display name, e.g. Jack")
    p.add_argument("--color", default="#3f6fd8", help="Hex colour for this person")
    p.set_defaults(func=cmd_create_user)

    p = sub.add_parser("set-password", help="Reset a user's password")
    p.add_argument("username")
    p.set_defaults(func=cmd_set_password)

    p = sub.add_parser(
        "create-api-key", help="Print a key that can read and add events, replacing any old one"
    )
    p.add_argument("name", help="The program that will use it, e.g. hub")
    p.set_defaults(func=cmd_create_api_key)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
