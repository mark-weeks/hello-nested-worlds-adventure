"""Operational guardrails (server/guard.py) — invite gate, rate limit,
cost caps, world-param bounds, kill switches.

Each test runs against a freshly-spawned server on an ephemeral port so
env-var-driven behaviour can be set per test without leaking across cases.
"""
from __future__ import annotations

import base64
import json
import os
import random
import socket
import struct
import threading
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from xml.etree import ElementTree

import pytest

import persistence
from server import _Handler, _ThreadedServer
from server import guard


# ── Per-test server fixture ─────────────────────────────────────────────────

@pytest.fixture
def srv():
    server = _ThreadedServer(("127.0.0.1", 0), _Handler)
    port = server.server_address[1]
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    # Reset the in-memory rate limiter and WS connection cap between tests so
    # a noisy run can't spill into the next case's window.
    guard.RATE_LIMITER.reset()
    guard.WS_LIMITER.reset()
    yield f"http://127.0.0.1:{port}", port
    server.shutdown()


def _post(url: str, data: dict, headers: dict | None = None):
    body = json.dumps(data).encode()
    req_headers = {"Content-Type": "application/json"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, data=body, headers=req_headers)
    with urllib.request.urlopen(req) as resp:
        return json.loads(resp.read()), resp.status


def _get_status(url: str, headers: dict | None = None) -> int:
    req = urllib.request.Request(url, headers=headers or {})
    try:
        with urllib.request.urlopen(req) as resp:
            return resp.status
    except urllib.error.HTTPError as exc:
        return exc.code


def _get_json(url: str) -> dict:
    with urllib.request.urlopen(urllib.request.Request(url)) as resp:
        return json.loads(resp.read())


def _acknowledge_study(key):
    """Successful keyed journeys represent adults enrolled in this study."""
    from persistence import participation as consents
    from server import participation
    current = participation.notice()
    assert current["required"] and current["ready"]
    consents.accept(key, current["revision"], participation.snapshot(current))


# ── Invite gate ─────────────────────────────────────────────────────────────

class TestInviteGate:
    """The gate is the per-user `invite_keys` table only — there is no shared
    key (removed pre-launch: a shared credential let many players collapse to
    one identity and could play anonymously, ADR-004 §7). Nothing ever issued
    → open (local dev / tests). One key or registration invite ever issued →
    every request needs a valid, named credential, for good (the gate
    latches)."""

    def _gate_on(self):
        # Minting one active per-user key closes the gate for this test's
        # isolated DB.
        persistence.mint_invite_key("nw_letmein", "Gatekeeper")

    def test_no_key_means_open(self, srv):
        base, _ = srv
        assert _get_status(f"{base}/worlds") == 200

    def test_health_exempt_even_when_gated(self, srv):
        # Platform load balancers shouldn't need a credential to probe liveness.
        self._gate_on()
        base, _ = srv
        assert _get_status(f"{base}/health") == 200

    def test_missing_key_rejected(self, srv):
        self._gate_on()
        base, _ = srv
        assert _get_status(f"{base}/worlds") == 403

    def test_wrong_key_rejected(self, srv):
        self._gate_on()
        base, _ = srv
        assert _get_status(f"{base}/worlds?key=nope") == 403

    def test_key_via_query_param_accepted(self, srv):
        self._gate_on()
        _acknowledge_study("nw_letmein")
        base, _ = srv
        assert _get_status(f"{base}/worlds?key=nw_letmein") == 200

    def test_key_via_header_accepted(self, srv):
        self._gate_on()
        _acknowledge_study("nw_letmein")
        base, _ = srv
        status = _get_status(f"{base}/worlds",
                              headers={guard.BETA_KEY_HEADER: "nw_letmein"})
        assert status == 200


# ── Per-user invite keys ────────────────────────────────────────────────────

class TestPerUserInviteKeys:
    """Per-user keys are the whole gate. These tests cover the three states
    the auth function sees: valid per-user key, revoked per-user key, unknown
    key while the gate is active."""

    @pytest.fixture(autouse=True)
    def _clear_touch_cache(self):
        # The 5-minute touch throttle persists across tests in the same
        # process — reset it so each case sees a clean cache.
        guard._touch_cache.clear()

    def test_active_per_user_key_accepted(self, srv):
        persistence.mint_invite_key("k_alice", "Alice")
        _acknowledge_study("k_alice")
        base, _ = srv
        assert _get_status(f"{base}/worlds?key=k_alice") == 200

    def test_revoked_per_user_key_rejected(self, srv):
        persistence.mint_invite_key("k_alice", "Alice")
        persistence.mint_invite_key("k_bob", "Bob")
        persistence.revoke_invite_key("k_alice")
        _acknowledge_study("k_bob")
        base, _ = srv
        assert _get_status(f"{base}/worlds?key=k_alice") == 403
        assert _get_status(f"{base}/worlds?key=k_bob") == 200

    def test_revoking_the_only_key_keeps_the_gate_closed(self, srv):
        # REGRESSION: the gate used to count ACTIVE rows, so revoking the
        # last live key reopened the world to keyless play.
        persistence.mint_invite_key("k_alice", "Alice")
        persistence.revoke_invite_key("k_alice")
        assert persistence.list_invite_keys() == []
        base, _ = srv
        assert _get_status(f"{base}/worlds") == 403
        assert _get_status(f"{base}/worlds?key=k_alice") == 403
        _, port = srv
        assert _ws_upgrade(port, "/ws?seed=42&name=Ada")[0] == 403
        assert _ws_upgrade(port, "/ws?seed=42&name=Ada&key=k_alice")[0] == 403

    def test_a_registration_invite_alone_closes_the_gate(self, srv):
        # An operator who only creates self-service invites (no minted key
        # yet) has still closed the beta; the world must not stay open.
        persistence.create_registration_token("nwr_only")
        base, port = srv
        assert _get_status(f"{base}/worlds") == 403
        assert _ws_upgrade(port, "/ws?seed=42&name=Ada")[0] == 403
        # ...and cancelling it does not reopen the world.
        assert persistence.cancel_registration_token("nwr_only") is True
        assert _get_status(f"{base}/worlds") == 403

    def test_a_failing_gate_lookup_keeps_the_gate_closed(
            self, srv, monkeypatch, caplog):
        # REGRESSION: any exception in the gate lookup used to open the gate.
        def broken():
            raise persistence.sqlite3.OperationalError("disk I/O error")
        monkeypatch.setattr(persistence, "credentials_ever_issued", broken)
        base, port = srv
        with caplog.at_level("ERROR", logger="nested_worlds.guard"):
            assert _get_status(f"{base}/worlds") == 403
            assert _ws_upgrade(port, "/ws?seed=42&name=Ada")[0] == 403
        errors = [r for r in caplog.records
                  if r.name == "nested_worlds.guard" and r.levelname == "ERROR"]
        assert errors
        assert all("OperationalError" in r.getMessage() for r in errors)
        assert all("disk I/O" not in r.getMessage() for r in errors)
        # The ungated surfaces are unaffected.
        assert _get_status(f"{base}/health") == 200

    def test_unknown_key_rejected_when_per_user_gate_active(self, srv):
        persistence.mint_invite_key("k_alice", "Alice")
        base, _ = srv
        assert _get_status(f"{base}/worlds?key=k_nope") == 403

    def test_per_user_key_via_header_accepted(self, srv):
        persistence.mint_invite_key("k_alice", "Alice")
        _acknowledge_study("k_alice")
        base, _ = srv
        status = _get_status(f"{base}/worlds",
                              headers={guard.BETA_KEY_HEADER: "k_alice"})
        assert status == 200

    def test_unit_check_invite_key_touches_last_used(self):
        # Verifies the touch path actually updates the row — guards
        # against a future refactor that breaks the admin CLI's
        # "is Alice still active" signal.
        persistence.mint_invite_key("k_alice", "Alice")
        assert guard.check_invite_key(
            {guard.BETA_KEY_HEADER: "k_alice"}, {}
        ) is True
        row = persistence.lookup_invite_key("k_alice")
        assert row is not None and row["last_used_at"] is not None

    def test_unit_invite_gate_active_reflects_db(self):
        # Nothing ever issued: the gate is open.
        assert guard.invite_gate_active() is False
        # Mint a row — gate flips active.
        persistence.mint_invite_key("k_alice", "Alice")
        assert guard.invite_gate_active() is True
        # Revoking every key leaves it active: the gate latches.
        persistence.revoke_invite_key("k_alice")
        assert guard.invite_gate_active() is True


class TestStudySocketAuthorization:
    """Invitations require adult study consent even without collection policy."""

    def test_fresh_development_never_trusts_an_unknown_credentialed_session(self):
        from server import community_policy, participation

        assert os.getenv(community_policy.POLICY_ENV) is None
        assert not participation.required()
        assert guard.ws_session_authorized("", False)
        assert guard.ws_session_authorized("never-issued", False)
        assert not guard.ws_session_authorized("never-issued", True)

    @pytest.mark.parametrize("state,allowed", [
        ("unacknowledged", False), ("accepted", True), ("unknown", False),
        ("revoked", False), ("rotated", False), ("sanctioned", False),
        ("notice_changed", False),
    ])
    def test_collection_off_keeps_live_credential_and_notice_checks(
            self, monkeypatch, caplog, state, allowed):
        from persistence import participants, sanctions
        from server import community_policy, participation

        assert os.getenv(community_policy.POLICY_ENV) is None
        assert not community_policy.chat_enabled() and not community_policy.reports_enabled()
        key = "nw_" + "e" * 32
        persistence.mint_invite_key(key, "Enrolled adult")
        current = participation.notice()
        assert current["required"] and current["ready"] and current["minimum_age"] == 18
        if state != "unacknowledged":
            _acknowledge_study(key)
        if state == "unknown":
            key = "never-issued"
        elif state == "revoked":
            persistence.revoke_invite_key(key)
        elif state == "rotated":
            participants.rotate(key, "nw_" + "f" * 32)
        elif state == "sanctioned":
            sanctions.ban("Enrolled adult", "Synthetic operator-only reason")
        elif state == "notice_changed":
            monkeypatch.setenv("NESTED_WORLDS_TEST_RETENTION", "Revised synthetic study retention.")
        caplog.clear()
        assert not guard.ws_session_authorized(key, False)
        assert guard.ws_session_authorized(key, True) is allowed
        assert not [record for record in caplog.records if record.levelname in ("ERROR", "CRITICAL")]

    @pytest.mark.parametrize("read", ["credential", "consent"])
    def test_collection_off_read_errors_close_without_private_log_details(
            self, monkeypatch, caplog, read):
        from persistence import participants, participation as consents
        from server import community_policy

        assert os.getenv(community_policy.POLICY_ENV) is None
        key = "nw_" + "e" * 32
        persistence.mint_invite_key(key, "Enrolled adult")
        _acknowledge_study(key)

        def broken(*_args):
            raise persistence.sqlite3.OperationalError("private database diagnostic")

        target, name = ((participants, "require_live_credential") if read == "credential"
                        else (consents, "accepted"))
        monkeypatch.setattr(target, name, broken)
        caplog.clear()
        assert not guard.ws_session_authorized(key, True)
        errors = [record.getMessage() for record in caplog.records if record.levelname == "ERROR"]
        assert len(errors) == 1 and "OperationalError" in errors[0]
        assert "private database diagnostic" not in errors[0] and key not in errors[0]

    def test_keyless_socket_closes_when_the_invite_latch_cannot_be_read(self, monkeypatch, caplog):
        def broken():
            raise persistence.sqlite3.OperationalError("private latch diagnostic")

        monkeypatch.setattr(persistence, "credentials_ever_issued", broken)
        caplog.clear()
        assert not guard.ws_session_authorized("", False)
        errors = [record.getMessage() for record in caplog.records if record.levelname == "ERROR"]
        assert errors and all("OperationalError" in line for line in errors)
        assert all("private latch diagnostic" not in line for line in errors)


# ── World-parameter bounds ──────────────────────────────────────────────────

class TestWorldBounds:
    def test_runaway_depth_rejected(self, srv):
        base, _ = srv
        assert _get_status(f"{base}/world?depth=99") == 400

    def test_in_range_accepted(self, srv):
        base, _ = srv
        assert _get_status(f"{base}/world?depth=4") == 200

    def test_unit_validate_rejects_runaway(self):
        with pytest.raises(ValueError):
            guard.validate_world_params({"depth": 9999})

    def test_unit_validate_accepts_defaults(self):
        # Default values must always satisfy the bounds, otherwise legacy
        # callers without explicit params would 400.
        guard.validate_world_params({})

    def test_legacy_breadth_params_ignored_not_rejected(self, srv):
        # Breadth was once a client input; old clients (and saved position
        # records) still send it. The world's shape is now the canonical
        # BREADTH_BY_LEVEL profile — the params must be ignored so legacy
        # URLs keep working, and even absurd values must not change or
        # break anything (the amplification vector is gone by construction).
        base, _ = srv
        assert _get_status(f"{base}/world?depth=4&min_breadth=1&max_breadth=3") == 200
        assert _get_status(f"{base}/world?depth=4&min_breadth=5&max_breadth=2") == 200
        assert _get_status(f"{base}/world?depth=11&min_breadth=5&max_breadth=5") == 200

    def test_breadth_params_cannot_change_the_world(self, srv):
        # The same seed is the same world for every participant: a request
        # carrying breadth params gets identical structure to one without
        # them. (Node ids are per-process UUIDs — compare everything else.)
        base, _ = srv

        def strip_ids(node):
            return {k: ([strip_ids(c) for c in v] if k == "children" else v)
                    for k, v in node.items() if k != "id"}

        plain = _get_json(f"{base}/world?seed=42&depth=4")
        with_params = _get_json(
            f"{base}/world?seed=42&depth=4&min_breadth=1&max_breadth=2")
        assert strip_ids(plain["world"]) == strip_ids(with_params["world"])

    def test_full_depth_world_is_bounded_by_the_profile(self):
        # Worst case at full depth under the canonical profile: the product
        # of per-level maxima stays a single-VM-sized tree (~12k nodes), so
        # no request can amplify into an OOM the way client breadth once
        # could (depth=11 × breadth 5 ≈ 12M nodes).
        from multiverse.generator import BREADTH_BY_LEVEL, LEVELS
        worst, layer = 1, 1
        for level in LEVELS[:-1]:
            layer *= BREADTH_BY_LEVEL[level][1]
            worst += layer
        assert worst < 20_000


class TestCanonicalWorldBoundary:
    """The hosted launch is one shared place, not a seed picker.

    Rejection is checked before materialization: a hostile seed must not leave
    even an empty parallel-world footprint in the append-only store.
    """

    def test_runtime_defaults_to_curated_launch_seed(self, monkeypatch):
        monkeypatch.delenv(guard.CANONICAL_SEED_ENV, raising=False)
        assert guard.canonical_seed() == 382
        assert guard.world_seed(None) == 382

    def test_matching_and_missing_seed_select_canonical(self, monkeypatch):
        monkeypatch.setenv(guard.CANONICAL_SEED_ENV, "73")
        assert guard.world_seed(None) == 73
        assert guard.world_seed("73") == 73

    def test_mismatched_world_request_is_rejected_before_birth(
            self, srv, monkeypatch):
        monkeypatch.setenv(guard.CANONICAL_SEED_ENV, "42")
        base, _ = srv
        assert _get_status(f"{base}/world?seed=43&depth=2") == 400
        assert not persistence.world_is_born(43)
        data = _get_json(f"{base}/world?depth=2")
        assert data["seed"] == 42
        assert persistence.world_is_born(42)

    def test_read_and_write_routes_reject_parallel_seed(
            self, srv, monkeypatch):
        monkeypatch.setenv(guard.CANONICAL_SEED_ENV, "42")
        base, _ = srv
        assert _get_status(f"{base}/history?seed=43") == 400
        with pytest.raises(urllib.error.HTTPError) as exc:
            _post(f"{base}/position", {"seed": 43, "node": "forged-1"})
        assert exc.value.code == 400
        assert not persistence.world_is_born(43)

    def test_heartbeat_never_falls_back_to_an_old_world(self, monkeypatch):
        from server import heartbeat
        monkeypatch.setenv(guard.CANONICAL_SEED_ENV, "73")
        persistence.save_world(99, 1, 1, 1, 1)
        assert heartbeat._pick_seed(random.Random(1)) == 73

    def test_fresh_local_heartbeat_uses_curated_default(self, monkeypatch):
        from multiverse.generator import DEFAULT_WORLD_SEED
        from server import heartbeat
        monkeypatch.setenv(guard.CANONICAL_SEED_ENV, "")
        assert persistence.list_worlds() == []
        assert heartbeat._pick_seed(random.Random(1)) == DEFAULT_WORLD_SEED

    def test_causal_pump_reloads_canonical_seed_each_tick(self, monkeypatch):
        from causality import staging
        from server import heartbeat

        seeds = iter((73, 74))
        drained = []
        monkeypatch.setattr(guard, "canonical_seed", lambda: next(seeds))

        def drain_hops(*, world_seed, broadcaster_batch):
            assert broadcaster_batch is heartbeat._pump_broadcast_batch
            drained.append(("hops", world_seed))

        monkeypatch.setattr(
            staging, "drain_due_hops", drain_hops,
        )
        monkeypatch.setattr(
            heartbeat, "drain_matured_verbs",
            lambda *, world_seed: drained.append(("verbs", world_seed)),
        )

        class TwoTicks:
            calls = 0

            def wait(self, _interval):
                self.calls += 1
                return self.calls > 2

        heartbeat.run_pump_loop(TwoTicks())
        assert drained == [
            ("hops", 73), ("verbs", 73),
            ("hops", 74), ("verbs", 74),
        ]

    def test_background_queues_claim_only_canonical_world(self):
        # Old dev-world work remains durable but paused; the hosted pump must
        # neither mutate it nor delete it while serving the canonical world.
        for seed in (42, 43):
            persistence.enqueue_causal_hop(
                seed, f"node-{seed}", "DANGER_ALERT", 1.0, "up", {}, 0)
            persistence.enqueue_verb_maturation(
                seed, f"node-{seed}", "align", {"condition": "changed"},
                "Ada", 0)

        hops = [persistence.inspect_work("causal_queue", i) for i in
                persistence.due_work("causal_queue", 64, world_seed=42)]
        verbs = [persistence.inspect_work("verb_maturation", i) for i in
                 persistence.due_work("verb_maturation", 32, world_seed=42)]
        assert [row["world_seed"] for row in hops] == [42]
        assert [row["world_seed"] for row in verbs] == [42]
        assert persistence.pending_causal_hops(43) == 1
        assert persistence.pending_verb_maturations(43) == 1


# ── AI kill switch ──────────────────────────────────────────────────────────

class TestAIKillSwitch:
    def test_speak_returns_quiet_when_disabled(self, srv, monkeypatch):
        monkeypatch.setenv(guard.DISABLE_AI_ENV, "1")
        base, _ = srv
        data, status = _post(f"{base}/speak",
                              {"node_name": "X", "message": "hi"})
        assert status == 200
        assert data["response"] == guard.QUIET_RESPONSE

    def test_agent_voice_returns_quiet_when_disabled(self, srv, monkeypatch):
        monkeypatch.setenv(guard.DISABLE_AI_ENV, "1")
        base, _ = srv
        data, status = _post(f"{base}/agent/voice",
                              {"agent_name": "Scout", "node_name": "X",
                               "message": "hi"})
        assert status == 200
        assert data["response"] == guard.QUIET_RESPONSE

    def test_image_returns_disabled_when_image_killed(self, srv, monkeypatch):
        monkeypatch.setenv(guard.DISABLE_IMAGES_ENV, "1")
        base, _ = srv
        data, status = _post(f"{base}/image",
                              {"node_id": "x", "node_name": "X"})
        assert status == 200
        assert data["url"] is None
        assert "disabled" in data["error"]


# ── Daily cost caps ─────────────────────────────────────────────────────────

class TestCostCap:
    def test_anthropic_cap_blocks_speak(self, srv, monkeypatch):
        # Cap of zero → first call already over budget; speak returns the
        # quiet line without calling the provider. The cap is charged inside
        # generate, after the place resolves, so the place has to exist.
        # model_for may look up the selected adapter for its default id; the
        # adapter's generate is the provider contact the budget must gate.
        from consciousness import runtime
        from multiverse.generator import DEFAULT_WORLD_SEED, generate_node_hierarchy
        monkeypatch.setattr("consciousness.runtime.configured", lambda *args, **kwargs: True)
        contacted = []

        def must_not_call(**kwargs):
            contacted.append(kwargs)
            raise AssertionError("the voice budget must gate the model")

        monkeypatch.setattr(runtime.get_provider(), "generate", must_not_call)
        monkeypatch.setenv(guard.ANTHROPIC_CAP_ENV, "0")
        node = generate_node_hierarchy(seed=DEFAULT_WORLD_SEED, max_depth=1)
        base, _ = srv
        data, status = _post(f"{base}/speak", {"node_name": node.name, "message": "hi"})
        assert status == 200
        assert data["response"] == guard.QUIET_RESPONSE
        assert contacted == []

    def test_anthropic_cap_at_one_blocks_second(self, srv, monkeypatch):
        # First call lands as the lone allowed call; the second is over budget.
        # Both still return 200 — we degrade gracefully rather than 503ing.
        # AI is force-disabled so the first call doesn't try to actually hit
        # Anthropic; we're only testing that the cap sees and counts hits.
        monkeypatch.setenv(guard.ANTHROPIC_CAP_ENV, "1")
        monkeypatch.setenv(guard.DISABLE_AI_ENV, "")  # explicitly enabled

        # Invoke consume_anthropic directly (no fixture needed) to verify
        # the counter logic, since hitting /speak for real needs a network
        # call we don't want in unit tests.
        assert guard.consume_anthropic() is True   # 1st under cap
        assert guard.consume_anthropic() is False  # 2nd over cap

    def test_fal_cap_blocks_image(self, srv, monkeypatch):
        monkeypatch.setenv(guard.FAL_CAP_ENV, "0")
        monkeypatch.setenv("FAL_KEY", "fake-key-so-we-reach-the-cap-check")
        base, _ = srv
        # /image resolves node identity server-side now, so the request must
        # name a place that actually exists in the seed-42 world.
        from multiverse.generator import generate_node_hierarchy
        real_node = generate_node_hierarchy(seed=42, max_depth=1).name
        data, status = _post(f"{base}/image",
                              {"node_name": real_node, "seed": 42})
        assert status == 200
        assert data["url"] is None
        # Failure stays in fiction: the exhausted budget answers with the
        # authored quiet line and an images:false flag — never an ops string
        # ("budget", "FAL_KEY") in a player-fetchable payload.
        assert data["images"] is False
        assert "budget" not in data["error"]
        assert "FAL_KEY" not in data["error"]
        assert data["error"]  # an authored line, not an empty string


# ── Per-user spend sub-cap (fairness) ───────────────────────────────────────

class TestPerUserCostCap:
    """REGRESSION (P1): the daily cost cap used to be global-only, so a single
    account could drain the whole cohort's budget (~500 Anthropic calls in
    ~25 min) and degrade everyone to the quiet fallback. A per-credential
    sub-cap must bound how much any one user can consume, independent of others,
    while the no-credential (local dev / legacy) path stays global-only."""

    def test_per_user_cap_bounds_single_account(self, monkeypatch):
        # Global budget is generous; the per-user cap is what bites.
        monkeypatch.setenv(guard.ANTHROPIC_CAP_ENV, "1000")
        monkeypatch.setenv(guard.ANTHROPIC_PER_USER_CAP_ENV, "3")
        alice = "nw_alice"
        results = [guard.consume_anthropic(user_key=alice) for _ in range(5)]
        assert results == [True, True, True, False, False]

    def test_per_user_caps_are_independent(self, monkeypatch):
        monkeypatch.setenv(guard.ANTHROPIC_CAP_ENV, "1000")
        monkeypatch.setenv(guard.ANTHROPIC_PER_USER_CAP_ENV, "2")
        assert [guard.consume_anthropic(user_key="nw_alice") for _ in range(3)] == [True, True, False]
        # Bob has a fresh per-user counter even though Alice exhausted hers.
        assert [guard.consume_anthropic(user_key="nw_bob") for _ in range(3)] == [True, True, False]

    def test_no_credential_path_is_global_only(self, monkeypatch):
        # Local dev / existing callers pass no key: only the global cap applies,
        # so a tiny per-user cap must NOT block them.
        monkeypatch.setenv(guard.ANTHROPIC_CAP_ENV, "1000")
        monkeypatch.setenv(guard.ANTHROPIC_PER_USER_CAP_ENV, "1")
        assert all(guard.consume_anthropic() for _ in range(5))

    def test_global_cap_still_wins_when_lower(self, monkeypatch):
        # If the global cap is the tighter bound, it still stops the user even
        # though their per-user budget isn't exhausted.
        monkeypatch.setenv(guard.ANTHROPIC_CAP_ENV, "2")
        monkeypatch.setenv(guard.ANTHROPIC_PER_USER_CAP_ENV, "100")
        assert [guard.consume_anthropic(user_key="nw_alice") for _ in range(3)] == [True, True, False]

    def test_per_user_fal_cap_bounds_single_account(self, monkeypatch):
        monkeypatch.setenv(guard.FAL_CAP_ENV, "1000")
        monkeypatch.setenv(guard.FAL_PER_USER_CAP_ENV, "2")
        assert [guard.consume_fal(user_key="nw_alice") for _ in range(3)] == [True, True, False]

    def test_over_quota_account_does_not_drain_shared_budget(self, monkeypatch):
        # REGRESSION (P0-2): the previous code incremented the GLOBAL counter
        # before checking the per-user cap, so an account past its sub-cap kept
        # burning the shared budget on every rejected attempt — draining the
        # cohort's budget and denying fresh users, which is precisely what the
        # sub-cap is supposed to prevent. Here Alice (per-user cap 2) makes 5
        # attempts against a global cap of 5; her 3 rejected attempts must NOT
        # consume the global budget, so Bob still gets served.
        monkeypatch.setenv(guard.ANTHROPIC_CAP_ENV, "5")
        monkeypatch.setenv(guard.ANTHROPIC_PER_USER_CAP_ENV, "2")
        alice = [guard.consume_anthropic(user_key="nw_alice") for _ in range(5)]
        assert alice == [True, True, False, False, False]
        # Only Alice's 2 allowed calls should have touched the global counter.
        assert persistence.get_cost_calls(guard.ANTHROPIC_BUCKET, guard._utc_day()) == 2
        # A fresh account is unaffected by Alice's rejected attempts.
        assert [guard.consume_anthropic(user_key="nw_bob") for _ in range(2)] == [True, True]

    def test_over_quota_account_does_not_drain_shared_fal_budget(self, monkeypatch):
        # Same cross-user protection for the fal.ai image budget.
        monkeypatch.setenv(guard.FAL_CAP_ENV, "5")
        monkeypatch.setenv(guard.FAL_PER_USER_CAP_ENV, "2")
        assert [guard.consume_fal(user_key="nw_alice") for _ in range(5)] == [True, True, False, False, False]
        assert persistence.get_cost_calls(guard.FAL_BUCKET, guard._utc_day()) == 2
        assert [guard.consume_fal(user_key="nw_bob") for _ in range(2)] == [True, True]


# ── Per-IP rate limiter ─────────────────────────────────────────────────────

class TestRateLimit:
    def test_burst_blocked_after_cap(self, srv, monkeypatch):
        # Tight limit + AI disabled so each /speak call is a cheap loopback,
        # then the (limit+1)th is rejected with 429.
        monkeypatch.setenv(guard.RATE_LIMIT_ENV, "3")
        monkeypatch.setenv(guard.DISABLE_AI_ENV, "1")
        base, _ = srv
        for _ in range(3):
            _post(f"{base}/speak", {"node_name": "X", "message": "hi"})
        # 4th call: expect 429.
        try:
            _post(f"{base}/speak", {"node_name": "X", "message": "hi"})
        except urllib.error.HTTPError as exc:
            assert exc.code == 429
        else:
            pytest.fail("expected 429 after exceeding rate limit")

    def test_unrelated_endpoint_unaffected_by_limit(self, srv, monkeypatch):
        # Rate-limited paths share a counter, but /worlds isn't on the list
        # so it should always answer regardless of how hot /speak got.
        monkeypatch.setenv(guard.RATE_LIMIT_ENV, "1")
        monkeypatch.setenv(guard.DISABLE_AI_ENV, "1")
        base, _ = srv
        _post(f"{base}/speak", {"node_name": "X", "message": "hi"})
        # Now a /worlds GET should still 200 even though /speak burned its quota.
        assert _get_status(f"{base}/worlds") == 200

    def test_unit_limiter_resets_after_window(self):
        # Drive the limiter directly with synthetic timestamps so we don't
        # have to sleep 60s in CI.
        rl = guard.RateLimiter()
        for _ in range(20):
            assert rl.allow("1.2.3.4", now=0.0) is True
        assert rl.allow("1.2.3.4", now=0.0) is False  # 21st in window — denied
        assert rl.allow("1.2.3.4", now=61.0) is True  # past the window — fresh

    def test_limiter_memory_stays_bounded_across_an_ip_scan(self):
        # Every distinct client IP leaves a window entry behind; without
        # eviction a slow scan grows the dict forever. Expired windows are
        # swept once the dict outgrows its bound — while active windows
        # keep their counts.
        rl = guard.RateLimiter()
        base = 1000.0
        for i in range(rl._COUNTS_MAX + 5):
            rl.allow(f"scan-{i}", now=base)
        rl.allow("active", now=base + 30.0)   # mid-window when the sweep runs
        rl.allow("trigger", now=base + 61.0)  # scan windows expired — swept here
        assert len(rl._counts) == 2           # only active + trigger survive
        # The surviving active window still counts from its own start: one
        # call landed at base+30, so 19 more reach the 20/min default limit
        # and the 21st is denied.
        for _ in range(19):
            assert rl.allow("active", now=base + 62.0) is True
        assert rl.allow("active", now=base + 62.0) is False


class TestTouchCacheBound:
    def test_touch_cache_prunes_stale_keys(self, monkeypatch):
        # The last_used_at throttle cache holds one timestamp per live key
        # ever seen; entries older than the interval are dead weight (the
        # next touch fires the UPDATE regardless), so they are pruned once
        # the cache outgrows its bound.
        guard._touch_cache.clear()
        monkeypatch.setattr(guard.persistence, "touch_invite_key",
                            lambda key: None)
        clock = {"now": 1_000_000.0}
        monkeypatch.setattr(guard.time, "time", lambda: clock["now"])
        try:
            for i in range(guard._TOUCH_CACHE_MAX + 5):
                guard._maybe_touch(f"key-{i}")
            assert len(guard._touch_cache) == guard._TOUCH_CACHE_MAX + 5
            clock["now"] += guard._TOUCH_INTERVAL_SEC + 1
            guard._maybe_touch("late-arrival")
            assert set(guard._touch_cache) == {"late-arrival"}
        finally:
            guard._touch_cache.clear()


# ── Client IP extraction (spoof resistance) ─────────────────────────────────

class TestClientIP:
    def test_default_uses_socket_peer(self, monkeypatch):
        monkeypatch.delenv(guard.TRUST_PROXY_ENV, raising=False)
        ip = guard.client_ip(("9.9.9.9", 12345),
                              {"X-Forwarded-For": "1.1.1.1"})
        assert ip == "9.9.9.9"

    def test_fly_client_ip_preferred_when_trust_proxy(self, monkeypatch):
        # The dedicated, proxy-set header is trusted first — it can't be
        # spoofed because Fly overwrites it with the true client IP.
        monkeypatch.setenv(guard.TRUST_PROXY_ENV, "1")
        ip = guard.client_ip(("127.0.0.1", 12345),
                              {"Fly-Client-IP": "203.0.113.7",
                               "X-Forwarded-For": "1.1.1.1, 203.0.113.7"})
        assert ip == "203.0.113.7"

    def test_rightmost_xff_used_not_leftmost(self, monkeypatch):
        # REGRESSION (P0): the edge proxy APPENDS the real client IP, so the
        # right-most entry is the one it added. Reading the left-most entry
        # (the old behaviour) let a client spoof a fresh rate-limit bucket
        # per request. With no Fly-Client-IP we must fall back to the
        # right-most XFF, never the left-most.
        monkeypatch.setenv(guard.TRUST_PROXY_ENV, "1")
        ip = guard.client_ip(("127.0.0.1", 12345),
                              {"X-Forwarded-For": "9.9.9.9, 203.0.113.7"})
        assert ip == "203.0.113.7"        # appended by the proxy
        assert ip != "9.9.9.9"            # attacker-supplied left-most, ignored

    def test_rotating_spoofed_leftmost_maps_to_same_bucket(self, monkeypatch):
        # Two requests from the same real client that rotate the spoofed
        # left-most XFF must resolve to the SAME rate-limit key.
        monkeypatch.setenv(guard.TRUST_PROXY_ENV, "1")
        a = guard.client_ip(("127.0.0.1", 1),
                            {"X-Forwarded-For": "10.0.0.1, 203.0.113.7"})
        b = guard.client_ip(("127.0.0.1", 2),
                            {"X-Forwarded-For": "10.0.0.2, 203.0.113.7"})
        assert a == b == "203.0.113.7"

    def test_custom_client_ip_header_env(self, monkeypatch):
        monkeypatch.setenv(guard.TRUST_PROXY_ENV, "1")
        monkeypatch.setenv(guard.CLIENT_IP_HEADER_ENV, "CF-Connecting-IP")
        ip = guard.client_ip(("127.0.0.1", 12345),
                              {"CF-Connecting-IP": "198.51.100.5",
                               "X-Forwarded-For": "1.1.1.1"})
        assert ip == "198.51.100.5"


# ── Node-properties clamp (token-cost guard) ────────────────────────────────

class TestNodePropertiesCap:
    def test_non_dict_becomes_empty(self):
        assert guard.cap_properties("not a dict") == {}
        assert guard.cap_properties(None) == {}
        assert guard.cap_properties([1, 2, 3]) == {}

    def test_small_dict_passes_through_as_strings(self):
        out = guard.cap_properties({"danger": 5, "biome": "forest"})
        assert out == {"danger": "5", "biome": "forest"}

    def test_oversized_dict_is_bounded(self):
        # REGRESSION (P0): a giant node_properties blob renders into the
        # uncached system block and inflates token cost ~8x. The clamp must
        # bound both key count and total serialized size regardless of input.
        huge = {f"k{i}": "V" * 5000 for i in range(500)}
        out = guard.cap_properties(huge)
        assert len(out) <= guard._MAX_PROP_KEYS
        serialized = "; ".join(f"{k}={v}" for k, v in out.items())
        assert len(serialized) <= guard._MAX_PROPS_TOTAL + 200  # generous slack
        # A single monster value is also truncated.
        one = guard.cap_properties({"x": "Z" * 100000})
        assert len(next(iter(one.values()))) <= guard._MAX_PROP_VAL_LEN


# ── WebSocket connection cap ─────────────────────────────────────────────────

class TestConnectionLimiter:
    def test_per_ip_cap(self, monkeypatch):
        monkeypatch.setenv(guard.MAX_WS_PER_IP_ENV, "2")
        monkeypatch.setenv(guard.MAX_WS_TOTAL_ENV, "100")
        cl = guard.ConnectionLimiter()
        assert cl.acquire("1.2.3.4") is True
        assert cl.acquire("1.2.3.4") is True
        assert cl.acquire("1.2.3.4") is False   # 3rd from same IP denied
        assert cl.acquire("5.6.7.8") is True     # a different IP still fits

    def test_global_cap(self, monkeypatch):
        monkeypatch.setenv(guard.MAX_WS_TOTAL_ENV, "2")
        monkeypatch.setenv(guard.MAX_WS_PER_IP_ENV, "100")
        cl = guard.ConnectionLimiter()
        assert cl.acquire("a") is True
        assert cl.acquire("b") is True
        assert cl.acquire("c") is False          # global cap hit
        cl.release("a")
        assert cl.acquire("c") is True           # slot freed

    def test_release_below_zero_is_safe(self):
        cl = guard.ConnectionLimiter()
        cl.release("nobody")                      # no crash / negative counts
        assert cl.stats()["total"] == 0


# ── Static UI shell is ungated; data endpoints stay gated (P0) ──────────────

def _ws_upgrade(port: int, path: str, hold: bool = False):
    """Perform a raw WebSocket upgrade; return (status_code, socket_or_None).

    When `hold` is True and the upgrade succeeds (101), the open socket is
    returned so the caller can keep the connection (and its limiter slot)
    alive; otherwise the socket is closed before returning.
    """
    s = socket.create_connection(("127.0.0.1", port), timeout=5)
    wskey = base64.b64encode(os.urandom(16)).decode()
    req = (
        f"GET {path} HTTP/1.1\r\n"
        f"Host: 127.0.0.1:{port}\r\n"
        f"Upgrade: websocket\r\nConnection: Upgrade\r\n"
        f"Sec-WebSocket-Key: {wskey}\r\nSec-WebSocket-Version: 13\r\n\r\n"
    )
    s.sendall(req.encode())
    s.settimeout(5)
    line = s.recv(256).decode("latin-1", "replace")
    # Status line looks like "HTTP/1.0 101 Switching Protocols"
    try:
        code = int(line.split(" ", 2)[1])
    except (IndexError, ValueError):
        code = 0
    if code == 101 and hold:
        return code, s
    s.close()
    return code, None


def test_websocket_rejects_parallel_world_before_upgrade(srv, monkeypatch):
    monkeypatch.setenv(guard.CANONICAL_SEED_ENV, "42")
    _, port = srv
    code, _ = _ws_upgrade(port, "/ws?seed=43&name=Ada")
    assert code == 400
    assert not persistence.world_is_born(43)


class TestStaticAssetGate:
    """REGRESSION (P0-1): the static UI shell + assets must load WITHOUT the
    invite key so the browser can boot the SPA, which then forwards the key
    on data calls. Data endpoints must stay gated."""

    def test_client_shells_ungated_but_world_gated(self, srv):
        persistence.mint_invite_key("nw_gate", "Gatekeeper")
        _acknowledge_study("nw_gate")
        base, _ = srv
        # A fresh visitor can load the shell before presenting a credential.
        # /map, the retired explorer's address, opens the same shell.
        static = Path(__file__).resolve().parents[1] / "static"
        for route, shell in (("/", "app/index.html"), ("/app", "app/index.html"), ("/map", "app/index.html"),
                             ("/identity", "identity.html"), ("/journal", "journal.html"), ("/privacy", "privacy.html")):
            with urllib.request.urlopen(base + route) as response:
                assert response.status == 200 and response.geturl() == base + route
                assert response.headers.get_content_type() == "text/html"
                assert response.read() == (static / shell).read_bytes(), route
        for asset in ("account-page.js", "avatars.js", "identity.js", "journal.js", "contributions.js", "privacy.js", "account.css"):
            with urllib.request.urlopen(f"{base}/{asset}") as response:
                expected = "text/css" if asset.endswith(".css") else "application/javascript"
                assert response.headers.get_content_type() == expected
                assert "immutable" not in response.headers.get("Cache-Control", "")
                assert response.read() == (static / asset).read_bytes()
        for route in ("/profile", "/journal/data"):
            assert _get_status(base + route) == 403
        # But the data endpoint the SPA fetches is still gated.
        assert _get_status(f"{base}/world?seed=1&depth=3") == 403
        # ...and works once the key is forwarded (as the fixed SPA does).
        assert _get_status(f"{base}/world?seed=1&depth=3&key=nw_gate") == 200

    def test_is_public_asset_unit(self):
        from server.handlers import Handler
        assert Handler._is_public_asset("/")
        assert Handler._is_public_asset("/map")
        assert not Handler._is_public_asset("/map/places")
        assert Handler._is_public_asset("/app")
        assert Handler._is_public_asset("/app/assets/index-abc.js")
        assert not Handler._is_public_asset("/health")
        assert not Handler._is_public_asset("/participation")
        assert Handler._is_ungated_api("/health", "GET")
        assert Handler._is_ungated_api("/participation", "GET")
        assert Handler._is_ungated_api("/participation", "POST")
        assert Handler._is_ungated_api("/register", "POST")
        assert not Handler._is_ungated_api("/health", "POST")
        assert not Handler._is_ungated_api("/world", "GET")
        assert not Handler._is_public_asset("/explorer.js")
        assert Handler._is_public_asset("/d3.v7.min.js")
        assert Handler._is_public_asset("/favicon.ico")
        assert Handler._is_public_asset("/avatars.js")
        # Data / paid endpoints are never public.
        for p in ("/world", "/ws", "/agent", "/observe", "/puzzle",
                  "/puzzle/attempt", "/speak", "/image", "/agent/voice",
                  "/history", "/worlds"):
            assert not Handler._is_public_asset(p), p

    def test_vendored_d3_served_ungated(self, srv):
        # REGRESSION (P1-2): D3 must be served same-origin and ungated so the
        # invite default page never depends on the d3js.org CDN (a blocked /
        # offline CDN or an SRI mismatch used to brick the whole page).
        persistence.mint_invite_key("nw_gate", "Gatekeeper")
        base, _ = srv
        req = urllib.request.Request(f"{base}/d3.v7.min.js")
        with urllib.request.urlopen(req) as resp:
            assert resp.status == 200
            body = resp.read(80).decode("latin-1", "replace")
        # It is really D3 v7 (the UMD banner), not an error page.
        assert "d3js.org v7" in body

    def test_public_icons_and_avatar_art_are_images_with_replaceable_urls(self, srv):
        from persistence import participants

        persistence.mint_invite_key("nw_gate", "Gatekeeper")
        base, _ = srv
        app = Path(__file__).resolve().parents[1] / "static" / "app"

        def image(route, mime):
            with urllib.request.urlopen(base + route) as response:
                assert response.status == 200
                assert response.headers.get_content_type() == mime
                assert "immutable" not in response.headers.get("Cache-Control", "")
                assert response.headers["X-Content-Type-Options"] == "nosniff"
                return response.read()

        icon = image("/favicon.ico", "image/x-icon")
        assert icon == image("/app/favicon.ico", "image/x-icon") == (app / "favicon.ico").read_bytes()
        assert struct.unpack_from("<HHH", icon) == (0, 1, 3)
        assert {icon[6 + n * 16] for n in range(3)} == {16, 32, 48}
        avatars = {f"avatars/{avatar}.svg" for avatar in participants.AVATARS}
        assert avatars == {path.relative_to(app).as_posix() for path in (app / "avatars").glob("*.svg")}
        for asset in sorted(avatars | {"favicon.svg"}):
            body = image(f"/app/{asset}", "image/svg+xml")
            assert body == (app / asset).read_bytes()
            root = ElementTree.fromstring(body)
            assert root.tag == "{http://www.w3.org/2000/svg}svg" and len(root)
        assert _get_status(f"{base}/app/avatars/missing.svg") == 404


class TestWebSocketGate:
    def test_ws_gated_without_key(self, srv):
        # REGRESSION: the WebSocket upgrade must be invite-gated like REST.
        persistence.mint_invite_key("nw_gate", "Gatekeeper")
        _, port = srv
        code, _ = _ws_upgrade(port, "/ws?seed=42&name=A")
        assert code == 403

    def test_ws_accepts_forwarded_key(self, srv):
        persistence.mint_invite_key("nw_gate", "Gatekeeper")
        _acknowledge_study("nw_gate")
        _, port = srv
        code, sock = _ws_upgrade(port, "/ws?seed=42&name=A&key=nw_gate", hold=True)
        assert code == 101
        if sock:
            sock.close()

    def test_ws_connection_cap_rejects_overflow(self, srv, monkeypatch):
        # REGRESSION (P1-2): concurrent WS connections are capped; the
        # (cap+1)th upgrade is rejected with 503 instead of spawning an
        # unbounded thread.
        monkeypatch.setenv(guard.MAX_WS_TOTAL_ENV, "1")
        monkeypatch.setenv(guard.MAX_WS_PER_IP_ENV, "50")
        guard.WS_LIMITER.reset()
        _, port = srv
        held = []
        try:
            code1, s1 = _ws_upgrade(port, "/ws?seed=42&name=A", hold=True)
            assert code1 == 101
            held.append(s1)
            # Second connection while the first is held → over the cap.
            code2, _ = _ws_upgrade(port, "/ws?seed=42&name=B")
            assert code2 == 503
        finally:
            for s in held:
                if s:
                    s.close()


# ── Read-side rate limiting (2026-07-18 evaluation rec 3) ───────────────────

class TestReadRateLimit:
    """The expensive GETs get their own, looser per-IP limiter.

    /world rebuilds and serializes the canonical tree per hit and /agent
    runs an FSM traversal — neither costs API budget, so the cost caps
    never bound them; before READ_RATE_LIMITER they were the one
    unthrottled way to pin the beta VM's CPU.
    """

    def test_expensive_get_is_limited(self, srv, monkeypatch):
        monkeypatch.setenv(guard.READ_RATE_LIMIT_ENV, "2")
        base, _ = srv
        assert _get_status(f"{base}/history?seed=42") == 200
        assert _get_status(f"{base}/history?seed=42") == 200
        assert _get_status(f"{base}/history?seed=42") == 429

    def test_evidence_is_limited_before_opening_a_question(self, srv, monkeypatch):
        from multiverse import store
        from persistence import puzzle_content
        from urllib.parse import urlencode

        monkeypatch.setenv(guard.READ_RATE_LIMIT_ENV, "1")
        base, _ = srv
        node = store.root_name(382)
        query = urlencode({"seed": 382, "node_name": node})
        assert _get_status(f"{base}/history?seed=382") == 200
        assert _get_status(f"{base}/puzzle/evidence?{query}") == 429
        assert puzzle_content.read(382, node, 0) is None
        guard.READ_RATE_LIMITER.reset()
        assert _get_status(f"{base}/puzzle/evidence?{query}") == 200
        assert puzzle_content.read(382, node, 0) is not None
        assert _get_status(f"{base}/puzzle/evidence?{query}") == 429

    def test_api_reads_are_protected_by_default(self, srv, monkeypatch):
        monkeypatch.setenv(guard.READ_RATE_LIMIT_ENV, "1")
        base, _ = srv
        assert _get_status(f"{base}/future-api") == 404
        # New data routes inherit protection without joining an allow-list.
        for path in ("/world", "/node", "/agent", "/observe", "/puzzle",
                     "/puzzle/evidence", "/chronicle", "/history", "/wayback",
                     "/me", "/profile", "/journal/data", "/situation", "/future-api"):
            assert _get_status(base + path) == 429, path

    def test_control_reads_assets_and_socket_keep_their_own_policy(self, srv, monkeypatch):
        monkeypatch.setenv(guard.READ_RATE_LIMIT_ENV, "1")
        base, port = srv
        assert _get_status(f"{base}/history?seed=42") == 200
        for path in ("/health", "/", "/app", "/map", "/journal", "/journal.js",
                     "/clientlogic.js", "/position", "/worlds"):
            assert _get_status(base + path) == 200, path
        code, sock = _ws_upgrade(port, "/ws?seed=42&name=ReadQuota", hold=True)
        try:
            assert code == 101
        finally:
            if sock:
                sock.close()

    def test_deny_line_stays_in_fiction(self, srv, monkeypatch):
        monkeypatch.setenv(guard.READ_RATE_LIMIT_ENV, "1")
        base, _ = srv
        _get_status(f"{base}/history?seed=42")
        try:
            urllib.request.urlopen(f"{base}/history?seed=42")
        except urllib.error.HTTPError as exc:
            assert exc.code == 429
            body = json.loads(exc.read())
            # The explorer renders this text verbatim in its panels, so the
            # deny must arrive as the world's voice, not ops-speak.
            assert body["error"]
            assert "rate" not in body["error"].lower()
            assert "slow down" not in body["error"].lower()
        else:
            pytest.fail("expected 429 after exceeding the read limit")

    def test_static_shell_and_health_are_never_read_limited(self, srv,
                                                            monkeypatch):
        monkeypatch.setenv(guard.READ_RATE_LIMIT_ENV, "1")
        base, _ = srv
        _get_status(f"{base}/history?seed=42")   # burn the read quota
        assert _get_status(f"{base}/health") == 200
        assert _get_status(f"{base}/") == 200

    def test_read_limiter_is_independent_of_post_limiter(self, srv,
                                                         monkeypatch):
        # Burning the POST quota must not 429 a read, and vice versa.
        monkeypatch.setenv(guard.RATE_LIMIT_ENV, "1")
        monkeypatch.setenv(guard.DISABLE_AI_ENV, "1")
        base, _ = srv
        _post(f"{base}/speak", {"node_name": "X", "message": "hi"})
        assert _get_status(f"{base}/history?seed=42") == 200


class TestAgentMaxNodesClamp:
    def test_huge_max_nodes_is_clamped(self, srv):
        # An unbounded client value bought arbitrary server CPU with one
        # request; the walk is now capped at 500 visits regardless of ask.
        base, _ = srv
        data = _get_json(
            f"{base}/agent?seed=42&max_nodes=999999")
        assert data["nodes_visited"] <= 500

    def test_nonpositive_max_nodes_still_answers(self, srv):
        base, _ = srv
        data = _get_json(f"{base}/agent?seed=42&max_nodes=-5")
        assert data["nodes_visited"] >= 0


class TestBodyShapeRobustness:
    """Malformed-but-valid JSON must be the client's 400, never our 500."""

    def test_json_array_body_is_400_not_500(self, srv):
        # json.loads(b"[1,2]") succeeds, and body.get() would AttributeError
        # into the catch-all 500 without the isinstance guard.
        base, _ = srv
        req = urllib.request.Request(
            f"{base}/speak", data=b"[1, 2, 3]",
            headers={"Content-Type": "application/json"})
        try:
            urllib.request.urlopen(req)
        except urllib.error.HTTPError as exc:
            assert exc.code == 400
        else:
            pytest.fail("expected 400 for a JSON array body")

    def test_numeric_answer_is_a_guess_not_a_500(self, srv):
        # {"answer": 7} is a legitimate attempt at a sequence puzzle.
        from multiverse.generator import generate_node_hierarchy
        base, _ = srv
        real_node = generate_node_hierarchy(seed=42, max_depth=1).name
        data, status = _post(f"{base}/puzzle/attempt",
                             {"node_name": real_node, "seed": 42, "answer": 7})
        assert status == 200
        assert "result" in data

    def _attempt(self, base, body):
        try:
            data, status = _post(f"{base}/puzzle/attempt", body)
        except urllib.error.HTTPError as exc:
            status = exc.code
            data = json.loads(exc.read())
        assert status < 500, (body.get("node_name", "<omitted>"), status, data)
        return data, status

    def test_unknown_node_name_cannot_reset_or_solve_the_root(self, srv, monkeypatch):
        # A name that is not a node used to be the puzzle session key. After
        # the root hit its last wrong guess, ghost-1 started again at attempt
        # 1, and a correct answer under ghost-3 wrote PUZZLE_SOLVED on the
        # root. Those names are a 404 before the screen and the chronicle.
        from multiverse import store
        from puzzles.engine import build_puzzle
        from server import moderation

        screens = []
        real = moderation.public_excerpt

        def recording(text, **kwargs):
            screens.append(text)
            return real(text, **kwargs)

        monkeypatch.setattr(moderation, "public_excerpt", recording)
        monkeypatch.setenv(guard.RATE_LIMIT_ENV, "200")
        base, _ = srv
        seed = 77
        root = store.world_tree(seed=seed, max_depth=1)
        puzzle = build_puzzle(root)
        body = {"seed": seed, "depth": 1, "answer": "no", "puzzle_name": puzzle.name}

        first, status = self._attempt(base, {**body, "node_name": root.name})
        assert status == 200 and first["attempt"] == 1 and first["correct"] is False
        assert len(screens) == 1

        ghosts = (
            "ghost-1", "ghost-2", "['x']", True, 7, 2.5, ["x"], {"a": 1},
        )
        for name in ghosts:
            before = len(screens)
            data, status = self._attempt(base, {**body, "node_name": name})
            assert status == 404, (name, status, data)
            assert data["error"] == "no such place in this world"
            assert len(screens) == before
        for name in ("ghost-3", "ghost-4"):
            data, status = self._attempt(
                base, {**body, "node_name": name, "answer": puzzle.answer})
            assert status == 404 and data["error"] == "no such place in this world"

        def kinds(node):
            return [row["type"] for row in persistence.get_node_history(seed, node, 50)]

        assert kinds(root.name).count("PUZZLE_ATTEMPT") == 1
        assert "PUZZLE_SOLVED" not in kinds(root.name)
        assert "PUZZLE_FAILED" not in kinds(root.name)
        for name in ("ghost-1", "ghost-2", "ghost-3", "ghost-4", "['x']", "True", "7"):
            assert kinds(name) == [], name

        # The real counter did not restart, and a ghost between guesses
        # cannot open a new limit.
        seen = 1
        result = first
        while result["result"] != "FAILED":
            data, status = self._attempt(base, {**body, "node_name": f"ghost-{seen}"})
            assert status == 404
            result, status = self._attempt(base, {**body, "node_name": root.name})
            assert status == 200
            seen += 1
            assert result["attempt"] == seen
            assert seen <= puzzle.max_attempts
        assert result["attempt"] == puzzle.max_attempts
        assert kinds(root.name).count("PUZZLE_ATTEMPT") == puzzle.max_attempts
        assert kinds(root.name).count("PUZZLE_SOLVED") == 0
        assert kinds(root.name).count("PUZZLE_FAILED") == 1
        assert persistence.get_node_history(seed, "ghost-1", 50) == []

    def test_non_string_places_404_with_no_rows_and_no_screen(self, srv, monkeypatch):
        # ['x'], {'a': 1}, True and 7 coerce to names the world was not
        # born with. Each is a 404 before the screen, and nothing is written.
        from server import moderation

        screens = []
        real = moderation.screen

        def recording(text, **kwargs):
            screens.append((text, kwargs.get("surface")))
            return real(text, **kwargs)

        monkeypatch.setattr(moderation, "screen", recording)
        monkeypatch.setenv(guard.RATE_LIMIT_ENV, "200")
        base, _ = srv
        seed = 79
        for node_name in (["x"], {"a": 1}, True, 7):
            data, status = self._attempt(base, {
                "seed": seed, "depth": 1, "node_name": node_name, "answer": "no",
            })
            assert status == 404 and data["error"] == "no such place in this world", (
                node_name, status, data)
            assert persistence.get_node_history(seed, str(node_name), 50) == [], node_name
        assert screens == []
        assert persistence.get_chronicle(seed)["total"] == 0

    def test_empty_node_name_attempts_the_root_and_other_non_strings_are_404(self, srv, monkeypatch):
        from multiverse import store
        monkeypatch.setenv(guard.RATE_LIMIT_ENV, "200")
        base, _ = srv
        seed = 78
        root = store.world_tree(seed=seed, max_depth=1)
        # Omitted, empty, and values that coerce to "" stay the root.
        root_names = [None, False, 0, [], {}, ""]
        for index, node_name in enumerate(root_names, start=1):
            body = {"seed": seed, "depth": 1, "answer": "no"}
            if node_name is not None or index == 1:
                body["node_name"] = node_name
            data, status = self._attempt(base, body)
            assert status == 200 and data["attempt"] == index, (node_name, status, data)
            assert data["correct"] is False
        omitted, status = self._attempt(
            base, {"seed": seed, "depth": 1, "answer": "no"})
        assert status == 200 and omitted["attempt"] == len(root_names) + 1
        # A non-string that becomes a non-empty name is not the root.
        for node_name in (True, 1, 7, 2.5, ["x"], {"a": 1}):
            data, status = self._attempt(
                base, {"seed": seed, "depth": 1, "node_name": node_name, "answer": "no"})
            assert status == 404 and data["error"] == "no such place in this world", (
                node_name, status, data)
        rows = [row["type"] for row in persistence.get_node_history(seed, root.name, 50)]
        assert rows.count("PUZZLE_ATTEMPT") == len(root_names) + 1
        assert "PUZZLE_SOLVED" not in rows
        for name in ("True", "1", "7", "2.5", "['x']"):
            assert persistence.get_node_history(seed, name, 50) == []

    def test_puzzle_read_and_attempt_agree_on_unknown_and_deeper_places(self, srv, monkeypatch):
        # GET /puzzle used to answer any unknown name with the root's
        # question while POST /puzzle/attempt refused it, so a client could
        # read a question it could never answer. Both routes now resolve
        # the place the same way, and existence is the store's answer, not
        # a function of the depth one client happened to load.
        from multiverse import store
        monkeypatch.setenv(guard.RATE_LIMIT_ENV, "200")
        base, _ = srv
        seed = 77
        root = store.world_tree(seed=seed, max_depth=3)
        deep = root.children[0].children[0]  # three path digits: below a depth-1 view

        def get(path):
            try:
                with urllib.request.urlopen(f"{base}{path}") as resp:
                    return json.loads(resp.read()), resp.status
            except urllib.error.HTTPError as exc:
                return json.loads(exc.read()), exc.code

        quote = urllib.parse.quote
        for name in ("ghost-1", "True", "['x']", "Forged-11"):
            data, status = get(f"/puzzle?seed={seed}&depth=1&node_name={quote(name)}")
            assert status == 404 and data["error"] == "no such place in this world", (name, data)
        # A real place below the loaded depth is still that place, on both routes.
        shallow, status = get(f"/puzzle?seed={seed}&depth=1&node_name={quote(deep.name)}")
        assert status == 200 and shallow["found"] is True, shallow
        full, status = get(f"/puzzle?seed={seed}&depth=3&node_name={quote(deep.name)}")
        assert status == 200 and full["found"] is True
        assert (shallow["name"], shallow["prompt"]) == (full["name"], full["prompt"])
        root_view, _ = get(f"/puzzle?seed={seed}&depth=1&node_name={quote(root.name)}")
        assert root_view["prompt"] != shallow["prompt"]
        data, status = self._attempt(base, {
            "seed": seed, "depth": 1, "node_name": deep.name, "answer": "no",
            "puzzle_name": full["name"]})
        assert status == 200 and data["attempt"] == 1 and data["correct"] is False, data
        deep_rows = [row["type"] for row in persistence.get_node_history(seed, deep.name, 50)]
        assert deep_rows.count("PUZZLE_ATTEMPT") == 1
        root_rows = [row["type"] for row in persistence.get_node_history(seed, root.name, 50)]
        assert "PUZZLE_ATTEMPT" not in root_rows

    def test_every_level_queues_the_same_ring_at_every_depth(self, srv, monkeypatch):
        # A place at the bottom of the loaded view has no children. Hops
        # were then 3, 1, 3 across depth 1 / own depth / 11 for Galaxy
        # through Atom, 5, 1, 5 for a Universe with four galaxies, and
        # 0, 0, 3-4 for the root. The frontend's first load is depth 6,
        # which is a Region's own depth. Constellation blocks were missing
        # on that cut.
        from multiverse import store
        from multiverse.generator import LEVELS
        from puzzles.engine import build_puzzle
        from server import rooms as rooms_mod

        monkeypatch.setenv(guard.RATE_LIMIT_ENV, "500")
        monkeypatch.setenv("NESTED_WORLDS_HOP_DELAY", "0")
        base, _ = srv
        seed = 81
        full = store.world_tree(seed=seed, max_depth=11)
        by_level = {}

        def walk(node):
            by_level.setdefault(node.level, node)
            for child in node.children:
                walk(child)

        walk(full)
        assert list(by_level) == LEVELS
        # An empty name is the root as well as the root's own name.
        places = [(level, by_level[level], False) for level in LEVELS]
        places.append(("Multiverse", full, True))

        def ring(node):
            hops = []
            if node.parent is not None:
                hops.append((node.parent.name, "up"))
            hops.extend((child.name, "down") for child in node.children)
            return sorted(hops)

        def queued():
            ids = persistence.due_work("causal_queue", 64, world_seed=seed)
            rows = [persistence.inspect_work("causal_queue", work_id) for work_id in ids]
            return sorted((row["node_name"], row["direction"]) for row in rows)

        def wipe():
            rooms_mod.clear_rooms()
            with persistence._connect() as conn:
                conn.execute("DELETE FROM causal_queue WHERE world_seed = ?", (seed,))
                conn.execute("DELETE FROM world_mutations WHERE world_seed = ?", (seed,))
                conn.execute(
                    "DELETE FROM node_runtime_state WHERE world_seed = ?", (seed,))
                conn.execute(
                    "DELETE FROM node_property_cache_meta WHERE world_seed = ?", (seed,))

        def get(path):
            with urllib.request.urlopen(f"{base}{path}") as resp:
                return json.loads(resp.read()), resp.status

        quote = urllib.parse.quote
        constellation_of = {"Galaxy": "systems", "Region": "rooms"}
        for level, node, empty_name in places:
            own = len(node.address)
            depths = sorted({1, own, 11})
            hops = []
            blocks = []
            for depth in depths:
                wipe()
                name = "" if empty_name else node.name
                query = f"/puzzle?seed={seed}&depth={depth}"
                if name:
                    query += f"&node_name={quote(name)}"
                payload, status = get(query)
                assert status == 200 and payload["found"] is True, (level, depth, payload)
                if level in constellation_of:
                    block = payload["constellation"]
                    assert block["total"] == len(node.children)
                    assert block["of"] == constellation_of[level]
                    assert block["solved"] == 0
                    assert block["complete"] is False
                else:
                    block = None
                    assert "constellation" not in payload
                blocks.append(block)
                body = {
                    "seed": seed, "depth": depth,
                    "answer": build_puzzle(node).answer, "player_name": "Ada",
                }
                if not empty_name:
                    body["node_name"] = node.name
                data, status = self._attempt(base, body)
                assert status == 200 and data["correct"] is True, (level, depth, data)
                got = queued()
                assert got == ring(node), (level, depth, len(got), len(ring(node)), got)
                assert persistence.pending_causal_hops(seed) == len(got)
                hops.append(got)
            assert hops == [hops[0]] * len(hops), level
            assert blocks == [blocks[0]] * len(blocks), level
