"""Build a demo planner database for the README screenshots.

Fictional people and plans only. Usage (from backend/):
    uv run python ../scripts/screenshot/demo_data.py sqlite:////tmp/demo.db <password>
"""

import sys
from datetime import date

from alembic import command
from sqlalchemy import select

from shared_cal.cli import alembic_config, ensure_default_categories
from shared_cal.db import make_engine, make_session_factory
from shared_cal.models import Category, Event, User
from shared_cal.security import hash_password

YEAR = 2027

# (title, start, end, category, who) — who is "alex", "sam" or None for both.
PLANS = [
    ("New Year's Day", (1, 1), (1, 1), "Holiday", None),
    ("Snowdonia weekend", (1, 15), (1, 17), "Travel", None),
    ("Sam's birthday", (1, 28), (1, 28), "Birthday", None),
    ("Lisbon long weekend", (2, 12), (2, 15), "Travel", None),
    ("Theatre", (2, 26), (2, 26), "Social", None),
    ("Team offsite", (3, 8), (3, 10), "Work", "alex"),
    ("Physio", (3, 9), (3, 9), "Health", "sam"),
    ("Visit family", (3, 19), (3, 21), "Family", None),
    ("Easter", (3, 26), (3, 29), "Holiday", None),
    ("Half marathon", (4, 10), (4, 10), "Health", "sam"),
    ("Paint the hallway", (4, 24), (4, 25), "Home", None),
    ("Bank holiday", (5, 3), (5, 3), "Holiday", None),
    ("Festival weekend", (5, 14), (5, 16), "Social", None),
    ("Greece", (5, 28), (6, 4), "Holiday", None),
    ("Friends' wedding", (6, 19), (6, 19), "Social", None),
    ("Dentist", (6, 30), (6, 30), "Health", "alex"),
    ("Camping", (7, 9), (7, 11), "Travel", None),
    ("Alex's birthday", (7, 23), (7, 23), "Birthday", None),
    ("Summer road trip", (8, 2), (8, 13), "Holiday", None),
    ("Edinburgh Fringe", (8, 27), (8, 30), "Social", None),
    ("Conference", (9, 8), (9, 10), "Work", "sam"),
    ("Garden makeover", (9, 25), (9, 26), "Home", None),
    ("Copenhagen", (10, 8), (10, 11), "Travel", None),
    ("Grandma's 80th", (10, 23), (10, 23), "Family", None),
    ("Bonfire night", (11, 5), (11, 5), "Social", None),
    ("Work trip", (11, 17), (11, 19), "Work", "alex"),
    ("Christmas market", (12, 11), (12, 11), "Social", None),
    ("Christmas with family", (12, 23), (12, 31), "Family", None),
]


def main(url: str, password: str) -> None:
    command.upgrade(alembic_config(url), "head")
    with make_session_factory(make_engine(url))() as db:
        ensure_default_categories(db)
        people = {
            "alex": User(
                username="alex", display_name="Alex", color="#3f6fd8",
                password_hash=hash_password(password),
            ),
            "sam": User(
                username="sam", display_name="Sam", color="#d4527f",
                password_hash=hash_password(password),
            ),
        }
        db.add_all(people.values())
        db.flush()
        cats = {c.name: c.id for c in db.scalars(select(Category))}
        for title, (sm, sd), (em, ed), cat, who in PLANS:
            db.add(
                Event(
                    title=title,
                    start_date=date(YEAR, sm, sd),
                    end_date=date(YEAR, em, ed),
                    category_id=cats[cat],
                    person_id=people[who].id if who else None,
                    created_by_id=people["alex"].id,
                    updated_by_id=people["alex"].id,
                )
            )
        db.commit()


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
