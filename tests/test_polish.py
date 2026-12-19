"""Player-facing polish: the guide page, the client-error sink, and the
ambient-sound module's serving contract.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import urllib.error
import urllib.request

import pytest

import persistence


@pytest.fixture()
def srv():
    from server import _Handler, _ThreadedServer
    server = _ThreadedServer(("127.0.0.1", 0), _Handler)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{port}"
    server.shutdown()


class TestGuidePage:
    def test_guide_serves_the_how_to_play_page(self, srv):
        with urllib.request.urlopen(f"{srv}/guide") as resp:
            body = resp.read().decode()
        assert resp.status == 200
        assert "How to Play" in body
        assert "attune" in body and "observe" in body  # the 11 verbs table

    def test_guide_explains_first_steps_and_place_memory(self, srv):
        with urllib.request.urlopen(f"{srv}/guide") as resp:
            guide = " ".join(resp.read().decode().split())
        intro = guide.split("<h2>", 1)[0]
        assert "If there's no puzzle here, follow a passage" in intro
        assert "without using an attempt" in intro
        assert "digits beside <b>⌖</b>" in intro
        assert "a place can remember your recent conversations" in guide

    def test_guide_distinguishes_recipient_controls_and_shared_chat(self, srv):
        with urllib.request.urlopen(f"{srv}/guide") as resp:
            guide = " ".join(resp.read().decode().split())
        # Check which task each control is described as doing, regardless
        # of line wrapping or emphasis in the served instructions.
        guide = re.sub(r"</?b>", "", guide)
        speak = guide.split("Choose who to speak to</h2>", 1)[1].split("<h2", 1)[0]
        assert "Speaking to this place has a Change button" in speak
        assert "This place to switch back" in speak
        assert "more than eight travelers, use Find a traveler to filter by name or role" in speak
        assert "Tab to move through the choices" in speak
        assert "Enter to select one" in speak
        assert "Escape to close the list without changing your selection" in speak
        safety = guide.split("You are not alone</h2>", 1)[1].split("<h2", 1)[0]
        assert "Travelers &amp; chat, open More" in safety
        assert "Block hides their live chat and presence" in safety
        assert "same More menu, Report opens a form" in safety
        assert "recent events in History &amp; journal and choose Report beside it." in safety
        assert "If the message has a More menu, open it to find Report." in safety
        assert "Send report or Cancel" in safety

    def test_guide_ideas_link_leads_to_the_named_form(self, srv):
        with urllib.request.urlopen(f"{srv}/guide") as resp:
            guide = resp.read().decode()
        feedback = guide.split('id="feedback"', 1)[1]
        assert "<b>Sound &amp; help</b>" in feedback
        assert "<b>Ideas</b>" in feedback
        link = re.search(r'<a href="(/ideas)"[^>]*>Ideas board ↗</a>', feedback)
        assert link
        with urllib.request.urlopen(srv + link.group(1)) as resp:
            board = resp.read().decode()
        heading = re.search(r'<h2 id="share-title">([^<]+)</h2>', board)
        assert heading and f"<b>{heading.group(1)}</b>" in feedback

    def test_guide_is_ungated_like_the_ui_shell(self, srv):
        # The guide is onboarding material — a prospective tester follows the
        # link before they have a key. Minting a key activates the gate.
        persistence.mint_invite_key("nw_gate", "Gatekeeper")
        with urllib.request.urlopen(f"{srv}/guide") as resp:
            assert resp.status == 200


def _client_log_lines(caplog, timeout=2.0):
    """The handler thread logs after responding — poll briefly (same race
    as the access-log E2E tests)."""
    import time
    deadline = time.monotonic() + timeout
    while True:
        lines = [r.getMessage() for r in caplog.records
                 if r.name == "nested_worlds.client"]
        if lines or time.monotonic() > deadline:
            return lines
        time.sleep(0.01)


class TestClientErrorSink:
    def _post(self, srv, body):
        req = urllib.request.Request(
            f"{srv}/client-error", data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json"})
        return urllib.request.urlopen(req)

    def test_browser_error_lands_in_the_server_log(self, srv, caplog):
        with caplog.at_level(logging.WARNING, logger="nested_worlds.client"):
            with self._post(srv, {"message": "TypeError: x is undefined",
                                  "source": "app.js:120"}) as resp:
                assert json.loads(resp.read()) == {"ok": True}
            lines = _client_log_lines(caplog)
        assert any("TypeError: x is undefined" in ln for ln in lines)

    def test_oversized_fields_are_truncated_not_rejected(self, srv, caplog):
        with caplog.at_level(logging.WARNING, logger="nested_worlds.client"):
            with self._post(srv, {"message": "x" * 5000,
                                  "stack": "y" * 5000}) as resp:
                assert resp.status == 200
            lines = _client_log_lines(caplog)
        logged = next(ln for ln in lines if "client error" in ln)
        assert len(logged) < 2200  # 512 msg + 1024 stack + framing

    def test_empty_message_is_a_silent_ok(self, srv, caplog):
        with caplog.at_level(logging.WARNING, logger="nested_worlds.client"):
            with self._post(srv, {}) as resp:
                assert resp.status == 200
            lines = _client_log_lines(caplog, timeout=0.3)
        assert not [ln for ln in lines if "client error" in ln]

    def test_client_error_is_rate_limited(self):
        from server.handlers import _RATE_LIMITED_PATHS
        assert "/client-error" in _RATE_LIMITED_PATHS


class TestScoreServing:
    def test_score_module_is_served_and_the_old_hum_is_gone(self, srv):
        with urllib.request.urlopen(f"{srv}/score.js") as resp:
            body = resp.read().decode()
        assert resp.status == 200
        assert "javascript" in resp.headers["Content-Type"]
        assert "NodeAmbience" in body
        # Determinism contract, same as the art module.
        assert "Math.random" not in body
        assert "Date.now" not in body
        assert "performance.now" not in body
        # nodesound.js was replaced by score.js; nothing serves it any more.
        with pytest.raises(urllib.error.HTTPError) as gone:
            urllib.request.urlopen(f"{srv}/nodesound.js")
        assert gone.value.code == 404


class TestSharedClientLogicServing:
    def test_canonical_client_rules_are_served(self, srv):
        with urllib.request.urlopen(f"{srv}/clientlogic.js") as resp:
            body = resp.read().decode()
        assert resp.status == 200
        assert "javascript" in resp.headers["Content-Type"]
        assert "EnfoldedClient" in body
        assert "passageBadges" in body
        assert "mutationLine" in body
