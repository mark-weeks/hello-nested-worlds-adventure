"""The live-route probe against a local controlled server.

The Chat Completions peer is a TLS loopback. Nothing in this module contacts
a provider or a Fly app. Ledger assertions read the temporary database
themselves, so a probe that returns without checking the rows cannot pass.
"""
from __future__ import annotations

from http.server import BaseHTTPRequestHandler
import json
from pathlib import Path
import socket
import sqlite3
import ssl
import subprocess
import sys
import threading
import time
import urllib.request
from urllib.parse import urlparse

import pytest

import persistence
from consciousness import honesty, model_dispatch, model_policy, runtime
from multiverse.interventions_v2 import parse_score
from consciousness import openai_compat_provider as compat
from server import _Handler, _ThreadedServer, guard, moderation
from tests.test_openai_compat_provider import _Loopback, _chat_body, _stop_loopback

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import live_route_probe as probe  # noqa: E402

_KEY = "nw_" + "c" * 32
_PROVIDER_KEY = "sk-live-route-probe-fixture"
_OPTIONS = {
    "max_tokens_param": "max_completion_tokens",
    "structured_outputs": True,
    "send_store_false": True,
    "reasoning_effort": "none",
}
_PRICES = {
    "input_per_million_usd": "0.2",
    "output_per_million_usd": "0.3",
    "cache_read_per_million_usd": "0.1",
    "cache_write_per_million_usd": "0.4",
}
_USAGE = {
    "prompt_tokens": 10,
    "completion_tokens": 2,
    "total_tokens": 12,
    "prompt_tokens_details": {"cached_tokens": 1, "cache_write_tokens": 0},
}
_INTENT = json.dumps({
    "status": "ready",
    "ambiguity": "none",
    "steps": [{"op": "shear", "amount": 1}],
})
_RESOLVED = {f"fixture-{task}": f"fixture-{task}-v1" for task in runtime.TASKS}


class _Chat(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        return

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0") or "0")
        raw = self.rfile.read(length) if length else b""
        try:
            document = json.loads(raw.decode("utf-8"))
            model = document["model"]
        except (UnicodeError, ValueError, KeyError, TypeError):
            self.send_error(400)
            return
        if type(model) is not str or model not in _RESOLVED:
            self.send_error(404)
            return
        self.server.seen.append({
            "model": model,
            "authorized": str(self.headers.get("Authorization", "")).startswith("Bearer "),
        })
        if self.server.mode == "down":
            self.send_error(500)
            return
        usage = dict(_USAGE)
        if self.server.mode == "uncertain":
            del usage["total_tokens"]
        elif self.server.mode == "anomaly":
            usage = {
                "prompt_tokens": 10,
                "completion_tokens": 32,
                "total_tokens": 10,
                "prompt_tokens_details": {"cached_tokens": 0, "cache_write_tokens": 0},
            }
        if model == "fixture-moderation" and self.server.mode in {"undecided", "held"}:
            content = "MAYBE"
            if self.server.mode == "undecided":
                usage.pop("total_tokens", None)
        elif model == "fixture-moderation":
            content = "ALLOW"
        elif model == "fixture-intent":
            content = _INTENT
        else:
            content = "The lights answer."
        payload = _chat_body(content=content, model=_RESOLVED[model], usage=usage)
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


class _Recording(_Handler):
    def _send_json(self, data, status=200):
        path = urlparse(self.path).path
        body = data if isinstance(data, dict) else {}
        self.server.calls.append({
            "path": path,
            "status": status,
            "keyed": bool(self.headers.get("X-Beta-Key")),
            "ai": body.get("ai"),
            "held": body.get("held"),
            "accepted": body.get("accepted"),
            "has_ai": "ai" in body,
            "response": body.get("response"),
            "error": body.get("error"),
            "persona": body.get("persona"),
            "id": body.get("id"),
        })
        return super()._send_json(data, status)


def _certificate(directory: Path) -> Path:
    cert = directory / "cert.pem"
    key = directory / "key.pem"
    issued = subprocess.run(
        [
            "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
            "-keyout", str(key), "-out", str(cert), "-days", "1",
            "-subj", "/CN=127.0.0.1",
            "-addext", "subjectAltName=IP:127.0.0.1",
        ],
        check=False, capture_output=True,
    )
    if issued.returncode != 0:
        pytest.fail("openssl could not write a loopback certificate")
    return cert


def _start_tls(cert: Path):
    try:
        server = _Loopback(("127.0.0.1", 0), _Chat)
    except OSError as exc:
        pytest.fail(f"loopback bind unavailable ({type(exc).__name__})")
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, cert.with_name("key.pem"))
    server.socket = context.wrap_socket(server.socket, server_side=True)
    server.mode = "ok"
    server.seen = []
    server._accepting = threading.Event()
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    server._thread = thread
    thread.start()
    if not server._accepting.wait(2):
        _stop_loopback(server)
        pytest.fail("loopback accept thread did not start")
    client = ssl.create_default_context(cafile=str(cert))
    deadline = time.monotonic() + 2
    while True:
        raw = None
        try:
            raw = socket.create_connection(server.server_address, timeout=0.2)
            tls = client.wrap_socket(raw, server_hostname="127.0.0.1")
        except OSError:
            if raw is not None:
                raw.close()
            if time.monotonic() >= deadline:
                _stop_loopback(server)
                pytest.fail("tls loopback port did not accept")
            time.sleep(0.01)
            continue
        tls.close()
        return server


def _policy(path: Path, endpoint: str, limits: tuple[str, str]) -> None:
    routes = {
        task: {
            "enabled": True,
            "adapter": "openai_compatible",
            "endpoint": endpoint,
            "model": f"fixture-{task}",
            "resolved_models": [f"fixture-{task}-v1"],
            "max_input_tokens": 8000,
            "max_output_tokens": 500,
            "input_bound_kind": "provider_context_maximum",
            "input_bound_evidence": "Synthetic bound for an offline test only.",
            "timeout_seconds": "12",
            "options": _OPTIONS,
            "prices": _PRICES,
            "data_use_note": "Synthetic fixture terms. No remote model is contacted.",
            "approval_reference": "Synthetic fixture, not an approval.",
        }
        for task in runtime.TASKS
    }
    routes["images"] = {"enabled": False}
    document = {
        "schema_version": 1,
        "policy_id": "live-route-probe-fixture",
        "currency": "USD",
        "reset": "UTC",
        "limits": {"global_daily_usd": limits[0], "participant_daily_usd": limits[1]},
        "ledger_retention_days": 2,
        "routes": routes,
    }
    path.write_text(json.dumps(document), encoding="utf-8")


def _wait(port: int) -> None:
    deadline = time.monotonic() + 5
    while True:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/participation", timeout=0.5) as response:
                response.read()
            return
        except Exception:
            if time.monotonic() >= deadline:
                raise
            time.sleep(0.02)


def _stop_game(server, thread) -> None:
    server.shutdown()
    server.server_close()
    thread.join(5)


@pytest.fixture
def stage(tmp_path, monkeypatch):
    started = []

    def start(*, mode="ok", test_world="1", limits=("1", "1"), extra=None, acknowledge=True):
        cert = _certificate(tmp_path)
        fake = _start_tls(cert)
        port = fake.server_address[1]
        fake.mode = mode
        policy_path = tmp_path / "model-policy.json"
        _policy(policy_path, f"https://127.0.0.1:{port}/v1/chat/completions", limits)
        monkeypatch.setenv("NESTED_WORLDS_TEST_WORLD", test_world)
        monkeypatch.setenv(model_policy.POLICY_ENV, str(policy_path))
        monkeypatch.setenv(runtime.PROVIDER_ENV, "openai_compatible")
        monkeypatch.setenv(compat.BASE_URL_ENV, f"https://127.0.0.1:{port}/v1")
        monkeypatch.setenv(compat.API_KEY_ENV, _PROVIDER_KEY)
        monkeypatch.setenv(compat.MAX_OUTPUT_PARAM_ENV, "max_completion_tokens")
        monkeypatch.setenv(compat.STRUCTURED_OUTPUTS_ENV, "1")
        monkeypatch.setenv(compat.SEND_STORE_FALSE_ENV, "1")
        monkeypatch.setenv(compat.REASONING_EFFORT_ENV, "none")
        monkeypatch.setenv(compat.TIMEOUT_ENV, "12")
        monkeypatch.setenv("SSL_CERT_FILE", str(cert))
        model_envs = (
            runtime.NODE_MODEL_ENV, runtime.INHABITANT_MODEL_ENV,
            runtime.INTENT_MODEL_ENV, runtime.MODERATION_MODEL_ENV,
        )
        for provider_env, model_env, task in zip(runtime.TASK_PROVIDER_ENVS, model_envs, runtime.TASKS):
            monkeypatch.setenv(provider_env, "openai_compatible")
            monkeypatch.setenv(model_env, f"fixture-{task}")
        for name in (
            guard.ANTHROPIC_CAP_ENV, guard.ANTHROPIC_PER_USER_CAP_ENV,
            guard.MODERATION_ACTIONS_PER_USER_ENV, guard.MODERATION_CAP_ENV,
            guard.MODERATION_PER_USER_CAP_ENV, guard.MODEL_ACTIONS_PER_USER_ENV,
            guard.DISABLE_AI_ENV, "ENFOLDED_LIVE_ROUTE_KEY",
        ):
            monkeypatch.delenv(name, raising=False)
        monkeypatch.setenv("ENFOLDED_LIVE_ROUTE_KEY", _KEY)
        for name, value in (extra or {}).items():
            monkeypatch.setenv(name, value)
        persistence.init_db()
        persistence.mint_invite_key(_KEY, "Check")
        if acknowledge:
            from server import participation
            from persistence import participation as consents
            current = participation.notice()
            consents.accept(_KEY, current["revision"], participation.snapshot(current))
        model_policy.reset_for_tests()
        model_dispatch.reset_for_tests()
        runtime.reset_provider_selection()
        model_policy.initialize()
        game = _ThreadedServer(("127.0.0.1", 0), _Recording)
        game.calls = []
        thread = threading.Thread(target=game.serve_forever, daemon=True)
        thread.start()
        _wait(game.server_port)
        game.calls.clear()
        fake.seen.clear()
        started.append((fake, game, thread))
        return fake, game, f"http://127.0.0.1:{game.server_port}"

    try:
        yield start
    finally:
        for fake, game, thread in started:
            _stop_game(game, thread)
            _stop_loopback(fake)
        model_policy.reset_for_tests()
        model_dispatch.reset_for_tests()


def _rows():
    with persistence._connection() as conn:
        return conn.execute(
            """SELECT task, status, reserved_microusd, accounted_microusd, usage_json, resolved_model
               FROM model_spend_reservations ORDER BY rowid"""
        ).fetchall()


def _argv(url, case, db=True):
    argv = ["--url", url, "--case", case, "--timeout", "30"]
    if db:
        argv.extend(["--db", str(persistence._DB_PATH)])
    return argv


def _quiet_output(capsys, key=_KEY):
    captured = capsys.readouterr()
    combined = captured.out + captured.err
    assert key not in combined
    assert _PROVIDER_KEY not in combined
    assert probe.SHARED_LINE not in combined
    return captured


def test_success_settles_each_task(stage, capsys):
    assert parse_score(probe.INTENTION, "Multiverse") is None
    fake, _game, url = stage()
    probe.main(_argv(url, "success"))
    captured = _quiet_output(capsys)
    assert '"intent": 1' in captured.out
    seen = [item["model"] for item in fake.seen]
    assert seen.count("fixture-moderation") == 2
    assert seen.count("fixture-node") == 1
    assert seen.count("fixture-inhabitant") == 1
    assert seen.count("fixture-intent") == 1
    assert all(item["authorized"] for item in fake.seen)
    rows = _rows()
    assert [row[0] for row in rows] == [
        "moderation", "node", "moderation", "inhabitant", "intent",
    ]
    assert {row[1] for row in rows} == {"settled"}
    assert all(row[3] <= row[2] for row in rows)
    for task, _status, _reserved, _accounted, usage_json, resolved in rows:
        usage = json.loads(usage_json)
        assert all(type(usage[field]) is int and usage[field] >= 0
                   for field in ("input_tokens", "output_tokens", "cache_read_tokens"))
        assert resolved == f"fixture-{task}-v1"
    blob = persistence._DB_PATH.read_bytes()
    assert _KEY.encode() not in blob
    assert _PROVIDER_KEY.encode() not in blob


def test_uncertain_usage_fails_requirement_4(stage, capsys):
    _fake, game, url = stage(mode="uncertain")
    with pytest.raises(SystemExit) as caught:
        probe.main(_argv(url, "success"))
    assert caught.value.code == 1
    captured = _quiet_output(capsys)
    assert "failed ADR-035 requirement 4" in captured.err
    assert "uncertain" in captured.err
    speak = next(item for item in game.calls if item["path"] == "/speak")
    assert speak["status"] == 200 and speak["ai"] is True
    assert any(row[1] == "uncertain" for row in _rows())


def test_hold_when_the_kill_switch_is_on(stage, capsys):
    fake, game, url = stage(extra={guard.DISABLE_AI_ENV: "1"})
    probe.main(_argv(url, "hold") + ["--reservations", "none"])
    captured = _quiet_output(capsys)
    assert '"reservations": "none"' in captured.out
    assert fake.seen == []
    held = [item for item in game.calls if item["path"] in {"/speak", "/agent/voice"}]
    assert len(held) == 2
    assert all(item["status"] == 200 and item["response"] == moderation.HOLD_LINE
               and item["held"] is True and item["ai"] is False for item in held)
    ideas = next(item for item in game.calls if item["path"] == "/ideas/submit")
    profile = next(item for item in game.calls if item["path"] == "/profile/save")
    assert ideas["status"] == 422 and ideas["error"] == moderation.IDEAS_HOLD and ideas["held"] is True
    assert profile["status"] == 422 and profile["error"] == moderation.PROFILE_HOLD and profile["held"] is True
    assert _rows() == []


def test_hold_when_the_moderation_action_cap_is_spent(stage, capsys):
    fake, game, url = stage(extra={guard.MODERATION_ACTIONS_PER_USER_ENV: "0"})
    probe.main(_argv(url, "hold"))
    _quiet_output(capsys)
    assert fake.seen == []
    held = [item for item in game.calls if item["path"] in {"/speak", "/agent/voice"}]
    assert len(held) == 2
    assert all(item["status"] == 200 and item["response"] == moderation.HOLD_LINE
               and item["held"] is True and item["ai"] is False for item in held)
    ideas = next(item for item in game.calls if item["path"] == "/ideas/submit")
    profile = next(item for item in game.calls if item["path"] == "/profile/save")
    assert ideas["status"] == 422 and ideas["error"] == moderation.IDEAS_HOLD and ideas["held"] is True
    assert profile["status"] == 422 and profile["error"] == moderation.PROFILE_HOLD and profile["held"] is True
    with persistence._connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM community_ideas").fetchone()[0] == 0
        assert conn.execute(
            "SELECT COUNT(*) FROM model_spend_reservations WHERE task IN ('node', 'inhabitant', 'intent')"
        ).fetchone()[0] == 0


def test_hold_when_the_classifier_is_unreachable(stage, capsys):
    fake, game, url = stage(mode="down")
    probe.main(_argv(url, "hold"))
    _quiet_output(capsys)
    assert {item["model"] for item in fake.seen} == {"fixture-moderation"}
    assert all(item["path"] != "/speak" or item["response"] == moderation.HOLD_LINE for item in game.calls)
    rows = _rows()
    assert rows and {row[0] for row in rows} == {"moderation"}
    assert all(row[1] == "reserved" for row in rows)


def test_hold_when_the_dollar_ceiling_is_spent(stage, capsys):
    fake, game, url = stage(limits=("0.000001", "0.000001"))
    probe.main(_argv(url, "hold"))
    _quiet_output(capsys)
    assert fake.seen == []
    assert any(item["path"] == "/speak" and item["response"] == moderation.HOLD_LINE for item in game.calls)
    assert _rows() == []


def test_quiet_when_only_the_voice_cap_is_spent(stage, capsys):
    fake, game, url = stage(extra={guard.VOICE_CAP_ENV: "0"})
    probe.main(_argv(url, "quiet"))
    _quiet_output(capsys)
    voices = [item for item in game.calls if item["path"] in {"/speak", "/agent/voice"}]
    assert len(voices) == 2
    assert all(item["status"] == 200 and item["response"] == guard.QUIET_RESPONSE
               and item["ai"] is False and item["held"] is None for item in voices)
    assert {item["model"] for item in fake.seen} == {"fixture-moderation"}
    rows = _rows()
    assert [row[0] for row in rows] == ["moderation", "moderation"]
    assert {row[1] for row in rows} == {"settled"}
    assert all(row[3] <= row[2] for row in rows)


def test_identity_under_the_kill_switch(stage, capsys):
    fake, game, url = stage(extra={guard.DISABLE_AI_ENV: "1"})
    probe.main(_argv(url, "identity"))
    _quiet_output(capsys)
    assert fake.seen == []
    speak = next(item for item in game.calls if item["path"] == "/speak")
    agent = next(item for item in game.calls if item["path"] == "/agent/voice")
    assert speak["status"] == 200 and speak["ai"] is False
    assert speak["response"] == honesty.ROOT_PLACE_ANSWER
    assert agent["status"] == 200 and agent["ai"] is False
    assert agent["response"] == honesty.agent_answer(agent["persona"])
    assert _rows() == []


def test_non_temporary_world_is_refused_before_discovery(stage, capsys):
    _fake, game, url = stage(test_world="0")
    with pytest.raises(SystemExit) as caught:
        probe.main(_argv(url, "success"))
    assert caught.value.code == 1
    captured = _quiet_output(capsys)
    assert "not declared temporary" in captured.err
    assert {item["path"] for item in game.calls} == {"/participation"}
    assert all(item["keyed"] is False for item in game.calls)
    with persistence._connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM world_nodes").fetchone()[0] == 0


def test_controlled_direct_probe_stays_refused(tmp_path, monkeypatch, capsys):
    path = tmp_path / "policy.json"
    path.write_text(json.dumps({
        "schema_version": 1, "policy_id": "live-route-probe-fixture", "currency": "USD",
        "reset": "UTC",
        "routes": {task: {"enabled": False} for task in (*runtime.TASKS, "images")},
    }), encoding="utf-8")
    monkeypatch.setenv(model_policy.POLICY_ENV, str(path))
    from consciousness import model_check
    from main import main
    monkeypatch.setattr(model_check, "probe_distinct_models",
                        lambda *_args: pytest.fail("made a direct live probe"))
    for command in ("models", "voice-health"):
        with pytest.raises(SystemExit, match="controlled direct probes are unavailable"):
            main([command, "--probe"])
    capsys.readouterr()


def test_ledger_checks_reject_an_unsettled_or_incomplete_row():
    approved = json.dumps({"routes": {"node": {"resolved_models": ["fixture-node-v1"]}}})

    def row(**overrides):
        body = {
            "task": "node", "status": "settled", "reserved_microusd": 10,
            "accounted_microusd": 4, "resolved_model": "fixture-node-v1",
            "policy_json": approved,
            "usage_json": json.dumps({
                "input_tokens": 9, "output_tokens": 2, "cache_read_tokens": 1,
            }),
        }
        body.update(overrides)
        return body

    probe._assert_settled(row())
    with pytest.raises(probe.ProbeError, match="failed ADR-035 requirement 4"):
        probe._assert_settled(row(status="uncertain"))
    with pytest.raises(probe.ProbeError, match="accounted microUSD"):
        probe._assert_settled(row(accounted_microusd=11))
    with pytest.raises(probe.ProbeError, match="cached-token"):
        probe._assert_settled(row(usage_json=json.dumps({"input_tokens": 9, "output_tokens": 2})))
    with pytest.raises(probe.ProbeError, match="resolved_models"):
        probe._assert_settled(row(resolved_model="unapproved-model"))


def test_success_hold_and_quiet_require_the_ledger(stage, capsys):
    _fake, _game, url = stage()
    for case in ("success", "hold", "quiet"):
        with pytest.raises(SystemExit) as caught:
            probe.main(_argv(url, case, db=False))
        assert caught.value.code == 1
        captured = _quiet_output(capsys)
        assert "needs --db" in captured.err
    with persistence._connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM world_nodes").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM model_spend_reservations").fetchone()[0] == 0


def test_missing_acknowledgement_stops_before_discovery(stage, capsys):
    _fake, game, url = stage(acknowledge=False)
    with pytest.raises(SystemExit) as caught:
        probe.main(_argv(url, "hold"))
    assert caught.value.code == 1
    captured = _quiet_output(capsys)
    assert "section 3a step 7" in captured.err
    assert "does not accept" in captured.err
    participation = [item for item in game.calls if item["path"] == "/participation"]
    assert [item["keyed"] for item in participation] == [False, True]
    assert "/world" not in {item["path"] for item in game.calls}
    with persistence._connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM participation_consents").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM world_nodes").fetchone()[0] == 0


def test_uncertain_classifier_charge_fails_a_hold(stage, capsys):
    _fake, game, url = stage(mode="undecided")
    with pytest.raises(SystemExit) as caught:
        probe.main(_argv(url, "hold"))
    assert caught.value.code == 1
    captured = _quiet_output(capsys)
    assert "failed ADR-035 requirement 4" in captured.err
    speak = next(item for item in game.calls if item["path"] == "/speak")
    assert speak["status"] == 200 and speak["response"] == moderation.HOLD_LINE and speak["ai"] is False
    assert _rows() and all(row[1] == "uncertain" for row in _rows())


def test_anomalous_classifier_charge_fails_a_hold(stage, capsys):
    _fake, game, url = stage(mode="anomaly")
    with pytest.raises(SystemExit) as caught:
        probe.main(_argv(url, "hold"))
    assert caught.value.code == 1
    captured = _quiet_output(capsys)
    assert "a reservation status is anomaly" in captured.err
    speak = next(item for item in game.calls if item["path"] == "/speak")
    assert speak["response"] == moderation.HOLD_LINE and speak["held"] is True
    assert any(row[1] == "anomaly" for row in _rows())


def test_a_billed_hold_fails_the_kill_switch_expectation(stage, capsys):
    fake, _game, url = stage(mode="held")
    with pytest.raises(SystemExit) as caught:
        probe.main(_argv(url, "hold") + ["--reservations", "none"])
    assert caught.value.code == 1
    captured = _quiet_output(capsys)
    assert "kill-switch hold" in captured.err
    assert {item["model"] for item in fake.seen} == {"fixture-moderation"}
    assert _rows() and {row[0] for row in _rows()} == {"moderation"}


def test_a_settled_undecided_verdict_still_passes_the_hold(stage, capsys):
    fake, game, url = stage(mode="held")
    probe.main(_argv(url, "hold"))
    _quiet_output(capsys)
    assert {item["model"] for item in fake.seen} == {"fixture-moderation"}
    held = [item for item in game.calls if item["path"] in {"/speak", "/agent/voice"}]
    assert len(held) == 2 and all(item["response"] == moderation.HOLD_LINE for item in held)
    rows = _rows()
    assert rows and {row[0] for row in rows} == {"moderation"}
    assert {row[1] for row in rows} == {"settled"}
    assert all(row[3] <= row[2] for row in rows)


def test_a_second_success_run_settles_a_new_intention(stage, capsys):
    _fake, _game, url = stage()
    probe.main(_argv(url, "success"))
    capsys.readouterr()
    probe.main(_argv(url, "success"))
    _quiet_output(capsys)
    with persistence._connection() as conn:
        receipts = conn.execute(
            "SELECT request_id FROM request_receipts WHERE operation='intervention' ORDER BY request_id"
        ).fetchall()
    assert len(receipts) == 2
    assert receipts[0][0] != receipts[1][0]
    assert [row[0] for row in _rows()].count("intent") == 2


def test_another_participant_cannot_supply_or_spoil_this_call(stage, monkeypatch, capsys):
    _fake, _game, url = stage()
    original = probe._assert_live

    def plant(body, label):
        original(body, label)
        if label != "speak":
            return
        with persistence.transaction() as conn:
            conn.execute("INSERT INTO participants(id) VALUES ('other-participant')")
            conn.execute(
                """INSERT INTO model_spend_reservations
                   (id,day,participant_id,task,adapter,endpoint,requested_model,policy_digest,
                    reserved_microusd,accounted_microusd,status,usage_json,resolved_model,
                    created_at,settled_at,retention_days,retain_until)
                   SELECT 'other-during-speak', day, 'other-participant', 'intent', adapter, endpoint,
                          requested_model, policy_digest, reserved_microusd, accounted_microusd, 'settled',
                          usage_json, 'fixture-intent-v1', created_at, settled_at, retention_days, retain_until
                   FROM model_spend_reservations LIMIT 1"""
            )

    monkeypatch.setattr(probe, "_assert_live", plant)
    probe.main(_argv(url, "success"))
    _quiet_output(capsys)
    db = persistence._DB_PATH
    with persistence._connection() as conn:
        earlier = {row[0] for row in conn.execute(
            "SELECT id FROM model_spend_reservations WHERE id != 'other-during-speak'"
        )}
    with pytest.raises(probe.ProbeError, match="ledger tasks did not match"):
        probe._assert_dispatch(db, earlier, {"intent": 1}, _KEY)


def _http(url, path, payload=None, key=_KEY):
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    headers = {"X-Beta-Key": key}
    if data is not None:
        headers["Content-Type"] = "application/json"
    request = urllib.request.Request(url + path, data=data, headers=headers)
    with urllib.request.urlopen(request, timeout=5) as response:
        return json.load(response)


def _locked_room(seed):
    with persistence._connection() as conn:
        row = conn.execute(
            """SELECT name, path FROM world_nodes
               WHERE world_seed=? AND level='Room'
                 AND json_extract(properties, '$.locked') = 1
               ORDER BY path LIMIT 1""",
            (seed,),
        ).fetchone()
    if row is None:
        return None
    name, path = row
    return name, path.count(".") + 1


def test_a_backup_that_still_holds_the_credential_is_not_this_run(stage, tmp_path, capsys):
    _fake, _game, url = stage(mode="undecided")
    copy = tmp_path / "backup.db"
    with persistence._connection() as source, sqlite3.connect(copy) as dest:
        source.backup(dest)
    argv = _argv(url, "hold", db=False)
    argv.extend(["--db", str(copy)])
    with pytest.raises(SystemExit) as caught:
        probe.main(argv)
    assert caught.value.code == 1
    captured = _quiet_output(capsys)
    assert "did not record this run" in captured.err
    assert "served database" in captured.err
    assert _rows() == []
    with sqlite3.connect(copy) as dest:
        assert dest.execute("SELECT COUNT(*) FROM participant_credentials").fetchone()[0] == 1
        assert dest.execute("SELECT COUNT(*) FROM model_spend_reservations").fetchone()[0] == 0


def test_a_backup_that_already_holds_the_marker_breadth_is_not_this_run(stage, tmp_path, capsys):
    _fake, _game, url = stage(mode="undecided")
    place = _http(url, "/world?depth=1")["world"]["name"]
    assert _http(url, "/position", {"node": place, "depth": 1, "min_breadth": 1, "max_breadth": 3})["saved"] is True
    copy = tmp_path / "backup.db"
    with persistence._connection() as source, sqlite3.connect(copy) as dest:
        source.backup(dest)
    assert _http(url, "/position", {"node": place, "depth": 1, "min_breadth": 2, "max_breadth": 3})["saved"] is True
    argv = _argv(url, "hold", db=False) + ["--db", str(copy), "--reservations", "none"]
    with pytest.raises(SystemExit) as caught:
        probe.main(argv)
    assert caught.value.code == 1
    captured = _quiet_output(capsys)
    assert "did not record this run" in captured.err
    assert _rows() == []
    with sqlite3.connect(copy) as dest:
        breadth = dest.execute(
            "SELECT last_min_breadth FROM invite_keys WHERE key=?",
            (persistence._credential_digest(_KEY),),
        ).fetchone()
    assert breadth == (1,)
    served = _http(url, "/position")["position"]
    assert served["node"] == place and served["min_breadth"] == 2


def test_the_position_proof_stays_on_a_sealed_node(stage, capsys):
    _fake, _game, url = stage(extra={guard.DISABLE_AI_ENV: "1"})
    _http(url, "/world?depth=1")
    seed = guard.world_seed()
    locked = _locked_room(seed)
    assert locked is not None
    inside, depth = locked
    with persistence._connection() as conn:
        changed = conn.execute(
            """UPDATE invite_keys
               SET last_node=?, last_seed=?, last_depth=?, last_min_breadth=1, last_max_breadth=3
               WHERE key=?""",
            (inside, seed, depth, persistence._credential_digest(_KEY)),
        ).rowcount
    assert changed == 1
    probe.main(_argv(url, "hold") + ["--reservations", "none"])
    _quiet_output(capsys)
    saved = _http(url, "/position")["position"]
    assert saved["node"] == inside and saved["min_breadth"] == 1


def test_a_ledger_without_the_check_key_is_refused(stage, tmp_path, capsys):
    _fake, _game, url = stage(mode="undecided")
    copy = tmp_path / "not-the-served.db"
    with persistence._connection() as source, sqlite3.connect(copy) as dest:
        source.backup(dest)
        dest.execute("DELETE FROM participant_credentials")
    argv = _argv(url, "hold", db=False)
    argv.extend(["--db", str(copy)])
    with pytest.raises(SystemExit) as caught:
        probe.main(argv)
    assert caught.value.code == 1
    captured = _quiet_output(capsys)
    assert "not in this ledger" in captured.err
    assert "served database" in captured.err
    assert _rows() == []
    with sqlite3.connect(copy) as dest:
        assert dest.execute("SELECT COUNT(*) FROM participant_credentials").fetchone()[0] == 0


def test_the_check_key_comes_from_a_file(stage, tmp_path, monkeypatch, capsys):
    _fake, _game, url = stage()
    monkeypatch.delenv("ENFOLDED_LIVE_ROUTE_KEY", raising=False)
    key_file = tmp_path / "check-key"
    key_file.write_text(_KEY + "\n", encoding="utf-8")
    probe.main(["--url", url, "--case", "identity", "--key-file", str(key_file), "--timeout", "30"])
    captured = _quiet_output(capsys)
    assert '"identity"' in captured.out


def test_a_command_line_key_and_two_sources_are_refused(stage, tmp_path, monkeypatch, capsys):
    _fake, _game, url = stage()
    secret = "nw_not-a-flag"
    for argv in (
        ["--url", url, "--case", "identity", "--key", secret, "--timeout", "30"],
        ["--url", url, "--case", "identity", f"--key={secret}", "--timeout", "30"],
        ["--url", url, "--case", "identity", "--keyfile", secret, "--timeout", "30"],
        ["--url", url, "--case", "identity", "--ke", secret, "--timeout", "30"],
        ["--url", url, "--case", "identity", "--key-fil", secret, "--timeout", "30"],
        ["--url", url, "--case", "identity", secret, "--timeout", "30"],
    ):
        with pytest.raises(SystemExit) as unrecognized:
            probe.main(argv)
        assert unrecognized.value.code == 2
        rejected = capsys.readouterr()
        assert secret not in rejected.out + rejected.err
        assert "not recognized" in rejected.err
    with pytest.raises(SystemExit) as not_a_hold:
        probe.main(_argv(url, "identity") + ["--reservations", "none"])
    assert not_a_hold.value.code == 1
    assert "only the kill-switch hold" in capsys.readouterr().err
    key_file = tmp_path / "check-key"
    key_file.write_text(_KEY, encoding="utf-8")
    with pytest.raises(SystemExit) as caught:
        probe.main(["--url", url, "--case", "identity", "--key-file", str(key_file), "--timeout", "30"])
    assert caught.value.code == 1
    captured = _quiet_output(capsys)
    assert "no --key argument" in captured.err
    assert "once" in captured.err
