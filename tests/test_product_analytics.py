"""Optional product analytics (PostHog): off by default, and bounded when on.

These exercise the real boundaries: the browser's config endpoint and the app
page's security header over HTTP, the chronicle listener through
`persistence.record_mutation`, and the capture request against a local
stand-in for PostHog's ingestion endpoint.
"""
from __future__ import annotations

import hashlib
import json
import queue
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

import persistence
from server import product_analytics as analytics

KEY = "phc_" + "A1b2C3d4" * 5
HOST = "https://us.i.posthog.com"
INVITE = "nw_tester"
PLAYER = hashlib.sha256(INVITE.encode()).hexdigest()[:16]
SEED = 7


@pytest.fixture(autouse=True)
def _analytics_off(monkeypatch):
    monkeypatch.delenv(analytics.KEY_ENV, raising=False)
    monkeypatch.delenv(analytics.HOST_ENV, raising=False)
    analytics.setup()
    persistence.set_mutation_listener(None)
    yield
    persistence.set_mutation_listener(None)
    monkeypatch.delenv(analytics.KEY_ENV, raising=False)
    monkeypatch.delenv(analytics.HOST_ENV, raising=False)
    analytics.setup()
    analytics._queue = None
    analytics._worker = None


@pytest.fixture()
def on(monkeypatch):
    monkeypatch.setenv(analytics.KEY_ENV, KEY)
    monkeypatch.setenv(analytics.HOST_ENV, HOST)
    analytics.setup()
    assert analytics.enabled()


@pytest.fixture()
def queued(monkeypatch):
    """Collect queued events without starting the sender thread."""
    pending: queue.Queue = queue.Queue(maxsize=3)
    monkeypatch.setattr(analytics, "_ensure_worker", lambda: pending)
    return pending


@pytest.fixture()
def srv():
    from server import _Handler, _ThreadedServer
    server = _ThreadedServer(("127.0.0.1", 0), _Handler)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield port
    server.shutdown()


@pytest.fixture()
def invited(monkeypatch):
    """One invited player who has already answered the participation notice."""
    from server import participation
    persistence.mint_invite_key(INVITE, "Tester")
    monkeypatch.setattr(participation, "required", lambda: False)


def _get(port: int, path: str):
    with urllib.request.urlopen(f"http://127.0.0.1:{port}{path}") as resp:
        return resp.headers, resp.read().decode()


def _drain(pending: queue.Queue) -> list[dict]:
    items = []
    while not pending.empty():
        items.append(pending.get_nowait())
    return items


class TestOffByDefault:
    def test_nothing_is_configured_or_sent(self, srv, queued, invited):
        assert not analytics.enabled()
        assert analytics.csp_connect_sources() == ""
        headers, body = _get(srv, f"/analytics/config?key={INVITE}")
        assert json.loads(body) == {"enabled": False}
        assert headers["Cache-Control"] == "no-store"
        analytics.capture(PLAYER, "moved")
        analytics.mutation_recorded("PLAYER_MOVE", PLAYER, "Somewhere", {})
        assert queued.empty()

    def test_the_app_page_policy_names_no_outside_host(self, srv):
        headers, _ = _get(srv, "/app")
        policy = headers["Content-Security-Policy"]
        assert "connect-src 'self' ws: wss:;" in policy
        assert "posthog" not in policy
        assert "worker-src" not in policy

    @pytest.mark.parametrize("key, host", [
        (KEY, ""), ("", HOST), ("not-a-token", HOST), ("phx_" + "a" * 40, HOST),
        (KEY, "http://us.i.posthog.com"), (KEY, "us.i.posthog.com"),
        (KEY, "https://us.i.posthog.com/path"), (KEY, "https://user@us.i.posthog.com"),
        (KEY, "https://localhost"), (KEY, "https://us.i.posthog.com; script-src *"),
        (KEY, "https://us.i.posthog.com:abc"), (KEY, "https://us.i.posthog.com:99999"),
        (KEY, "https://[us.i.posthog.com"),
    ])
    def test_a_bad_setting_leaves_it_off_without_stopping_the_boot(
            self, monkeypatch, key, host):
        monkeypatch.setenv(analytics.KEY_ENV, key)
        monkeypatch.setenv(analytics.HOST_ENV, host)
        analytics.setup()  # must not raise
        assert not analytics.enabled()
        assert analytics.csp_connect_sources() == ""
        assert analytics.client_config(INVITE) == {"enabled": False}


class TestBrowserConfiguration:
    def test_an_invited_player_gets_the_token_host_and_their_hashed_id(
            self, srv, on, invited):
        _, body = _get(srv, f"/analytics/config?key={INVITE}")
        config = json.loads(body)
        assert config == {"enabled": True, "key": KEY, "host": HOST,
                          "distinct_id": PLAYER}
        assert INVITE not in body and "Tester" not in body

    def test_the_gate_still_guards_the_endpoint(self, srv, on, invited):
        with pytest.raises(urllib.error.HTTPError) as refused:
            _get(srv, "/analytics/config?key=nw_wrong")
        assert refused.value.code == 403

    def test_nothing_is_handed_out_before_the_notice_is_answered(self, srv, on):
        persistence.mint_invite_key(INVITE, "Tester")
        with pytest.raises(urllib.error.HTTPError) as refused:
            _get(srv, f"/analytics/config?key={INVITE}")
        assert refused.value.code == 428
        assert KEY not in refused.value.read().decode()

    def test_no_key_means_no_identity_and_no_analytics(self, on):
        assert analytics.client_config("") == {"enabled": False}

    def test_only_the_app_page_may_reach_the_analytics_hosts(self, srv, on):
        headers, _ = _get(srv, "/app")
        policy = headers["Content-Security-Policy"]
        assert ("connect-src 'self' ws: wss: https://us.i.posthog.com "
                "https://us-assets.i.posthog.com;") in policy
        assert "script-src 'self';" in policy  # scripts still come from here only
        assert policy.endswith(" worker-src 'self' blob:;")  # the recorder's worker
        headers, _ = _get(srv, "/register")
        assert "posthog" not in headers["Content-Security-Policy"]

    def test_a_host_outside_posthog_cloud_adds_only_itself(self, monkeypatch):
        monkeypatch.setenv(analytics.KEY_ENV, KEY)
        monkeypatch.setenv(analytics.HOST_ENV, "https://ph.example.org/")
        analytics.setup()
        assert analytics.csp_connect_sources() == " https://ph.example.org"


class TestChronicleEvents:
    def test_a_player_row_sends_its_kind_and_place_and_none_of_its_words(
            self, on, queued):
        persistence.set_mutation_listener(analytics.mutation_recorded)
        persistence.record_mutation(
            SEED, "Glass Meridian", "PLAYER_SPEAK", "Tester",
            {"text": "a private thought", "reply": "the place answers"},
            actor_identity=PLAYER)
        (item,) = _drain(queued)
        assert item["event"] == "spoke to place"
        assert item["distinct_id"] == PLAYER
        assert item["properties"] == {"place": "Glass Meridian", "source": "server"}
        sent = json.dumps(item)
        assert "private thought" not in sent and "answers" not in sent
        assert "Tester" not in sent
        # The chronicle row itself is unchanged by being observed.
        rows = persistence.get_node_history(SEED, "Glass Meridian")
        assert len(rows) == 1

    @pytest.mark.parametrize("kind, identity, data", [
        ("SCALE_ACT", PLAYER, {"agent": "Vex"}),            # an ambient agent's act
        ("PUZZLE_SOLVED", PLAYER, {"agent": True}),
        ("PUZZLE_SOLVED", PLAYER, {"entangled_with": "Twin"}),  # the world's echo
        ("PLAYER_MOVE", "Vex", {}),                         # not a credential hash
        ("PLAYER_MOVE", None, {}),
        ("PLAYER_MOVE", PLAYER.upper(), {}),
        ("CAUSAL_RIPPLE", PLAYER, {}),                      # not a player's event
    ])
    def test_rows_a_player_did_not_author_are_skipped(
            self, on, queued, kind, identity, data):
        analytics.mutation_recorded(kind, identity, "Somewhere", data)
        assert queued.empty()

    def test_speaking_to_a_traveler_counts_for_the_player(self, on, queued):
        analytics.mutation_recorded("AGENT_VOICE", PLAYER, "Somewhere", {"agent": "Vex"})
        (item,) = _drain(queued)
        assert item["event"] == "spoke to traveler"

    def test_a_failing_listener_never_fails_the_chronicle_write(self, on):
        def broken(*_args):
            raise RuntimeError("analytics is down")
        persistence.set_mutation_listener(broken)
        persistence.record_mutation(SEED, "Glass Meridian", "PLAYER_MOVE", "Tester",
                                    {}, actor_identity=PLAYER)
        assert len(persistence.get_node_history(SEED, "Glass Meridian")) == 1

    def test_a_full_queue_drops_events_instead_of_blocking(self, on, queued):
        for _ in range(10):
            analytics.capture(PLAYER, "moved")
        assert queued.qsize() == 3


class _Ingest(BaseHTTPRequestHandler):
    received: list = []
    statuses: list = []
    answers: list = []

    def do_POST(self):  # noqa: N802 - http.server naming
        body = self.rfile.read(int(self.headers["Content-Length"]))
        type(self).received.append((self.path, self.headers, json.loads(body)))
        status = type(self).statuses.pop(0) if type(self).statuses else 200
        answer = json.dumps(
            type(self).answers.pop(0) if type(self).answers else {}).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(answer)))
        self.end_headers()
        self.wfile.write(answer)

    def log_message(self, *_args):
        pass


@pytest.fixture()
def ingest(on, monkeypatch):
    _Ingest.received, _Ingest.statuses, _Ingest.answers = [], [], []
    server = HTTPServer(("127.0.0.1", 0), _Ingest)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(analytics, "_host", f"http://127.0.0.1:{server.server_address[1]}")
    monkeypatch.setattr(analytics.time, "sleep", lambda _seconds: None)
    yield _Ingest
    server.shutdown()


class TestSending:
    def _batch(self) -> list[dict]:
        return [{"event": "moved", "uuid": "00000000-0000-4000-8000-000000000001",
                 "distinct_id": PLAYER, "timestamp": "2026-12-20T00:00:00.000Z",
                 "properties": {"source": "server"}}]

    def test_a_batch_is_posted_in_the_capture_api_shape(self, ingest):
        assert analytics._send(self._batch()) is True
        ((path, headers, body),) = ingest.received
        assert path == "/i/v1/analytics/events"
        assert headers["Authorization"] == f"Bearer {KEY}"
        assert headers["Content-Type"] == "application/json"
        assert headers["PostHog-Attempt"] == "1"
        assert headers["PostHog-Sdk-Info"] and headers["PostHog-Request-Id"]
        assert headers["PostHog-Request-Timestamp"].endswith("Z")
        assert body["batch"] == self._batch() and body["created_at"].endswith("Z")

    def test_a_temporary_failure_is_retried_with_the_same_request_id(self, ingest):
        ingest.statuses[:] = [503, 200]
        assert analytics._send(self._batch()) is True
        first, second = ingest.received
        assert first[1]["PostHog-Request-Id"] == second[1]["PostHog-Request-Id"]
        assert [first[1]["PostHog-Attempt"], second[1]["PostHog-Attempt"]] == ["1", "2"]

    def test_only_events_posthog_asks_for_again_are_resent(self, ingest, caplog):
        batch = [dict(self._batch()[0], uuid=f"00000000-0000-4000-8000-00000000000{n}")
                 for n in (1, 2, 3)]
        ok, dropped, again = (item["uuid"] for item in batch)
        ingest.answers[:] = [
            {"results": {ok: {"result": "ok"}, dropped: {"result": "drop"},
                         again: {"result": "retry"}}},
            {"results": {again: {"result": "ok"}}},
        ]
        with caplog.at_level("WARNING", logger="nested_worlds.analytics"):
            assert analytics._send(batch) is True
        first, second = ingest.received
        assert [event["uuid"] for event in second[2]["batch"]] == [again]
        assert first[1]["PostHog-Request-Id"] == second[1]["PostHog-Request-Id"]
        assert "dropped 1 of 3" in caplog.text

    def test_an_answer_in_another_shape_counts_as_accepted(self, ingest):
        ingest.answers[:] = [["unexpected"]]
        assert analytics._send(self._batch()) is True
        assert len(ingest.received) == 1

    def test_a_refusal_is_not_retried(self, ingest):
        ingest.statuses[:] = [401]
        assert analytics._send(self._batch()) is False
        assert len(ingest.received) == 1

    def test_an_unreachable_host_gives_up_quietly(self, on, monkeypatch):
        monkeypatch.setattr(analytics, "_host", "http://127.0.0.1:9")
        monkeypatch.setattr(analytics.time, "sleep", lambda _seconds: None)
        assert analytics._send(self._batch()) is False

    def test_a_recorded_move_reaches_the_ingestion_endpoint(self, ingest, monkeypatch):
        monkeypatch.setattr(analytics, "_FLUSH_SECONDS", 0.05)
        persistence.set_mutation_listener(analytics.mutation_recorded)
        persistence.record_mutation(SEED, "Glass Meridian", "PLAYER_MOVE", "Tester",
                                    {"from": "Elsewhere"}, actor_identity=PLAYER)
        for _ in range(200):
            if ingest.received:
                break
            threading.Event().wait(0.02)
        ((_, _, body),) = ingest.received
        (event,) = body["batch"]
        assert event["event"] == "moved" and event["distinct_id"] == PLAYER
        assert event["properties"] == {"place": "Glass Meridian", "source": "server"}
