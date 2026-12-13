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


def test_backup_from_an_operator_session_copies_the_live_database(tmp_path):
    import sqlite3

    volume, operator_home = tmp_path / "data", tmp_path / "root"
    volume.mkdir()
    operator_home.mkdir()
    minted = _cli(["invite", "mint", "--name", "Backupcheck", "--unscreened"],
                  home=volume, data_dir=volume)
    assert minted.returncode == 0, minted.stderr

    target = tmp_path / "backup.db"
    backed_up = _cli(["backup", "--to", str(target)], home=operator_home, data_dir=volume)
    assert backed_up.returncode == 0, backed_up.stderr
    with sqlite3.connect(target) as conn:
        names = [row[0] for row in conn.execute("SELECT name FROM invite_keys")]
    assert names == ["Backupcheck"]


def test_a_relative_data_dir_is_refused_and_creates_nothing(tmp_path):
    home = tmp_path / "home"
    home.mkdir()
    relative = Path("relative-data-dir-under-test")
    refused = _cli(["invite", "list"], home=home, data_dir=relative)
    assert refused.returncode != 0
    assert "NESTED_WORLDS_DATA_DIR must be an absolute path" in refused.stderr
    assert not (ROOT / relative).exists()
    assert not (home / ".nested-worlds").exists()


def test_a_tilde_data_dir_expands_to_the_home(tmp_path):
    home = tmp_path / "home"
    (home / "vol").mkdir(parents=True)
    listed = _cli(["invite", "list"], home=home, data_dir=Path("~/vol"))
    assert listed.returncode == 0, listed.stderr
    assert (home / "vol" / ".nested-worlds" / "worlds.db").is_file()
    assert not (ROOT / "~").exists()


def test_automated_backups_name_the_volume_for_old_and_new_images():
    # The pre-deploy backup runs on the image being replaced, which may read
    # only HOME; a session's own HOME is not the server's. Both commands
    # must name both variables, or the snapshot is an empty database.
    prefix = "env HOME=/data NESTED_WORLDS_DATA_DIR=/data python main.py backup --to /data/backups/"
    deploy = (ROOT / "scripts" / "deploy.sh").read_text(encoding="utf-8")
    workflow = (ROOT / ".github" / "workflows" / "backup.yml").read_text(encoding="utf-8")
    for text in (deploy, workflow):
        assert text.count("main.py backup --to") == 1
        assert prefix in text
