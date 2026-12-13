"""The world database is found by data directory, not by the session's HOME.

On the staging twin (2026-12-13) the server ran with ``HOME=/data`` while an
operator session opened by ``fly ssh console`` had ``HOME=/root``. A key
minted in that session went into a second, empty database and the server
never saw it. These tests run the real CLI in subprocesses with differing
``HOME`` values, as the server and an operator session have.
"""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _cli(args, *, home: Path, data_dir: Path | None):
    env = {k: v for k, v in os.environ.items() if not k.startswith("NESTED_WORLDS_")}
    env["HOME"] = str(home)
    if data_dir is not None:
        env["NESTED_WORLDS_DATA_DIR"] = str(data_dir)
    return subprocess.run(
        [sys.executable, "main.py", *args], cwd=ROOT, env=env,
        capture_output=True, text=True, timeout=120)


def test_sessions_with_different_homes_share_one_database(tmp_path):
    volume, server_home, operator_home = (tmp_path / n for n in ("data", "srv", "root"))
    for path in (volume, server_home, operator_home):
        path.mkdir()

    minted = _cli(["invite", "mint", "--name", "Operatorcheck", "--unscreened"],
                  home=operator_home, data_dir=volume)
    assert minted.returncode == 0, minted.stderr

    listed = _cli(["invite", "list"], home=server_home, data_dir=volume)
    assert listed.returncode == 0, listed.stderr
    assert "Operatorcheck" in listed.stdout

    assert (volume / ".nested-worlds" / "worlds.db").is_file()
    assert not (operator_home / ".nested-worlds").exists()
    assert not (server_home / ".nested-worlds").exists()


def test_unset_or_blank_data_dir_keeps_the_home_default(tmp_path):
    home = tmp_path / "home"
    home.mkdir()
    for data_dir in (None, Path("   ")):
        listed = _cli(["invite", "list"], home=home, data_dir=data_dir)
        assert listed.returncode == 0, listed.stderr
    assert (home / ".nested-worlds" / "worlds.db").is_file()
