import argparse
import io

import pytest

from shared_cal import cli
from shared_cal.config import Settings
from shared_cal.security import verify_password
from shared_cal.store import Store


@pytest.fixture(autouse=True)
def _cli_settings(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cli, "get_settings", lambda: settings)


def _run(func, monkeypatch: pytest.MonkeyPatch, stdin: str = "", **args) -> None:
    monkeypatch.setattr("sys.stdin", io.StringIO(stdin))
    func(argparse.Namespace(env=None, **args))


def test_init_adds_default_categories_once(store: Store, monkeypatch) -> None:
    _run(cli.cmd_init, monkeypatch)
    _run(cli.cmd_init, monkeypatch)
    assert [c.name for c in store.list_categories()][:2] == ["Travel", "Holiday"]
    assert len(store.list_categories()) == len(cli.DEFAULT_CATEGORIES)


def test_create_user_and_set_password(store: Store, monkeypatch) -> None:
    _run(
        cli.cmd_create_user,
        monkeypatch,
        "first-password\n",
        username="Jack",
        name=None,
        color="#3f6fd8",
    )
    user = store.get_user_by_username("jack")
    assert user.display_name == "Jack"
    assert verify_password(user.password_hash, "first-password")

    with pytest.raises(SystemExit):
        _run(
            cli.cmd_create_user,
            monkeypatch,
            "x" * 12 + "\n",
            username="jack",
            name=None,
            color="#000000",
        )

    _run(cli.cmd_set_password, monkeypatch, "second-password\n", username="jack")
    assert verify_password(store.get_user_by_username("jack").password_hash, "second-password")
