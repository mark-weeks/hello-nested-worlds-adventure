"""Group registration invites: one link for a named group, with a sign-up
limit and an expiry. Each person still registers their own account.

Exercised at the real boundaries: `persistence` for the limit, expiry and
the concurrent last place; `POST /register` over HTTP; the `invite` commands
through `main.main`; and the analytics config endpoint for what PostHog is
told about the group.
"""
from __future__ import annotations

import json
import queue
import sqlite3
import threading
import urllib.error
import urllib.request

import pytest

import main
import persistence
from server import product_analytics as analytics


@pytest.fixture(autouse=True)
def _tmp_db(tmp_path, monkeypatch):
    monkeypatch.setattr(persistence, "_DB_PATH", tmp_path / "test_worlds.db")
    monkeypatch.delenv("FLY_APP_NAME", raising=False)


@pytest.fixture()
def srv():
    from server import _Handler, _ThreadedServer
    server = _ThreadedServer(("127.0.0.1", 0), _Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server.server_address[1]
    server.shutdown()


def _register(port: int, token: str, name: str) -> tuple[int, dict]:
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}/register",
        data=json.dumps({"invite": token, "name": name,
                         "age_confirmed": True}).encode(),
        headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as resp:
            return resp.status, json.loads(resp.read())
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read())


def _token_row(token: str) -> dict:
    digest = persistence._credential_digest(token)
    return next(r for r in persistence.list_registration_tokens(include_spent=True)
                if r["token"] == digest)


def _expire(token: str) -> None:
    with sqlite3.connect(persistence._DB_PATH) as conn:
        conn.execute(
            "UPDATE registration_tokens SET expires_at = datetime('now', '-1 second') "
            "WHERE token = ?", (persistence._credential_digest(token),))


class TestLimitAndExpiry:
    def test_each_person_gets_their_own_account_until_the_limit(self):
        persistence.create_registration_token(
            "nwr_g", group="Marketing team", max_uses=2, expires_days=30)
        assert persistence.redeem_registration_token("nwr_g", "nw_a", "Aster") == "Marketing team"
        assert persistence.lookup_registration_token("nwr_g") is not None
        persistence.redeem_registration_token("nwr_g", "nw_b", "Briar")
        with pytest.raises(persistence.TokenInvalid):
            persistence.redeem_registration_token("nwr_g", "nw_c", "Cove")
        assert persistence.lookup_registration_token("nwr_g") is None
        assert persistence.lookup_invite_key("nw_a")["name"] == "Aster"
        assert persistence.lookup_invite_key("nw_b")["name"] == "Briar"
        assert persistence.lookup_invite_key("nw_c") is None
        groups = {r["name"]: r["invite_group"] for r in persistence.list_invite_keys()}
        assert groups == {"Aster": "Marketing team", "Briar": "Marketing team"}
        row = _token_row("nwr_g")
        assert (row["uses"], row["max_uses"]) == (2, 2)
        assert row["redeemed_at"] is not None and row["redeemed_name"] is None

    def test_a_taken_name_does_not_use_up_a_place(self):
        persistence.mint_invite_key("nw_ada", "Ada")
        persistence.create_registration_token("nwr_g", group="Friends", max_uses=1,
                                              expires_days=30)
        with pytest.raises(persistence.NameUnavailable):
            persistence.redeem_registration_token("nwr_g", "nw_x", " ADA ")
        assert _token_row("nwr_g")["uses"] == 0
        persistence.redeem_registration_token("nwr_g", "nw_x", "Adjacent")

    def test_an_expired_link_admits_no_one_and_reads_as_expired(self):
        persistence.create_registration_token("nwr_g", group="Friends", max_uses=5,
                                              expires_days=30)
        row = _token_row("nwr_g")
        with sqlite3.connect(persistence._DB_PATH) as conn:
            days = conn.execute(
                "SELECT julianday(?) - julianday(?)",
                (row["expires_at"], row["created_at"])).fetchone()[0]
        assert round(days, 3) == 30 and row["expired"] is False
        _expire("nwr_g")
        assert persistence.lookup_registration_token("nwr_g") is None
        with pytest.raises(persistence.TokenInvalid):
            persistence.redeem_registration_token("nwr_g", "nw_a", "Aster")
        assert _token_row("nwr_g")["expired"] is True

    def test_a_group_link_cannot_be_stored_without_an_expiry(self, capsys):
        with pytest.raises(ValueError, match="expires_days"):
            persistence.create_registration_token("nwr_g", group="Sample", max_uses=2)
        assert persistence.list_registration_tokens(include_spent=True) == []
        assert "No registration invites" in _run(capsys, "invite", "tokens", "--all")

    @pytest.mark.parametrize("by_prefix", [False, True])
    def test_an_expired_link_leaves_the_default_list_and_cannot_be_cancelled(
            self, capsys, by_prefix):
        persistence.create_registration_token("nwr_g", group="Friends", max_uses=5,
                                              expires_days=30)
        persistence.redeem_registration_token("nwr_g", "nw_a", "Aster")
        _expire("nwr_g")
        assert persistence.list_registration_tokens() == []
        handle = persistence._credential_digest("nwr_g")[:12] if by_prefix else "nwr_g"
        assert persistence.cancel_registration_token(handle) is False
        assert "No redeemable" in _run(capsys, "invite", "cancel", handle)
        row = _token_row("nwr_g")
        assert row["revoked_at"] is None and row["expired"] is True
        assert "No registration invites outstanding" in _run(capsys, "invite", "tokens")
        assert "expired, 1 of 5 used" in _run(capsys, "invite", "tokens", "--all")

    def test_cancel_closes_the_link_and_keeps_the_accounts(self):
        persistence.create_registration_token("nwr_g", group="Friends", max_uses=5,
                                              expires_days=30)
        persistence.redeem_registration_token("nwr_g", "nw_a", "Aster")
        assert persistence.cancel_registration_token("nwr_g") is True
        with pytest.raises(persistence.TokenInvalid):
            persistence.redeem_registration_token("nwr_g", "nw_b", "Briar")
        assert persistence.lookup_invite_key("nw_a")["name"] == "Aster"

    def test_rotating_a_players_key_keeps_their_group(self):
        from persistence import participants
        persistence.create_registration_token("nwr_g", group="Friends", max_uses=2,
                                              expires_days=30)
        old = "nw_" + "a" * 32
        new = "nw_" + "b" * 32
        persistence.redeem_registration_token("nwr_g", old, "Aster")
        participants.rotate(old, new)
        assert persistence.invite_group_for_key(new) == "Friends"
        assert persistence.invite_group_for_key(old) is None
        assert persistence.list_invite_keys()[0]["invite_group"] == "Friends"

    def test_a_single_use_invite_still_spends_once_and_names_its_account(self):
        persistence.create_registration_token("nwr_one")
        assert persistence.redeem_registration_token("nwr_one", "nw_a", "Aster") is None
        row = _token_row("nwr_one")
        assert row["redeemed_name"] == "Aster" and row["group"] is None
        assert row["expires_at"] is None
        assert persistence.list_invite_keys()[0]["invite_group"] is None
        with pytest.raises(persistence.TokenInvalid):
            persistence.redeem_registration_token("nwr_one", "nw_b", "Briar")

    def test_an_invite_spent_before_the_migration_stays_spent(self):
        persistence.init_db()
        with sqlite3.connect(persistence._DB_PATH) as conn:
            conn.execute(
                "INSERT INTO registration_tokens (token, redeemed_at, redeemed_name) "
                "VALUES (?, datetime('now'), 'Old')",
                (persistence._credential_digest("nwr_old"),))
        assert persistence.lookup_registration_token("nwr_old") is None
        with pytest.raises(persistence.TokenInvalid):
            persistence.redeem_registration_token("nwr_old", "nw_a", "Aster")

    @pytest.mark.parametrize("bad", [0, -1, True, 1.5])
    def test_a_link_cannot_be_made_without_a_real_limit(self, bad):
        with pytest.raises(ValueError):
            persistence.create_registration_token("nwr_g", group="G", max_uses=bad)

    def test_people_registering_at_once_cannot_share_the_last_place(self):
        persistence.create_registration_token("nwr_g", group="Rush", max_uses=3,
                                              expires_days=30)
        outcomes: list[str] = []
        start = threading.Barrier(8)

        def attempt(i: int) -> None:
            start.wait()
            try:
                persistence.redeem_registration_token("nwr_g", f"nw_rush{i}", f"Rush{i}")
                outcomes.append("in")
            except persistence.TokenInvalid:
                outcomes.append("refused")

        threads = [threading.Thread(target=attempt, args=(i,)) for i in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        assert sorted(outcomes) == ["in"] * 3 + ["refused"] * 5
        assert len(persistence.list_invite_keys()) == 3
        assert _token_row("nwr_g")["uses"] == 3


class TestRegisterOverHttp:
    def test_a_group_link_registers_several_players_then_refuses(self, srv):
        persistence.create_registration_token("nwr_g", group="Marketing team",
                                              max_uses=2, expires_days=30)
        first = _register(srv, "nwr_g", "Priya")
        second = _register(srv, "nwr_g", "Quill")
        assert first[0] == second[0] == 200
        assert first[1]["key"] != second[1]["key"]
        assert persistence.lookup_invite_key(first[1]["key"])["name"] == "Priya"
        assert persistence.lookup_invite_key(second[1]["key"])["name"] == "Quill"
        status, data = _register(srv, "nwr_g", "Rook")
        assert (status, data["error"]) == (403, "this invite is not valid")

    def test_an_expired_link_reads_like_any_invalid_invite(self, srv):
        persistence.create_registration_token("nwr_g", group="Friends", max_uses=5,
                                              expires_days=30)
        _expire("nwr_g")
        assert _register(srv, "nwr_g", "Priya") == (
            403, _register(srv, "nwr_unknown", "Priya")[1])


def _run(capsys, *argv: str) -> str:
    import sys
    old = sys.argv
    sys.argv = ["main.py", *argv]
    try:
        main.main()
    finally:
        sys.argv = old
    return capsys.readouterr().out


class TestCommands:
    def test_create_prints_a_working_group_link_and_tokens_shows_its_use(self, capsys, srv):
        out = _run(capsys, "invite", "create", "--group", "Marketing team", "--max", "10")
        assert "Marketing team" in out and "up to 10" in out and "in 30 days" in out
        link = next(line for line in out.splitlines() if line.startswith("Share the URL: "))
        token = link.split("/register?invite=")[1]
        assert link == f"Share the URL: <BASE>/register?invite={token}"
        assert _register(srv, token, "Priya")[0] == 200
        listing = _run(capsys, "invite", "tokens")
        row = _token_row(token)
        assert f"1 of 10 used, until {row['expires_at'][:10]}" in listing
        assert "Marketing team" in listing
        players = _run(capsys, "invite", "list")
        assert next(line for line in players.splitlines()
                    if line.startswith("Priya")).rstrip().endswith("Marketing team")

    def test_days_sets_the_expiry(self, capsys):
        out = _run(capsys, "invite", "create", "--group", "G", "--max", "2", "--days", "7")
        assert "in 7 days" in out

    def test_on_fly_the_link_carries_the_real_address(self, capsys, monkeypatch):
        monkeypatch.setenv("FLY_APP_NAME", "enfolded-staging")
        out = _run(capsys, "invite", "create")
        assert "Share the URL: https://enfolded-staging.fly.dev/register?invite=nwr_" in out
        assert main.invite_share_url("nw_k", "A B") == (
            "https://enfolded-staging.fly.dev/app?key=nw_k&name=A%20B")

    def test_an_odd_app_name_falls_back_to_the_placeholder(self, monkeypatch):
        monkeypatch.setenv("FLY_APP_NAME", "bad name/../x")
        assert main.public_base() == "<BASE>"

    @pytest.mark.parametrize("argv,needs", [
        (("--group", "G"), "--max"),
        (("--max", "5"), "--group"),
        (("--days", "5"), "--group"),
        (("--group", "G", "--max", "0"), "between 1 and 500"),
        (("--group", "G", "--max", "5", "--days", "0"), "between 1 and 365"),
        (("--group", "  ", "--max", "5"), "must not be empty"),
        (("--group", "x" * 41, "--max", "5"), "40 characters"),
        (("--group", "a\u200bb", "--max", "5"), "visible plain text"),
    ])
    def test_a_group_link_always_states_its_limit(self, capsys, argv, needs):
        with pytest.raises(SystemExit) as refused:
            _run(capsys, "invite", "create", *argv)
        assert needs in str(refused.value)
        assert persistence.list_registration_tokens(include_spent=True) == []

    def test_a_plain_create_is_still_single_use(self, capsys):
        out = _run(capsys, "invite", "create", "--note", "for Priya")
        assert "single-use" in out
        row = persistence.list_registration_tokens()[0]
        assert (row["max_uses"], row["group"], row["expires_at"]) == (1, None, None)
        assert "redeemable" in _run(capsys, "invite", "tokens")


KEY = "phc_" + "A1b2C3d4" * 5


@pytest.fixture()
def analytics_on(monkeypatch):
    from server import participation
    pending: queue.Queue = queue.Queue(maxsize=10)
    monkeypatch.setenv(analytics.KEY_ENV, KEY)
    monkeypatch.setenv(analytics.HOST_ENV, "https://us.i.posthog.com")
    analytics.setup()
    monkeypatch.setattr(analytics, "_ensure_worker", lambda: pending)
    monkeypatch.setattr(participation, "required", lambda: False)
    yield pending
    monkeypatch.delenv(analytics.KEY_ENV)
    monkeypatch.delenv(analytics.HOST_ENV)
    analytics.setup()


def _config(port: int, key: str) -> dict:
    with urllib.request.urlopen(
            f"http://127.0.0.1:{port}/analytics/config?key={key}") as resp:
        return json.loads(resp.read())


class TestGroupInAnalytics:
    def test_the_group_is_set_on_the_players_person_and_nothing_else_is(
            self, srv, analytics_on):
        persistence.create_registration_token("nwr_g", group="Marketing team",
                                              max_uses=2, expires_days=30)
        key = _register(srv, "nwr_g", "Priya")[1]["key"]
        assert analytics_on.empty()  # nothing is sent at registration
        config = _config(srv, key)
        assert set(config) == {"enabled", "key", "host", "distinct_id"}
        sent = analytics_on.get_nowait()
        assert analytics_on.empty()
        assert sent["event"] == "$set"
        assert sent["distinct_id"] == analytics.distinct_id(key)
        assert sent["properties"] == {"$set": {"invite_group": "Marketing team"},
                                      "source": "server"}
        assert "Priya" not in json.dumps(sent) and key not in json.dumps(sent)

    def test_a_player_outside_any_group_sends_nothing(self, srv, analytics_on):
        persistence.mint_invite_key("nw_solo_player_key", "Solo")
        assert _config(srv, "nw_solo_player_key")["enabled"] is True
        assert analytics_on.empty()

    def test_with_analytics_off_the_group_goes_nowhere(self, srv, monkeypatch):
        from server import participation
        pending: queue.Queue = queue.Queue()
        monkeypatch.setattr(analytics, "_ensure_worker", lambda: pending)
        monkeypatch.setattr(participation, "required", lambda: False)
        analytics.setup()
        persistence.create_registration_token("nwr_g", group="Friends", max_uses=2,
                                              expires_days=30)
        key = _register(srv, "nwr_g", "Priya")[1]["key"]
        assert _config(srv, key) == {"enabled": False}
        assert pending.empty()
