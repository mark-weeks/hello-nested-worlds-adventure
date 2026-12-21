"""Pilot measurement: what the pilot depends on, and the read of it.

The first half drives a scratch copy of the canonical world through the real
HTTP and WebSocket paths with minted per-user keys and pins the multi-player
behaviours the beta checklist gates on:

  * C6: two keyed travelers find each other in the welcome roster, chat,
    and co-solve one puzzle with credit under their registered names;
  * C4: one traveler's solve and Act reach the other live, as broadcast
    frames, and again after a reload, over HTTP;
  * C2a: a solve answers the solver with a visible effect (credit and the
    changed properties).

Publication is proven by the frames another socket receives and by HTTP
responses, never by reading a PLAYER_CHAT row back.

The second half reads the worlds those paths leave with
``scripts/beta_metrics.py`` (checklist B2): an Act-only tester acted, the
move every client sends on connect is not an action (from two tabs on one
key either), a socket that closed before announcing or a join a restart
lost does not turn a later step into presence, a failed puzzle counts once
where it first failed however many wrong guesses follow (and a wanderer's
failed roll does not hide it), an entangled twin that resolves with a solve
is not a second solve, a rotated key is one visitor, a return needs an
action on each of two UTC days (a visit that crosses midnight, or a tab a
deploy reconnects after it, is one day), ``--exclude-identity`` drops the
facilitator under every key, ``--since``/``--until`` read an archive without
changing it and take every ISO date form as a whole day, and
``--timeline`` names nobody.

Sockets that stand for a browser announce their node right after the
welcome, as both shipped clients do on every (re)connect.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import secrets
import socket
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

import pytest

import persistence
from causality import EventKind
from multiverse import store
from multiverse.situation import NODES
from persistence import community, participants
from puzzles.engine import PuzzleEngine
from server import community_policy, heartbeat, observability
from tests.test_server_protocol import _client_frame

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import beta_metrics  # noqa: E402

SEED = 382


# ── A real server, real sockets ──────────────────────────────────────────────


class _Socket:
    """A keyed WebSocket client that keeps every frame it has read."""

    def __init__(self, sock: socket.socket, status: bytes) -> None:
        self.sock = sock
        self.status = status
        self.buf = b""
        self.frames: list[dict] = []

    def send(self, message: dict) -> None:
        self.sock.sendall(_client_frame(json.dumps(message).encode()))

    def _parse(self) -> None:
        while len(self.buf) >= 2:
            opcode, length, head = self.buf[0] & 0x0F, self.buf[1] & 0x7F, 2
            if length == 126:
                if len(self.buf) < 4:
                    return
                length, head = int.from_bytes(self.buf[2:4], "big"), 4
            elif length == 127:
                if len(self.buf) < 10:
                    return
                length, head = int.from_bytes(self.buf[2:10], "big"), 10
            if len(self.buf) < head + length:
                return
            payload = self.buf[head:head + length]
            self.buf = self.buf[head + length:]
            if opcode == 0x1:
                self.frames.append(json.loads(payload))

    def wait_for(self, predicate, timeout: float = 5.0) -> dict:
        deadline = time.monotonic() + timeout
        while True:
            for frame in self.frames:
                if predicate(frame):
                    return frame
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise AssertionError(
                    f"no matching frame among {[f.get('type') for f in self.frames]}")
            self.sock.settimeout(min(remaining, 0.25))
            try:
                chunk = self.sock.recv(65536)
            except (socket.timeout, TimeoutError):
                continue
            if not chunk:
                raise AssertionError("the server closed the socket")
            self.buf += chunk
            self._parse()

    def close(self) -> None:
        self.sock.close()


class _World:
    def __init__(self, port: int) -> None:
        self.port = port
        self.sockets: list[_Socket] = []

    def mint(self, name: str) -> str:
        """A per-user key as `main.py invite mint` makes one."""
        key = "nw_" + secrets.token_hex(16)
        persistence.mint_invite_key(key, name)
        status, notice = self.request("/participation", key)
        assert status == 200
        if notice["required"]:
            assert self.request("/participation", key, {
                "accepted": True, "age_confirmed": True, "revision": notice["revision"],
            })[0] == 200
        return key

    def request(self, path: str, key: str, body: dict | None = None):
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}",
            data=json.dumps(body).encode() if body is not None else None,
            headers={"X-Beta-Key": key, "Content-Type": "application/json"})
        try:
            response = urllib.request.urlopen(req, timeout=10)
        except urllib.error.HTTPError as exc:
            response = exc
        with response:
            return response.status, json.load(response)

    def connect(self, key: str, name: str = "Mallory") -> _Socket:
        """Upgrade with ?key=; the client-sent name is a decoy the server
        must ignore for a keyed socket."""
        sock = socket.create_connection(("127.0.0.1", self.port), timeout=5)
        query = urllib.parse.urlencode({"seed": SEED, "name": name, "key": key})
        sock.sendall((
            f"GET /ws?{query} HTTP/1.1\r\nHost: t\r\n"
            "Upgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n").encode())
        # Byte by byte to the blank line: the welcome frame may share the
        # segment and must stay for the frame reader.
        head = b""
        while not head.endswith(b"\r\n\r\n"):
            chunk = sock.recv(1)
            if not chunk:
                break
            head += chunk
        client = _Socket(sock, head.split(b"\r\n", 1)[0])
        self.sockets.append(client)
        return client

    def arrive(self, key: str) -> tuple[_Socket, dict]:
        """Connect as a browser does: on open, the client sends a move
        for the node it shows (frontend/src/App.jsx once connected), with
        no player input."""
        client = self.connect(key)
        welcome = client.wait_for(lambda f: f["type"] == "welcome")
        self.announce(client, key, _own_node(welcome))
        return client, welcome

    def announce(self, client: _Socket, key: str, node: str) -> None:
        """Send a connect-time move and wait for its row, so its join is
        recorded before the next arrival and arrival order is fixed."""
        before = _recorded(_identity(key), "PLAYER_MOVE")
        client.send({"type": "move", "node": node})
        deadline = time.monotonic() + 5
        while _recorded(_identity(key), "PLAYER_MOVE") == before:
            assert time.monotonic() < deadline, "the move was not recorded"
            time.sleep(0.02)

    def open_puzzle(self, key: str, node: str) -> dict:
        status, opened = self.request(
            "/puzzle?node_name=" + urllib.parse.quote(node), key)
        assert status == 200 and opened["found"], opened
        return opened

    def attempt(self, key: str, node: str, puzzle: str, answer: str) -> dict:
        status, result = self.request("/puzzle/attempt", key, {
            "node_name": node, "puzzle_name": puzzle, "answer": answer,
            "player_name": "Mallory"})
        assert status == 200, result
        return result

    def act(self, key: str, node: str, request_id: str) -> dict:
        status, _ = self.request(
            "/position", key, {"node": node, "seed": SEED, "depth": 9})
        assert status == 200
        status, receipt = self.request("/interventions/commit", key, {
            "node": node, "steps": [{"op": "engrave"}], "version": 3,
            "request_id": request_id})
        assert status == 200 and receipt["accepted"], receipt
        return receipt


def _own_node(welcome: dict) -> str:
    """The node the server placed this socket on, from its welcome roster."""
    return next(p["node"] for p in welcome["players"]
                if p["session_id"] == welcome["session_id"])


def _answer(node_name: str) -> str:
    """The server's current answer, read server-side as the handler reads
    it. Tests only: no client path returns it before a failure."""
    target = store.resolve_node_by_name(SEED, node_name)
    engine = PuzzleEngine(seed=SEED)
    engine.attach_puzzles(target, persistence.count_rearms_by_node(SEED),
                          persist=True, recursive=False)
    return engine.collect_puzzles(target)[0].answer


def _departures() -> int:
    """PLAYER_LEAVE rows written by this run's sockets (a row a test wrote
    with an earlier time is not one)."""
    with sqlite3.connect(f"file:{persistence._DB_PATH}?mode=ro", uri=True) as conn:
        return conn.execute(
            """SELECT COUNT(*) FROM world_mutations
               WHERE mutation_type = 'PLAYER_LEAVE'
                 AND recorded_at >= datetime('now', '-1 hour')""").fetchone()[0]


def _recorded(identity: str, kind: str) -> int:
    with sqlite3.connect(f"file:{persistence._DB_PATH}?mode=ro", uri=True) as conn:
        return conn.execute(
            """SELECT COUNT(*) FROM world_mutations
               WHERE actor_identity = ? AND mutation_type = ?""",
            (identity, kind)).fetchone()[0]


def _settle(world: _World) -> None:
    """Close every socket and wait until each departure is recorded."""
    for client in world.sockets:
        client.close()
    upgraded = sum(1 for client in world.sockets
                   if client.status.split()[1:2] == [b"101"])
    deadline = time.monotonic() + 5
    while _departures() < upgraded:
        assert time.monotonic() < deadline, "a departure was not recorded"
        time.sleep(0.02)


def _identity(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()[:16]


@pytest.fixture
def world(monkeypatch, tmp_path):
    declaration = tmp_path / "community-policy.json"
    declaration.write_text(json.dumps({
        "schema_version": 1, "policy_id": "synthetic-pilot-test",
        "chat": {"enabled": True, "retention_mode": "until_deleted"}, "reports": {"enabled": False},
        "contact": "Synthetic fixture operator", "backup_notice": "Synthetic fixture; no production approval.",
    }))
    community_policy.reset_for_tests()
    monkeypatch.setenv(community_policy.POLICY_ENV, str(declaration))
    monkeypatch.setenv("NESTED_WORLDS_CANONICAL_SEED", str(SEED))
    monkeypatch.setenv("NESTED_WORLDS_DISABLE_AI", "1")
    monkeypatch.setenv("NESTED_WORLDS_DISABLE_IMAGES", "1")
    monkeypatch.setenv("NESTED_WORLDS_HOP_DELAY", "0")
    # One test makes more puzzle and Act requests than a player's minute.
    monkeypatch.setenv("NESTED_WORLDS_RATE_LIMIT_PER_MIN", "1000")
    from server import _Handler, _ThreadedServer
    server = _ThreadedServer(("127.0.0.1", 0), _Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    w = _World(server.server_address[1])
    try:
        yield w
    finally:
        for client in w.sockets:
            client.close()
        server.shutdown()
        server.server_close()
        community_policy.reset_for_tests()


def _metrics(**kwargs) -> dict:
    return beta_metrics.compute_metrics(persistence._DB_PATH, **kwargs)


def test_private_counts_include_until_deleted_and_pending_evidence_then_follow_deletion(monkeypatch):
    from datetime import datetime, timedelta, timezone

    now = datetime.now(timezone.utc)
    monkeypatch.setattr(community, "utc_now", lambda: now - timedelta(days=10))
    sender, reporter = "nw_" + "a" * 32, "nw_" + "b" * 32
    persistence.mint_invite_key(sender, "Counted tester")
    persistence.mint_invite_key(reporter, "Other tester")
    options = dict(user_key=sender, session_id=uuid.uuid4().hex, world_seed=SEED,
                   node_name="Synthetic room", text="Private text is never needed by metrics.",
                   display_name="Counted tester", retention_days=None, retention_mode="until_deleted",
                   policy_snapshot='{"chat":{"enabled":true,"retention_mode":"until_deleted"}}')
    eligible = community.append_chat(**options)
    held = community.append_chat(**options)
    retained = community.append_chat(**options)
    case = community.submit_report(user_key=reporter, request_id=uuid.uuid4().hex,
        fingerprint="a" * 64, world_seed=SEED, target_id=None,
        evidence_ref=held["evidence_ref"], reason="other", detail="Fixture complaint",
        retention_days=3, policy_snapshot='{"fixture":true}')
    monkeypatch.setattr(community, "utc_now", lambda: now)
    assert _metrics(days=30)["chat_lines"] == 3
    community.delete_chat_message(eligible["evidence_ref"])
    assert _metrics(days=30)["chat_lines"] == 2
    assert community.delete_chat_message(held["evidence_ref"])["held"] == 1
    assert _metrics(days=30)["chat_lines"] == 2
    community.close_report(case["report_id"], operator="Fixture")
    community.delete_chat_message(held["evidence_ref"])
    assert _metrics(days=30)["chat_lines"] == 1
    community.delete_chat_message(retained["evidence_ref"])
    assert _metrics(days=30)["chat_lines"] == 0
    with persistence._connection() as conn:
        assert conn.execute("SELECT count(*) FROM private_chat_messages").fetchone()[0] == 0


def _chronicle(identity: str, rows: list[tuple[str, str, str]]) -> None:
    """Write (type, node, UTC time) rows as the server stores them ({} data),
    for a moment the clock cannot reach, such as midnight."""
    persistence.init_db()
    with persistence._connect() as conn:
        conn.executemany(
            """INSERT INTO world_mutations
               (world_seed, node_name, mutation_type, player_name, data,
                actor_identity, recorded_at)
               VALUES (?, ?, ?, 'Thessaly', '{}', ?, ?)""",
            [(SEED, node, kind, identity, at) for kind, node, at in rows])


def _cli(capsys, *argv: str) -> str:
    beta_metrics.main(["--db", str(persistence._DB_PATH), *argv])
    return capsys.readouterr().out


# The universe under the root: a three-attempt navigation puzzle, so one
# wrong guess leaves the pool open for the co-solve.
COSOLVE_NODE = "Ashen Ember Sphere"
# A galaxy beneath it, three attempts, for the failure pool.
FAILING_NODE = "Mossbound Bell Disc"
# A subatomic particle and its entangled twin: a solve at the first
# resolves the second (server/world_mechanics.py).
ENTANGLED_NODE = "Bright Dawn Spark"
ENTANGLED_TWIN = "Cedar Rain Point"
CHAT = "marker-chat-lantern by the reeds"
REPLY = "marker-chat-reply on my way"
GUESS = "marker-guess-nowhere"
JOURNAL = "marker-journal-private wondering"


def _meet_and_cosolve(world: _World) -> dict:
    """Two keyed travelers meet, talk, co-solve, and one of them acts.

    Returns the keys, the frames and responses each step produced, for the
    behaviour assertions and the metrics read alike.
    """
    ada_key, bea_key = world.mint("Quorra"), world.mint("Zephyrine")
    ada, ada_welcome = world.arrive(ada_key)
    bea, bea_welcome = world.arrive(bea_key)
    bea_arrives = ada.wait_for(lambda f: f["type"] == "player_join")

    ada.send({"type": "chat", "text": CHAT})
    heard_by_bea = bea.wait_for(
        lambda f: f["type"] == "chat" and f["text"] == CHAT)
    bea.send({"type": "chat", "text": REPLY})
    heard_by_ada = ada.wait_for(
        lambda f: f["type"] == "chat" and f["text"] == REPLY)

    status, _ = world.request("/journal/note", ada_key, {
        "id": "pilot-note", "node": COSOLVE_NODE, "text": JOURNAL})
    assert status == 200

    opened = world.open_puzzle(ada_key, COSOLVE_NODE)
    first = world.attempt(ada_key, COSOLVE_NODE, opened["name"], GUESS)
    bea.send({"type": "move", "node": COSOLVE_NODE})
    bea_moves = ada.wait_for(
        lambda f: f["type"] == "player_move" and f["node"] == COSOLVE_NODE)
    answer = _answer(COSOLVE_NODE)
    solved = world.attempt(bea_key, COSOLVE_NODE, opened["name"], answer)
    solve_seen = ada.wait_for(
        lambda f: f["type"] == "puzzle_solved" and f["node"] == COSOLVE_NODE)
    ripple_seen = ada.wait_for(
        lambda f: f["type"] == "causal_event" and f["kind"] == "PUZZLE_SOLVED")

    receipt = world.act(bea_key, NODES["instrument"], "pilot-act-bea")
    act_seen = ada.wait_for(
        lambda f: f["type"] == "intervention_changed"
        and f["id"] == receipt["id"])
    return {
        "ada_key": ada_key, "bea_key": bea_key, "answer": answer,
        "ada_welcome": ada_welcome, "bea_welcome": bea_welcome,
        "bea_arrives": bea_arrives, "heard_by_bea": heard_by_bea,
        "heard_by_ada": heard_by_ada, "opened": opened, "first": first,
        "bea_moves": bea_moves, "solved": solved, "solve_seen": solve_seen,
        "ripple_seen": ripple_seen, "receipt": receipt, "act_seen": act_seen,
    }


# ── C6, C4, C2a: what the pilot depends on ───────────────────────────────────


class TestTwoTravelers:
    def test_keyed_travelers_find_each_other_and_chat(self, world):
        s = _meet_and_cosolve(world)
        # Registered names, never the client's decoy, in the roster.
        assert [p["name"] for p in s["ada_welcome"]["players"]] == ["Quorra"]
        assert sorted(p["name"] for p in s["bea_welcome"]["players"]) == [
            "Quorra", "Zephyrine"]
        assert s["bea_arrives"]["name"] == "Zephyrine"
        # Each line reached the other socket, under its sender's name.
        assert s["heard_by_bea"]["name"] == "Quorra"
        assert s["heard_by_ada"]["name"] == "Zephyrine"
        # The same viewer-scoped handle follows arrival and movement, without
        # exposing the other traveler's durable participant identity.
        target = s["bea_arrives"]["participant_id"]
        assert isinstance(target, str) and len(target) == 32
        assert target != participants.identify(s["bea_key"])["id"]
        assert s["bea_moves"] == {"type": "player_move", "name": "Zephyrine",
                                  "node": COSOLVE_NODE, "address": "11",
                                  "session_id": s["bea_moves"]["session_id"],
                                  "participant_id": target}

    def test_a_cosolve_credits_both_registered_names(self, world):
        s = _meet_and_cosolve(world)
        assert s["opened"]["max_attempts"] >= 2 and not s["opened"]["solved"]
        assert s["first"]["result"] == "UNSOLVED"
        assert s["first"]["contributors"] == ["Quorra"]
        assert s["solved"]["result"] == "SOLVED"
        assert s["solved"]["solver"] == "Zephyrine"
        assert s["solved"]["contributors"] == ["Quorra", "Zephyrine"]
        assert "Mallory" not in json.dumps([s["first"], s["solved"]])

    def test_the_solve_answers_the_solver_with_a_visible_effect(self, world):
        solved = _meet_and_cosolve(world)["solved"]
        # Credit, and the material change committed with the solve.
        assert solved["solver"] == "Zephyrine"
        assert solved["changed"]["stabilized"] is True
        assert "correct_answer" not in solved

    def test_one_travelers_solve_and_act_reach_the_other_live(self, world):
        s = _meet_and_cosolve(world)
        assert s["solve_seen"]["solver"] == "Zephyrine"
        assert s["solve_seen"]["contributors"] == ["Quorra", "Zephyrine"]
        assert s["ripple_seen"]["origin"] == COSOLVE_NODE
        seen = s["act_seen"]
        assert seen["node"] == NODES["instrument"] and seen["accepted"]
        assert seen["flavor"].startswith("Zephyrine attempts")

    def test_and_again_after_a_reload(self, world):
        s = _meet_and_cosolve(world)
        _settle(world)  # Quorra's page closes; a fresh one reads over HTTP
        status, page = world.request("/chronicle?limit=200", s["ada_key"])
        assert status == 200
        solve = next(e for e in page["entries"]
                     if e["type"] == "PUZZLE_SOLVED" and e["node"] == COSOLVE_NODE)
        assert solve["player"] == "Zephyrine"
        assert solve["data"]["contributors"] == ["Quorra", "Zephyrine"]
        act = next(e for e in page["entries"]
                   if e["type"] == "INTERVENTION_COMMITTED"
                   and e["node"] == NODES["instrument"])
        assert act["player"] == "Zephyrine"
        reopened = world.open_puzzle(s["ada_key"], COSOLVE_NODE)
        assert reopened["solved"] and reopened["solver"] == "Zephyrine"
        assert reopened["contributors"] == ["Quorra", "Zephyrine"]
        status, history = world.request(
            "/history?node_name=" + urllib.parse.quote(NODES["instrument"]),
            s["ada_key"])
        assert status == 200
        assert any(row["type"] == "INTERVENTION_COMMITTED"
                   and row["player"] == "Zephyrine"
                   for row in history["mutations"])


# ── B2: the read ─────────────────────────────────────────────────────────────


class TestBetaMetrics:
    def test_the_pilot_world_reads_as_two_acting_visitors(self, world):
        _meet_and_cosolve(world)
        _settle(world)
        m = _metrics(days=1)
        assert m["visitors"] == m["visitor_identities"] == 2
        assert m["acting_visitors"] == 2
        assert m["chat_lines"] == 2
        assert m["act_commits"] == 1
        assert (m["puzzle_attempts"], m["puzzle_solves"]) == (2, 1)
        assert (m["puzzle_failures"], m["puzzle_failed_rows"]) == (0, 0)

    def test_an_act_only_tester_is_one_visitor_who_acted(self, world):
        tester_key, lurker_key = world.mint("Oonagh"), world.mint("Thessaly")
        world.arrive(tester_key)
        lurker, _ = world.arrive(lurker_key)
        receipt = world.act(tester_key, NODES["instrument"], "act-only-1")
        lurker.wait_for(lambda f: f["type"] == "intervention_changed"
                        and f["id"] == receipt["id"])
        _settle(world)

        m = _metrics(days=1)
        # Both connected and announced; only the tester did anything, and
        # it was Act.
        assert m["visitors"] == 2
        assert m["events_by_type"]["PLAYER_MOVE"] == 2
        assert m["acting_visitors"] == 1
        assert m["act_commits"] == 1
        assert m["events_by_type"]["INTERVENTION_COMMITTED"] == 1
        assert m["actions_per_visitor"] == 0.5
        assert "act commits:         1" in beta_metrics.render(m)

    def test_a_move_that_goes_nowhere_is_not_an_action(self, world):
        # Opens the page and does nothing: the connect announcement, then
        # the same node again (the explorer reloading its view).
        lurker, welcome = world.arrive(world.mint("Thessaly"))
        lurker.send({"type": "move", "node": _own_node(welcome)})
        # A first visit whose socket opened before its saved position
        # landed: it joins at the root and announces the node it shows.
        early_key = world.mint("Isaura")
        early = world.connect(early_key)
        assert _own_node(early.wait_for(
            lambda f: f["type"] == "welcome")) == store.root_name(SEED)
        world.announce(early, early_key, COSOLVE_NODE)
        # Announces, walks one step, then reselects where it stands.
        walker, _ = world.arrive(world.mint("Quorra"))
        walker.send({"type": "move", "node": COSOLVE_NODE})
        walker.send({"type": "move", "node": COSOLVE_NODE})
        _settle(world)

        m = _metrics(days=1, timeline=True)
        assert m["visitors"] == 3
        assert m["events_by_type"]["PLAYER_MOVE"] == 6
        assert m["acting_visitors"] == 1
        assert m["actions_per_visitor"] == round(1 / 3, 1)
        # Numbered by arrival: only the walker has a first move.
        assert [(row["participant"], row["measured_from"]) for row in m["timeline"]] == [
            ("P1", "join"), ("P2", "join"), ("P3", "join")]
        assert [row["first_move"] is None for row in m["timeline"]] == [
            True, True, False]
        assert m["timeline"][2]["first_move"] >= 0

    def test_two_tabs_on_one_key_announce_without_acting(self, world):
        # One credential, two tabs that show different places. Both sockets
        # join before either announces, so the chronicle interleaves them:
        # JOIN, JOIN, MOVE(root), MOVE(elsewhere). No row names its socket.
        key = world.mint("Thessaly")
        first, second = world.connect(key), world.connect(key)
        for client in (first, second):
            client.wait_for(lambda f: f["type"] == "welcome")
        deadline = time.monotonic() + 5
        while _recorded(_identity(key), "PLAYER_JOIN") < 2:
            assert time.monotonic() < deadline, "a join was not recorded"
            time.sleep(0.02)
        world.announce(first, key, store.root_name(SEED))
        world.announce(second, key, COSOLVE_NODE)

        m = _metrics(days=1, timeline=True)
        assert (m["visitors"], m["events_by_type"]["PLAYER_MOVE"]) == (1, 2)
        assert m["acting_visitors"] == 0
        assert m["timeline"][0]["first_move"] is None

        # A step either tab takes after both announced is the player's.
        world.announce(first, key, FAILING_NODE)
        _settle(world)
        m = _metrics(days=1, timeline=True)
        assert (m["acting_visitors"], m["actions_per_visitor"]) == (1, 1.0)
        assert m["timeline"][0]["first_move"] >= 0

    def test_a_socket_that_closed_before_announcing_owes_nothing_later(self, world):
        key = world.mint("Thessaly")
        identity = _identity(key)

        def closed(client: _Socket, leaves: int) -> None:
            client.close()
            deadline = time.monotonic() + 5
            while _recorded(identity, "PLAYER_LEAVE") < leaves:
                assert time.monotonic() < deadline, "a departure was not recorded"
                time.sleep(0.02)

        # One tab closes before its announcement lands; the server turns
        # another's announcement away. Neither writes a PLAYER_MOVE.
        early = world.connect(key)
        early.wait_for(lambda f: f["type"] == "welcome")
        closed(early, 1)
        refused = world.connect(key)
        refused.wait_for(lambda f: f["type"] == "welcome")
        refused.send({"type": "move", "node": "Nowhere At All-0"})
        assert refused.wait_for(lambda f: f["type"] == "move_denied")[
            "reason"] == "no such place"
        closed(refused, 2)
        assert _recorded(identity, "PLAYER_MOVE") == 0

        # Seconds later, one tab at a time: the announcement, then one
        # real step. Every socket before it has closed, so none owes.
        visit, _ = world.arrive(key)
        world.announce(visit, key, COSOLVE_NODE)
        _settle(world)
        m = _metrics(days=1, timeline=True)
        assert (m["visitors"], m["events_by_type"]["PLAYER_MOVE"]) == (1, 2)
        assert (m["acting_visitors"], m["actions_per_visitor"]) == (1, 1.0)
        assert m["timeline"][0]["first_move"] >= 0

    def test_a_second_tab_that_closes_before_announcing_owes_nothing(self, world):
        # Two tabs on one key join; the second closes before announcing
        # while the first stays open. No row says which socket left.
        key = world.mint("Thessaly")
        first, second = world.connect(key), world.connect(key)
        welcome = first.wait_for(lambda f: f["type"] == "welcome")
        second.wait_for(lambda f: f["type"] == "welcome")
        deadline = time.monotonic() + 5
        while _recorded(_identity(key), "PLAYER_JOIN") < 2:
            assert time.monotonic() < deadline, "a join was not recorded"
            time.sleep(0.02)
        second.close()
        while _recorded(_identity(key), "PLAYER_LEAVE") < 1:
            assert time.monotonic() < deadline, "a departure was not recorded"
            time.sleep(0.02)
        # One socket is open, so one announcement is owed: the first tab's.
        world.announce(first, key, _own_node(welcome))
        world.announce(first, key, COSOLVE_NODE)
        _settle(world)
        m = _metrics(days=1)
        assert (m["acting_visitors"], m["actions_per_visitor"]) == (1, 1.0)

    def test_a_join_lost_to_a_restart_owes_nothing_later(self, world):
        key = world.mint("Thessaly")
        # An hour ago a socket joined and the server restarted before its
        # announcement landed; a restart writes no PLAYER_LEAVE.
        with persistence._connect() as conn:
            conn.execute(
                """INSERT INTO world_mutations
                   (world_seed, node_name, mutation_type, player_name, data,
                    actor_identity, recorded_at)
                   VALUES (?, ?, 'PLAYER_JOIN', 'Thessaly', '{}', ?,
                           datetime('now', '-1 hour'))""",
                (SEED, store.root_name(SEED), _identity(key)))
        visit, _ = world.arrive(key)
        world.announce(visit, key, COSOLVE_NODE)
        _settle(world)
        m = _metrics(days=1, timeline=True)
        assert m["events_by_type"]["PLAYER_MOVE"] == 2
        assert (m["acting_visitors"], m["actions_per_visitor"]) == (1, 1.0)
        assert m["timeline"][0]["first_move"] is not None

    def test_a_socket_lost_to_a_deploy_does_not_keep_later_debts_open(self, world):
        # Yesterday a socket joined and announced, then a deploy ended it
        # with no PLAYER_LEAVE. Today a tab closes before announcing and
        # the player reopens at once: the reopened tab's step is an action.
        key = world.mint("Thessaly")
        identity = _identity(key)
        with persistence._connect() as conn:
            for kind, node in (("PLAYER_JOIN", store.root_name(SEED)),
                               ("PLAYER_MOVE", COSOLVE_NODE)):
                conn.execute(
                    """INSERT INTO world_mutations
                       (world_seed, node_name, mutation_type, player_name, data,
                        actor_identity, recorded_at)
                       VALUES (?, ?, ?, 'Thessaly', '{}', ?,
                               datetime('now', '-1 day'))""",
                    (SEED, node, kind, identity))
        early = world.connect(key)
        early.wait_for(lambda f: f["type"] == "welcome")
        early.close()
        deadline = time.monotonic() + 5
        while _recorded(identity, "PLAYER_LEAVE") < 1:
            assert time.monotonic() < deadline, "a departure was not recorded"
            time.sleep(0.02)
        visit, _ = world.arrive(key)
        world.announce(visit, key, COSOLVE_NODE)
        _settle(world)
        m = _metrics(days=1, timeline=True)
        assert (m["acting_visitors"], m["actions_per_visitor"]) == (1, 1.0)
        assert m["timeline"][0]["first_move"] is not None

    def test_a_failed_pool_counts_once_however_many_wrong_guesses_follow(self, world):
        ada_key, bea_key = world.mint("Quorra"), world.mint("Zephyrine")
        opened = world.open_puzzle(ada_key, FAILING_NODE)
        results = [world.attempt(ada_key, FAILING_NODE, opened["name"], f"wrong-{i}")
                   for i in range(opened["max_attempts"])]
        assert [r["result"] for r in results] == (
            ["UNSOLVED"] * (opened["max_attempts"] - 1) + ["FAILED"])
        # Every wrong guess after the pool failed writes another failure.
        late = [world.attempt(bea_key, FAILING_NODE, opened["name"], "late-one"),
                world.attempt(ada_key, FAILING_NODE, opened["name"], "late-two")]
        assert [r["result"] for r in late] == ["FAILED", "FAILED"]

        m = _metrics(days=1)
        assert m["puzzle_failed_rows"] == 3
        assert m["puzzle_failures"] == 1
        assert m["puzzle_attempts"] == opened["max_attempts"] + 2
        assert "failed 1)" in beta_metrics.render(m)

        # A renewal is a new question at the same node: failing it is a
        # second failed puzzle.
        persistence.record_mutation(SEED, FAILING_NODE, "PUZZLE_REARM", None,
                                    {"trigger": "DANGER_ALERT", "agent": None})
        renewed = world.open_puzzle(ada_key, FAILING_NODE)
        assert renewed["epoch"] == 1 and renewed["name"] != opened["name"]
        for i in range(renewed["max_attempts"]):
            last = world.attempt(bea_key, FAILING_NODE, renewed["name"], f"again-{i}")
        assert last["result"] == "FAILED"
        m = _metrics(days=1)
        assert (m["puzzle_failures"], m["puzzle_failed_rows"]) == (2, 4)

    def test_a_failed_pool_counts_where_and_by_whom_it_first_failed(self, world):
        facilitator, tester = world.mint("Oonagh"), world.mint("Quorra")
        opened = world.open_puzzle(facilitator, FAILING_NODE)
        for i in range(opened["max_attempts"]):
            last = world.attempt(facilitator, FAILING_NODE, opened["name"], f"demo-{i}")
        assert last["result"] == "FAILED"
        assert world.attempt(tester, FAILING_NODE, opened["name"],
                             "late-one")["result"] == "FAILED"

        # The facilitator exhausted the pool; the tester only guessed late.
        assert _metrics(days=1)["puzzle_failures"] == 1
        m = _metrics(days=1, exclude=["Oonagh"])
        assert (m["puzzle_failures"], m["puzzle_failed_rows"]) == (0, 1)

        # Three days on, the pool still answers FAILED to a late guess.
        with persistence._connect() as conn:
            conn.execute(
                """UPDATE world_mutations
                   SET recorded_at = datetime('now', '-3 days')
                   WHERE node_name = ?
                     AND mutation_type IN ('PUZZLE_ATTEMPT', 'PUZZLE_FAILED')""",
                (FAILING_NODE,))
        assert world.attempt(tester, FAILING_NODE, opened["name"],
                             "late-two")["result"] == "FAILED"
        today = _metrics(days=1)
        assert (today["puzzle_failures"], today["puzzle_failed_rows"]) == (0, 1)
        week = _metrics(days=7)
        assert (week["puzzle_failures"], week["puzzle_failed_rows"]) == (1, 3)
        week = _metrics(days=7, exclude=["Oonagh"])
        assert (week["puzzle_failures"], week["puzzle_failed_rows"]) == (0, 2)

    def test_a_wanderers_failed_roll_does_not_hide_the_pool_failing(self, world):
        facilitator, tester = world.mint("Oonagh"), world.mint("Quorra")
        opened = world.open_puzzle(tester, FAILING_NODE)
        # A wanderer's roll fails here first, through the heartbeat's own
        # ambient write. It is not an attempt from the human pool.
        heartbeat._ambient_event(
            SEED, store.resolve_node_by_name(SEED, FAILING_NODE),
            EventKind.PUZZLE_FAILED,
            {"agent": beta_metrics._cast_names()[0], "puzzle": opened["name"],
             "difficulty": 1})
        for i in range(opened["max_attempts"]):
            last = world.attempt(facilitator, FAILING_NODE, opened["name"], f"demo-{i}")
        assert last["result"] == "FAILED"
        assert world.attempt(tester, FAILING_NODE, opened["name"],
                             "late-one")["result"] == "FAILED"
        with sqlite3.connect(f"file:{persistence._DB_PATH}?mode=ro", uri=True) as conn:
            first = conn.execute(
                """SELECT actor_identity, json_extract(data, '$.agent')
                   FROM world_mutations
                   WHERE node_name = ? AND mutation_type = 'PUZZLE_FAILED'
                   ORDER BY id LIMIT 1""", (FAILING_NODE,)).fetchone()
        assert first == (None, beta_metrics._cast_names()[0])

        # The facilitator's attempt exhausted the pool, behind the roll.
        m = _metrics(days=1)
        assert (m["puzzle_failures"], m["puzzle_failed_rows"]) == (1, 2)
        # Still theirs when they are excluded: the tester only guessed late.
        m = _metrics(days=1, exclude=["Oonagh"])
        assert (m["puzzle_failures"], m["puzzle_failed_rows"]) == (0, 1)

    def test_an_entangled_solve_is_one_solve(self, world):
        key = world.mint("Quorra")
        opened = world.open_puzzle(key, ENTANGLED_NODE)
        solved = world.attempt(key, ENTANGLED_NODE, opened["name"],
                               _answer(ENTANGLED_NODE))
        assert solved["result"] == "SOLVED"
        # The twin resolved in the same commit, under the solver's key.
        twin = [row for row in persistence.get_node_history(SEED, ENTANGLED_TWIN)
                if row["type"] == "PUZZLE_SOLVED"]
        assert [row["data"]["entangled_with"] for row in twin] == [ENTANGLED_NODE]
        assert _recorded(_identity(key), "PUZZLE_SOLVED") == 2

        m = _metrics(days=1, timeline=True)
        assert (m["puzzle_attempts"], m["puzzle_solves"]) == (1, 1)
        assert m["entangled_twins_resolved"] == 1
        # One attempt that solved: two actions, at the one place visited.
        assert (m["acting_visitors"], m["actions_per_visitor"]) == (1, 2.0)
        assert m["events_by_type"] == {"PUZZLE_ATTEMPT": 1, "PUZZLE_SOLVED": 1}
        assert [row["node"] for row in m["top_nodes"]] == [ENTANGLED_NODE]
        assert m["timeline"][0]["first_solve"] is not None
        report = beta_metrics.render(m)
        assert "(solved 1, failed 0)" in report
        assert "1 entangled twin resolved alongside a solve" in report
        # An excluded solver's twin leaves with the solve.
        m = _metrics(days=1, exclude=["Quorra"])
        assert (m["puzzle_solves"], m["entangled_twins_resolved"]) == (0, 0)

    def test_a_rotated_key_is_one_visitor(self, world):
        old = world.mint("Quorra")
        first = world.connect(old)
        first.wait_for(lambda f: f["type"] == "welcome")
        first.send({"type": "chat", "text": "before the rotation"})
        first.wait_for(lambda f: f["type"] == "chat")
        world.act(old, NODES["instrument"], "rotation-real-action")
        _settle(world)

        new = "nw_" + secrets.token_hex(16)
        participants.rotate(old, new)  # what `main.py invite rotate` runs
        assert world.connect(old).status.split()[1] == b"403"
        second = world.connect(new)
        welcome = second.wait_for(lambda f: f["type"] == "welcome")
        assert [p["name"] for p in welcome["players"]] == ["Quorra"]
        second.send({"type": "chat", "text": "after the rotation"})
        second.wait_for(lambda f: f["type"] == "chat")
        _settle(world)

        m = _metrics(days=1)
        assert m["visitor_identities"] == 2  # two credential hashes...
        assert m["visitors"] == 1            # ...one person
        assert m["acting_visitors"] == 1
        assert m["chat_lines"] == 2
        assert "2 credential identities fold" in beta_metrics.render(m)

    def test_a_rotated_key_returning_the_next_day_is_one_returning_visitor(self, world):
        old = world.mint("Quorra")
        # Yesterday's visit and place exchange under the first key. Private
        # chat is not a permanent action/day counter. Historical fixture rows
        # stand in for yesterday because the live clock cannot be moved.
        with persistence._connect() as conn:
            for kind in ("PLAYER_JOIN", "PLAYER_SPEAK"):
                conn.execute(
                    """INSERT INTO world_mutations
                       (world_seed, node_name, mutation_type, player_name, data,
                        actor_identity, recorded_at)
                       VALUES (?, ?, ?, 'Quorra', '{}', ?,
                               datetime('now', '-1 day'))""",
                    (SEED, store.root_name(SEED), kind, _identity(old)))
        new = "nw_" + secrets.token_hex(16)
        participants.rotate(old, new)
        today = world.connect(new)
        today.wait_for(lambda f: f["type"] == "welcome")
        today.send({"type": "chat", "text": "back again"})
        today.wait_for(lambda f: f["type"] == "chat")
        world.act(new, NODES["instrument"], "return-real-action")
        _settle(world)

        m = _metrics(days=7)
        assert m["visitor_identities"] == 2
        assert (m["visitors"], m["returning_visitors"]) == (1, 1)
        assert m["return_rate"] == 1.0

    def test_a_visit_across_midnight_is_one_day(self):
        # One sitting from 23:55 to 00:05 UTC: the join, the connect
        # announcement, one step, and the leave after midnight.
        _chronicle("one-sitting", [
            ("PLAYER_JOIN", COSOLVE_NODE, "2026-01-05 23:55:00"),
            ("PLAYER_MOVE", COSOLVE_NODE, "2026-01-05 23:55:01"),
            ("PLAYER_MOVE", FAILING_NODE, "2026-01-05 23:58:00"),
            ("PLAYER_LEAVE", FAILING_NODE, "2026-01-06 00:05:00")])
        m = _metrics(since="2026-01-05", until="2026-01-06")
        assert (m["visitors"], m["acting_visitors"]) == (1, 1)
        assert (m["returning_visitors"], m["return_rate"]) == (0, 0.0)

        # The stated limit: a step on each side of midnight, in one
        # sitting, is two days.
        _chronicle("steps-either-side", [
            ("PLAYER_JOIN", COSOLVE_NODE, "2026-01-05 23:55:00"),
            ("PLAYER_MOVE", COSOLVE_NODE, "2026-01-05 23:55:01"),
            ("PLAYER_MOVE", FAILING_NODE, "2026-01-05 23:58:00"),
            ("PLAYER_MOVE", COSOLVE_NODE, "2026-01-06 00:02:00"),
            ("PLAYER_LEAVE", COSOLVE_NODE, "2026-01-06 00:05:00")])
        m = _metrics(since="2026-01-05", until="2026-01-06")
        assert (m["visitors"], m["returning_visitors"]) == (2, 1)

    def test_an_open_tab_a_deploy_reconnects_after_midnight_is_not_a_return(self):
        # A step at 23:45, then the tab stays open and idle. A deploy at
        # 00:10 ends its socket with no PLAYER_LEAVE; the client reconnects
        # by itself and announces the node it shows. The tab closes at 07:30.
        _chronicle("idle-tab", [
            ("PLAYER_JOIN", COSOLVE_NODE, "2026-01-05 23:40:00"),
            ("PLAYER_MOVE", COSOLVE_NODE, "2026-01-05 23:40:01"),
            ("PLAYER_MOVE", FAILING_NODE, "2026-01-05 23:45:00"),
            ("PLAYER_JOIN", FAILING_NODE, "2026-01-06 00:10:05"),
            ("PLAYER_MOVE", FAILING_NODE, "2026-01-06 00:10:06"),
            ("PLAYER_LEAVE", FAILING_NODE, "2026-01-06 07:30:00")])
        m = _metrics(since="2026-01-05", until="2026-01-06", timeline=True)
        assert (m["visitors"], m["acting_visitors"]) == (1, 1)
        assert m["events_by_type"]["PLAYER_JOIN"] == 2
        assert m["actions_per_visitor"] == 1.0
        assert m["returning_visitors"] == 0

        # Opening the page that afternoon and taking a step is a return.
        _chronicle("idle-tab", [
            ("PLAYER_JOIN", FAILING_NODE, "2026-01-06 15:00:00"),
            ("PLAYER_MOVE", FAILING_NODE, "2026-01-06 15:00:01"),
            ("PLAYER_MOVE", COSOLVE_NODE, "2026-01-06 15:02:00")])
        m = _metrics(since="2026-01-05", until="2026-01-06")
        assert (m["visitors"], m["returning_visitors"]) == (1, 1)

    def test_exclude_identity_drops_the_facilitator_under_every_key(self, world, capsys):
        facilitator = world.mint("Oonagh")
        second_traveler = world.mint("Thessaly")
        tester = world.mint("Quorra")
        for key in (facilitator, second_traveler, tester):
            client = world.connect(key)
            client.wait_for(lambda f: f["type"] == "welcome")
            client.send({"type": "chat", "text": "hello"})
            client.wait_for(lambda f: f["type"] == "chat")
        world.act(facilitator, NODES["instrument"], "facilitator-demo")
        # A model-written row under the facilitator's key (as a parsed Act
        # or a voice line stores one), and one under the tester's.
        for key, name in ((facilitator, "Oonagh"), (tester, "Quorra")):
            persistence.record_mutation(
                SEED, NODES["instrument"], "AGENT_VOICE", name, {},
                actor_identity=_identity(key),
                model_provider="fixture", resolved_model=f"model-{name}")
        _settle(world)
        rotated = "nw_" + secrets.token_hex(16)
        participants.rotate(facilitator, rotated)
        again = world.connect(rotated)
        again.wait_for(lambda f: f["type"] == "welcome")
        again.send({"type": "chat", "text": "one more"})
        again.wait_for(lambda f: f["type"] == "chat")
        _settle(world)

        everyone = _metrics(days=1)
        assert everyone["visitors"] == 3 and everyone["visitor_identities"] == 4
        assert sorted(row["resolved_model"] for row in everyone["model_provenance"]) == [
            "model-Oonagh", "model-Quorra"]
        m = _metrics(days=1, exclude=["Oonagh", "Thessaly"])
        assert m["excluded_identities"] == 3  # two keys, plus one
        assert m["visitors"] == m["visitor_identities"] == 1
        assert m["chat_lines"] == 1 and m["act_commits"] == 0
        assert m["model_provenance"] == [
            {"provider": "fixture", "resolved_model": "model-Quorra", "rows": 1}]
        # Names compare as registration compares them.
        # The window's start is read from the clock on each call, so it is
        # left out: two reads a second apart would differ there alone.
        assert ({**_metrics(days=1, exclude=["  oonagh ", "THESSALY"]), "window": None}
                == {**m, "window": None})

        out = json.loads(_cli(capsys, "--days", "1", "--json",
                              "--exclude-identity", "Oonagh",
                              "--exclude-identity", "Thessaly"))
        assert out["visitors"] == 1 and out["excluded_identities"] == 3
        # A typo excludes nobody silently.
        with pytest.raises(ValueError, match="no registered player"):
            _metrics(days=1, exclude=["Oonah"])
        with pytest.raises(SystemExit, match="no registered player"):
            _cli(capsys, "--exclude-identity", "Oonah")

    def test_since_and_until_read_an_archive_without_changing_it(self, world, capsys, tmp_path):
        # A watch session long past, as the chronicle stored it, and its
        # voice counter on the same UTC day.
        watched = world.mint("Isaura")
        rows = [("PLAYER_JOIN", "2026-01-05 10:00:00"),
                ("PLAYER_MOVE", "2026-01-05 10:01:30"),
                ("INTERVENTION_COMMITTED", "2026-01-05 10:04:00"),
                ("PLAYER_LEAVE", "2026-01-05 10:20:00")]
        with persistence._connect() as conn:
            conn.executemany(
                """INSERT INTO world_mutations
                   (world_seed, node_name, mutation_type, player_name, data,
                    actor_identity, recorded_at)
                   VALUES (?, ?, ?, 'Isaura', '{}', ?, ?)""",
                [(SEED, store.root_name(SEED), kind, _identity(watched), at)
                 for kind, at in rows])
        for day in ("2026-01-05", "2026-01-06"):
            persistence.increment_cost_calls(
                observability.voice_bucket("speak", "ok"), day)
        # Today's traveler, through the real socket.
        today = world.connect(world.mint("Quorra"))
        today.wait_for(lambda f: f["type"] == "welcome")
        _settle(world)
        archive = tmp_path / "watch-archive.db"
        persistence.backup_to(archive)
        archive.chmod(0o400)
        before = hashlib.sha256(archive.read_bytes()).hexdigest()

        def read(*argv):
            beta_metrics.main(["--db", str(archive), "--json", *argv])
            return json.loads(capsys.readouterr().out)

        assert read("--days", "7")["visitors"] == 1  # only today's
        day = read("--since", "2026-01-05", "--until", "2026-01-05")
        assert day["window"] == {"since": "2026-01-05 00:00:00",
                                 "until": "2026-01-06 00:00:00"}
        assert day["window_days"] is None
        assert (day["visitors"], day["acting_visitors"], day["act_commits"]) == (1, 1, 1)
        # The next day's counter stays out: --until 2026-01-05 ends there.
        assert day["voice_outcomes"] == {"speak": {"ok": 1}}
        assert read("--since", "2026-01-04", "--until",
                    "2026-01-05")["voice_outcomes"] == {"speak": {"ok": 1}}
        next_day = read("--since", "2026-01-06", "--until", "2026-01-06")
        assert next_day["visitors"] == 0
        assert next_day["voice_outcomes"] == {"speak": {"ok": 1}}
        # Date-times bound to the second; --until is exclusive there.
        assert read("--since", "2026-01-05T10:00:00",
                    "--until", "2026-01-05T10:04:00")["act_commits"] == 0
        assert read("--since", "2026-01-05T10:00:00+00:00",
                    "--until", "2026-01-05T10:04:01Z")["act_commits"] == 1
        beta_metrics.main(["--db", str(archive), "--since", "2026-01-05",
                           "--until", "2026-01-05"])
        assert capsys.readouterr().out.startswith(
            "Beta health — 2026-01-05 00:00:00 to 2026-01-06 00:00:00 UTC")
        with pytest.raises(SystemExit, match="not both"):
            beta_metrics.main(["--db", str(archive), "--days", "7",
                               "--since", "2026-01-05"])
        with pytest.raises(SystemExit, match="earlier than"):
            beta_metrics.main(["--db", str(archive), "--since", "2026-01-06",
                               "--until", "2026-01-05"])
        with pytest.raises(SystemExit, match="not an ISO date"):
            beta_metrics.main(["--db", str(archive), "--since", "last tuesday"])
        assert hashlib.sha256(archive.read_bytes()).hexdigest() == before
        assert not Path(str(archive) + "-wal").exists()

    def test_every_iso_date_is_a_whole_day_and_a_fraction_keeps_its_second(self, capsys):
        # An Act commit stamped 10:04:00, as recorded_at stores it: whole
        # seconds, UTC.
        _chronicle("archived", [
            ("PLAYER_JOIN", COSOLVE_NODE, "2026-01-05 10:00:00"),
            ("INTERVENTION_COMMITTED", COSOLVE_NODE, "2026-01-05 10:04:00"),
            ("PLAYER_LEAVE", COSOLVE_NODE, "2026-01-05 10:20:00")])

        def read(*argv):
            return json.loads(_cli(capsys, "--json", *argv))

        # Basic and week-date forms of 5 January are the whole day too.
        whole_day = {"since": "2026-01-05 00:00:00", "until": "2026-01-06 00:00:00"}
        for since, until in (("20260105", "20260105"), ("2026W021", "2026W021"),
                             ("2026-W02-1", "20260105")):
            day = read("--since", since, "--until", until)
            assert (day["window"], day["act_commits"]) == (whole_day, 1), (since, until)
        alone = read("--until", "20260105")
        assert alone["window"]["until"] == "2026-01-06 00:00:00"
        assert alone["act_commits"] == 1
        # A fraction widens to its whole second: --until rounds up and
        # --since down, so the row stamped in that second stays inside.
        upper = read("--since", "2026-01-05T10:00", "--until", "2026-01-05T10:04:00.7")
        assert (upper["window"]["until"], upper["act_commits"]) == ("2026-01-05 10:04:01", 1)
        lower = read("--since", "2026-01-05T10:04:00.3", "--until", "2026-01-05T10:05")
        assert (lower["window"]["since"], lower["act_commits"]) == ("2026-01-05 10:04:00", 1)
        # After conversion to UTC; and a whole second stays exclusive.
        offset = read("--since", "2026-01-05T10:00Z",
                      "--until", "2026-01-05T11:04:00.25+01:00")
        assert (offset["window"]["until"], offset["act_commits"]) == ("2026-01-05 10:04:01", 1)
        assert read("--since", "2026-01-05T10:00",
                    "--until", "2026-01-05T10:04:00.000000")["act_commits"] == 0

    def test_the_timeline_names_nobody(self, world, capsys):
        s = _meet_and_cosolve(world)
        _settle(world)
        text = _cli(capsys, "--days", "1", "--timeline")
        as_json = json.loads(_cli(capsys, "--days", "1", "--timeline", "--json"))

        timeline = as_json["timeline"]
        assert [row["participant"] for row in timeline] == ["P1", "P2"]
        quorra, zephyrine = timeline  # numbered by arrival
        assert quorra["measured_from"] == "join"
        assert quorra["first_puzzle_attempt"] >= 0
        assert (quorra["first_move"], quorra["first_act"], quorra["first_solve"]) == (
            None, None, None)
        assert all(zephyrine[field] >= 0 for field in (
            "first_move", "first_act", "first_puzzle_attempt", "first_solve"))
        assert set(quorra) == {"participant", "measured_from", "first_move",
                               "first_act", "first_puzzle_attempt", "first_solve"}

        section = text.split("first steps", 1)[1]
        assert "\n  P1 " in section and "\n  P2 " in section
        with sqlite3.connect(persistence._DB_PATH) as conn:
            participant_ids = [r[0] for r in conn.execute(
                "SELECT participant_id FROM participant_credentials")]
        assert participant_ids  # the journal and Act resolved participants
        forbidden = ["Quorra", "Zephyrine", "Mallory", CHAT, REPLY, GUESS,
                     JOURNAL, *participant_ids]
        for key in (s["ada_key"], s["bea_key"]):
            forbidden += [key, hashlib.sha256(key.encode()).hexdigest(),
                          _identity(key)]
        for output in (text, json.dumps(as_json)):
            for secret in forbidden:
                assert secret not in output
        # The answer is checked where only the timeline speaks: an answer
        # word may also be part of a place name the report lists.
        assert s["answer"] not in section
        assert s["answer"] not in json.dumps(timeline)


def _fixture_event(kind, *, actor="tester", seed=SEED, node=FAILING_NODE,
                   data=None, ago="0 days"):
    """Append a scratch-history event, including historical ambient traces."""
    persistence.record_mutation(seed, node, kind, None, data or {},
                                actor_identity=actor)
    with persistence._connect() as conn:
        event_id = conn.execute("SELECT MAX(id) FROM world_mutations").fetchone()[0]
        conn.execute(
            "UPDATE world_mutations SET recorded_at = datetime('now', ?) WHERE id = ?",
            (f"-{ago}", event_id))


class TestAmbientMetricsSafeguards:
    def test_all_server_identities_and_agent_actions_stay_out_of_human_counts(self):
        from agents.identities import SERVER_IDENTITIES
        for actor in SERVER_IDENTITIES:
            for kind in ("INTERVENTION_COMMITTED", "SCALE_ACT", "PUZZLE_SOLVED",
                         "PUZZLE_FAILED", "PLAYER_JOIN"):
                _fixture_event(kind, actor=actor)
        # Older custom walkers can have identities outside today's roster.
        # Their payload still tells us that these are ambient actions.
        for kind in ("INTERVENTION_COMMITTED", "SCALE_ACT", "PUZZLE_ATTEMPT",
                     "PUZZLE_SOLVED", "PUZZLE_FAILED"):
            _fixture_event(kind, actor="historical-agent",
                           data={"agent": "historical-agent"})
        _fixture_event("INTERVENTION_COMMITTED", actor=None)
        _fixture_event("INTERVENTION_ARRIVED")  # delivery is not another action
        _fixture_event("INTERVENTION_COMMITTED")
        _fixture_event("SCALE_ACT")
        # A player asking an inhabitant is still a human conversation.
        _fixture_event("AGENT_VOICE", data={"agent": "Tessera", "reply": "Welcome."})

        metrics = _metrics(days=1, timeline=True)
        assert metrics["visitors"] == metrics["acting_visitors"] == 1
        assert metrics["events_per_visitor"] == metrics["actions_per_visitor"] == 3
        assert metrics["act_commits"] == metrics["scale_acts"] == 1
        assert metrics["conversations"] == 1
        assert metrics["puzzle_attempts"] == metrics["puzzle_solves"] == 0
        assert metrics["puzzle_failures"] == metrics["puzzle_failed_rows"] == 0
        assert metrics["events_by_type"] == {
            "INTERVENTION_COMMITTED": 1, "SCALE_ACT": 1, "AGENT_VOICE": 1}
        assert len(metrics["timeline"]) == 1
        assert metrics["timeline"][0]["first_solve"] is None

    def test_an_archive_from_before_the_cast_rename_keeps_its_counts(self, tmp_path, monkeypatch):
        """ADR-041 D5 renamed the cast member "Cartographer-9". Its older
        rows carry no agent tag, only that actor name, so the report must
        still read them as the cast's: the same archive gives the counts it
        gave before the rename."""
        from agents.identities import SERVER_IDENTITIES
        puzzle = {"puzzle": "The Sealed Room"}
        for kind in ("PUZZLE_ATTEMPT", "PUZZLE_FAILED", "PUZZLE_SOLVED", "SCALE_ACT"):
            _fixture_event(kind, actor="Cartographer-9", data=puzzle, ago="2 days")
        _fixture_event("PUZZLE_ATTEMPT", data=puzzle)
        _fixture_event("PUZZLE_FAILED", data=puzzle)
        archive = tmp_path / "before-the-rename.db"
        persistence.backup_to(archive)
        archive.chmod(0o400)

        def read():
            return beta_metrics.compute_metrics(archive, days=7, timeline=True)

        after = read()
        # What the base version reported: its cast set held the old name.
        base_cast = tuple("Cartographer-9" if name == "Cartographer" else name
                          for name in SERVER_IDENTITIES)
        with monkeypatch.context() as patch:
            patch.setattr(beta_metrics, "_cast_names", lambda: base_cast)
            before = read()
        assert after == before
        assert after["visitors"] == after["acting_visitors"] == 1
        assert after["events_by_type"] == {"PUZZLE_ATTEMPT": 1, "PUZZLE_FAILED": 1}
        assert after["puzzle_attempts"] == 1 and after["puzzle_solves"] == 0
        assert after["puzzle_failures"] == after["puzzle_failed_rows"] == 1
        assert after["scale_acts"] == 0

    def test_a_player_registered_under_a_retired_cast_name_is_a_visitor(self):
        """The retired name is released, and a registered player's rows carry
        the credential's identity, never the name, so they still count."""
        key = "nw_" + "9" * 32
        persistence.mint_invite_key(key, "Cartographer-9")
        puzzle = {"puzzle": "The Sealed Room"}
        _fixture_event("PUZZLE_FAILED", actor="Cartographer-9", data=puzzle, ago="2 days")
        _fixture_event("PUZZLE_ATTEMPT", actor=_identity(key), data=puzzle)
        _fixture_event("PUZZLE_SOLVED", actor=_identity(key), data=puzzle)
        metrics = _metrics(days=7)
        assert metrics["visitors"] == metrics["acting_visitors"] == 1
        assert metrics["puzzle_attempts"] == metrics["puzzle_solves"] == 1
        assert metrics["puzzle_failures"] == metrics["puzzle_failed_rows"] == 0

    def test_ambient_failure_cannot_claim_the_first_human_failed_pool(self):
        puzzle = {"puzzle": "The Sealed Room"}
        for actor in ("Tessera", "Scout", "Observer", None):
            _fixture_event("PUZZLE_FAILED", actor=actor, ago="2 days",
                           data={**puzzle, "agent": actor or "historical-agent"})
        _fixture_event("PUZZLE_FAILED", actor="historical-agent", ago="2 days",
                       data={**puzzle, "agent": "historical-agent"})
        _fixture_event("PUZZLE_FAILED", data=puzzle)
        _fixture_event("PUZZLE_FAILED", actor="second-tester", data=puzzle)
        _fixture_event("PUZZLE_SOLVED", actor="second-tester", data=puzzle)

        metrics = _metrics(days=1)
        assert metrics["puzzle_failures"] == 1
        assert metrics["puzzle_failed_rows"] == 2
        assert metrics["puzzle_solves"] == 1
        assert _metrics(days=7)["puzzle_failures"] == 1
        # Even though the first ambient failures cannot claim the pool,
        # excluding the first human must not pass it to a late tester.
        excluded = _metrics(days=1, exclude=["tester"])
        assert excluded["puzzle_failures"] == 0
        assert excluded["puzzle_failed_rows"] == excluded["puzzle_solves"] == 1

    def test_unattributed_legacy_failure_cannot_transfer_its_pool_to_a_late_retry(self):
        puzzle = {"puzzle": "The Sealed Room"}
        _fixture_event("PUZZLE_FAILED", actor=None, data=puzzle, ago="3 days")
        _fixture_event("PUZZLE_FAILED", actor="facilitator", data=puzzle)
        _fixture_event("PUZZLE_FAILED", data=puzzle)

        for days in (1, 7):
            for exclude in ([], ["facilitator"], ["tester"]):
                metrics = _metrics(days=days, exclude=exclude)
                assert metrics["puzzle_failures"] == 0
                assert metrics["puzzle_failed_rows"] == 2 - bool(exclude)

        # A renewal releases that old pool's anchor for a new human failure.
        _fixture_event("PUZZLE_REARM", actor=None)
        _fixture_event("PUZZLE_FAILED", data=puzzle)
        assert _metrics(days=1)["puzzle_failures"] == 1
        assert _metrics(days=7)["puzzle_failures"] == 1

    @pytest.mark.parametrize("agent", [
        None, False, 0, 0.0, "", [], {},
        True, 1, -1, 0.5, "0", "false", "[]", "{}", "Tessera", [0], {"id": 0},
    ])
    def test_agent_tag_truthiness_agrees_for_activity_and_failure_attribution(self, agent):
        payload = {"agent": agent}
        for kind in ("INTERVENTION_COMMITTED", "SCALE_ACT", "PUZZLE_ATTEMPT",
                     "PUZZLE_SOLVED", "PUZZLE_FAILED"):
            _fixture_event(kind, data=payload)

        metrics = _metrics(days=1)
        count = int(not bool(agent))
        for field in ("act_commits", "scale_acts", "puzzle_attempts", "puzzle_solves",
                      "puzzle_failures", "puzzle_failed_rows", "visitors"):
            assert metrics[field] == count

    def test_first_human_failure_keeps_its_window_until_the_pool_renews(self):
        puzzle = {"puzzle": "The Sealed Room"}
        _fixture_event("PUZZLE_FAILED", actor="Tessera", data=puzzle, ago="3 days")
        _fixture_event("PUZZLE_FAILED", data=puzzle, ago="2 days")
        _fixture_event("PUZZLE_FAILED", actor="second-tester", data=puzzle)
        assert _metrics(days=1)["puzzle_failures"] == 0
        assert _metrics(days=7)["puzzle_failures"] == 1
        _fixture_event("PUZZLE_REARM", actor=None)
        _fixture_event("PUZZLE_FAILED", actor="Observer", data=puzzle)
        _fixture_event("PUZZLE_FAILED", data=puzzle)
        assert _metrics(days=1)["puzzle_failures"] == 1
        assert _metrics(days=7)["puzzle_failures"] == 2

    def test_failed_pools_preserve_node_world_and_epoch_lineage(self):
        puzzle = {"puzzle": "The Sealed Room"}
        _fixture_event("PUZZLE_FAILED", data=puzzle)
        _fixture_event("PUZZLE_REARM", seed=7, actor=None)
        _fixture_event("PUZZLE_REARM", node="Elsewhere", actor=None)
        _fixture_event("PUZZLE_FAILED", data=puzzle)
        # Unrelated rearms did not split the original pool.
        assert _metrics(seed=SEED)["puzzle_failures"] == 1
        _fixture_event("PUZZLE_REARM", actor=None)
        _fixture_event("PUZZLE_FAILED", data=puzzle)
        _fixture_event("PUZZLE_FAILED", node="Elsewhere", data=puzzle)
        _fixture_event("PUZZLE_FAILED", seed=7, data=puzzle)
        assert _metrics(seed=SEED)["puzzle_failures"] == 3
        assert _metrics(seed=7)["puzzle_failures"] == 1
        assert _metrics()["puzzle_failures"] == 4


def test_exclusion_follows_former_names_in_the_selected_archive(tmp_path):
    key, rotated = "nw_" + "a" * 32, "nw_" + "b" * 32
    persistence.mint_invite_key(key, "Élodie")
    owner = participants.identify(key)["id"]
    participants.rename(key, owner, "Mira", expected_name="Élodie")
    participants.rotate(key, rotated)
    assert persistence.revoke_invite_key(rotated)
    archive = tmp_path / "renamed.db"
    persistence.backup_to(archive)
    identities = {_identity(key), _identity(rotated)}
    with beta_metrics._connect_ro(archive) as conn:
        assert beta_metrics.resolve_excluded(conn, [" e\u0301LODIE "]) == identities
        assert beta_metrics.resolve_excluded(conn, ["Mira"]) == identities

    # An older archive has only the then-current name. Never look to the
    # live database for subsequent name claims or install new tables.
    with sqlite3.connect(archive) as conn:
        conn.execute("DROP TABLE participant_former_names")
    with beta_metrics._connect_ro(archive) as conn:
        assert beta_metrics.resolve_excluded(conn, ["Mira"]) == identities
        with pytest.raises(ValueError, match="no registered player"):
            beta_metrics.resolve_excluded(conn, ["Élodie"])
