"""`python main.py speak` records a known actor in the hosted canonical world.

`play` has refused nameless sessions since ADR-004 §7 (no anonymous
gameplay); `speak` wrote its PLAYER_SPEAK row with no player at all. Into
the hosted world it now needs `--name`, refused by the same checks as `play`,
and records the row under that name and actor identity. Local multi-world
mode, the operator terminal, may stay nameless.
"""
from __future__ import annotations

import json
import threading
from urllib.parse import quote

import pytest

import main
import persistence
from multiverse import store
from server import _Handler, _ThreadedServer, moderation
from tests.test_agent_identities import _request
from tests.test_moderation import _SLUR
from tests.test_name_key import _mint_cli

HOSTED = 382


@pytest.fixture()
def voice(monkeypatch):
    import consciousness
    spoken = []
    monkeypatch.setattr(consciousness, "speak",
                        lambda *a, **k: spoken.append(a[1]) or "the place answers")
    monkeypatch.setenv(moderation.DISABLE_MODERATION_ENV, "0")
    return spoken


def _speak(argv):
    args = main.build_parser().parse_args(["speak", *argv])
    args.func(args)


def _speak_rows(seed):
    persistence.init_db()
    with persistence._connect() as conn:
        return conn.execute(
            "SELECT player_name, actor_identity, data FROM world_mutations "
            "WHERE world_seed = ? AND mutation_type = 'PLAYER_SPEAK'",
            (seed,)).fetchall()


class _PlayArgs:
    depth = 1

    def __init__(self, name, seed):
        self.name, self.seed = name, seed


def test_speak_into_the_hosted_world_records_the_named_actor(monkeypatch, voice):
    monkeypatch.setenv("NESTED_WORLDS_CANONICAL_SEED", str(HOSTED))
    _speak(["--seed", str(HOSTED), "--name", "  Bea ", "--message", "hello, old light"])
    assert voice == ["hello, old light"]
    (row,) = _speak_rows(HOSTED)
    player, actor, data = row
    assert (player, actor) == ("Bea", "Bea")
    assert '"identity": "Bea"' in data
    # The trace reads back under that name, so redaction by actor finds it.
    history = persistence.get_node_history(HOSTED, store.root_name(HOSTED), 50)
    assert [h["player"] for h in history if h["type"] == "PLAYER_SPEAK"] == ["Bea"]


def test_nameless_speech_into_the_hosted_world_is_refused(monkeypatch, voice):
    monkeypatch.setenv("NESTED_WORLDS_CANONICAL_SEED", str(HOSTED))
    for argv in ([], ["--name", "   "]):
        with pytest.raises(SystemExit) as exc:
            _speak(["--seed", str(HOSTED), *argv, "--message", "who goes there"])
        assert str(exc.value) == "A player name is required — pass --name <you>."
    assert voice == []
    assert _speak_rows(HOSTED) == []


def test_speak_refuses_every_name_play_refuses_in_the_hosted_world(monkeypatch, voice):
    """Each refusal is play's own, word for word: one check, two commands."""
    started = []
    monkeypatch.setattr("interface.run_session", lambda **kwargs: started.append(kwargs))
    monkeypatch.setenv("NESTED_WORLDS_CANONICAL_SEED", str(HOSTED))
    _mint_cli("\u00c9lodie")
    _mint_cli("Zo\u00eb")
    (zoe,) = [r for r in persistence.list_invite_keys() if r["name"] == "Zo\u00eb"]
    assert persistence.revoke_invite_key(zoe["key"][:16])
    refused = {
        "Scout": "reserved world name",                    # an agent of the world
        "\u00e9lodie": "registered player's name",         # registered, other case
        "ZOE\u0308": "registered player's name",           # revoked, still taken
        "Ada\u200b": "visible text",                       # invisible character
        _SLUR: "choose another",                           # name_refusal declines
    }
    for name, reason in refused.items():
        with pytest.raises(SystemExit) as spoke:
            _speak(["--seed", str(HOSTED), "--name", name, "--message", "hello"])
        with pytest.raises(SystemExit) as played:
            main.cmd_play(_PlayArgs(name, HOSTED))
        assert reason in str(spoke.value), ascii(name)
        assert str(spoke.value) == str(played.value), ascii(name)
    assert voice == [] and started == []
    assert _speak_rows(HOSTED) == []


def test_local_multi_world_speech_may_stay_nameless(monkeypatch, voice):
    monkeypatch.setenv("NESTED_WORLDS_CANONICAL_SEED", "")
    _speak(["--seed", "42", "--message", "hello from the terminal"])
    assert voice == ["hello from the terminal"]
    assert [tuple(r[:2]) for r in _speak_rows(42)] == [(None, None)]
    # A name given locally still meets play's local checks...
    with pytest.raises(SystemExit, match="reserved world name"):
        _speak(["--seed", "42", "--name", "Scout", "--message", "hello"])
    # ...and is recorded, but the hosted-world screens do not apply.
    _speak(["--seed", "42", "--name", _SLUR, "--message", "a second line"])
    assert [tuple(r[:2]) for r in _speak_rows(42)][-1] == (_SLUR, _SLUR)
    assert voice == ["hello from the terminal", "a second line"]


def test_a_seed_other_than_the_hosted_one_is_local(monkeypatch, voice):
    monkeypatch.setenv("NESTED_WORLDS_CANONICAL_SEED", str(HOSTED))
    _speak(["--seed", "7", "--message", "elsewhere"])
    assert voice == ["elsewhere"]
    assert [tuple(r[:2]) for r in _speak_rows(7)] == [(None, None)]


def test_a_named_line_the_screen_cannot_judge_is_held_not_recorded(
        monkeypatch, voice, capsys):
    """The name passes; the line itself is then screened as before."""
    monkeypatch.setenv("NESTED_WORLDS_CANONICAL_SEED", str(HOSTED))
    seen = []

    def busy(text, **kwargs):
        seen.append(text)
        return moderation.Verdict(allowed=False, tier="busy", outcome="busy")
    monkeypatch.setattr(moderation, "screen", busy)
    _speak(["--seed", str(HOSTED), "--name", "Bea", "--message", "a held line"])
    assert seen == ["a held line"]
    assert moderation.HOLD_LINE in capsys.readouterr().out
    assert voice == []
    assert _speak_rows(HOSTED) == []


@pytest.fixture()
def open_srv():
    """A real server; the invite gate stays open (no key is minted)."""
    server = _ThreadedServer(("127.0.0.1", 0), _Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield server.server_address[1]
    server.shutdown()
    server.server_close()
    thread.join(5)


@pytest.mark.parametrize("name", ["3f9a0c1b2d4e5f60", "3F9A0C1B2D4E5F60"])
def test_a_name_shaped_like_a_credential_identity_is_refused_in_the_hosted_world(
        monkeypatch, voice, name):
    """A CLI name is stored where credential identities are: as actor_identity
    and data.identity. A 16-hex name could be a real player's identity, and
    their next /speak would read this session's words as their own turn."""
    started = []
    monkeypatch.setattr("interface.run_session", lambda **kwargs: started.append(kwargs))
    monkeypatch.setenv("NESTED_WORLDS_CANONICAL_SEED", str(HOSTED))
    with pytest.raises(SystemExit) as spoke:
        _speak(["--seed", str(HOSTED), "--name", name, "--message", "hello"])
    with pytest.raises(SystemExit) as played:
        main.cmd_play(_PlayArgs(name, HOSTED))
    assert "form of a player's credential identity" in str(spoke.value)
    assert str(spoke.value) == str(played.value)
    assert voice == [] and started == [] and _speak_rows(HOSTED) == []
    # Fifteen or seventeen characters is an ordinary name.
    for ordinary in (name[:15], name + "a"):
        _speak(["--seed", str(HOSTED), "--name", ordinary, "--message", "hi"])
    assert [r[0] for r in _speak_rows(HOSTED)] == [name[:15], name + "a"]


def test_a_name_registered_while_the_voice_answers_is_not_recorded(monkeypatch, capsys):
    """The name passed the early check; a player registered it during the
    voice call. The row is not written under their name."""
    import consciousness
    monkeypatch.setenv(moderation.DISABLE_MODERATION_ENV, "0")
    monkeypatch.setenv("NESTED_WORLDS_CANONICAL_SEED", str(HOSTED))

    def voice_while_bea_registers(*args, **kwargs):
        _mint_cli("Bea")
        return "the place answers"
    monkeypatch.setattr(consciousness, "speak", voice_while_bea_registers)
    with pytest.raises(SystemExit) as exc:
        _speak(["--seed", str(HOSTED), "--name", "bea", "--message", "hello"])
    assert str(exc.value) == ("'bea' is a registered player's name — choose another "
                              "with --name. (Nothing was recorded.)")
    assert _speak_rows(HOSTED) == []
    # The unrecorded reply is not shown as if the exchange had happened.
    assert "the place answers" not in capsys.readouterr().out


def test_a_recorded_reply_is_printed(monkeypatch, voice, capsys):
    monkeypatch.setenv("NESTED_WORLDS_CANONICAL_SEED", str(HOSTED))
    _speak(["--seed", str(HOSTED), "--name", "Bea", "--message", "hello"])
    assert "the place answers" in capsys.readouterr().out
    assert len(_speak_rows(HOSTED)) == 1


def test_a_scrubbed_name_leaves_public_history_but_stays_stored(
        monkeypatch, voice, open_srv, capsys):
    monkeypatch.setenv("NESTED_WORLDS_CANONICAL_SEED", str(HOSTED))
    _speak(["--seed", str(HOSTED), "--name", "Rudename", "--message", "hello"])
    root = store.root_name(HOSTED)
    (row,) = [h for h in persistence.get_node_history(HOSTED, root, 50)
              if h["type"] == "PLAYER_SPEAK"]

    def public():
        node = _request(open_srv, f"/history?seed={HOSTED}&node_name={quote(root)}")
        world = _request(open_srv, f"/history?seed={HOSTED}")
        chronicle = _request(open_srv, f"/chronicle?seed={HOSTED}&limit=200")
        assert node[0] == world[0] == chronicle[0] == 200
        return [json.dumps(entry) for entry in
                (*node[1]["mutations"], *world[1]["mutations"],
                 *chronicle[1]["entries"]) if entry["id"] == row["id"]]

    before = public()
    assert len(before) == 3 and all("Rudename" in entry for entry in before)
    args = main.build_parser().parse_args(
        ["redact", "--id", str(row["id"]), "--scrub-name", "--yes"])
    args.func(args)
    capsys.readouterr()
    after = public()
    assert len(after) == 3, after
    assert not any("Rudename" in entry for entry in after), after
    # Accountability survives: the stored actor identity and data are kept.
    stored = _speak_rows(HOSTED)
    assert [(r[0], r[1]) for r in stored] == [(None, "Rudename")]
    assert '"identity": "Rudename"' in stored[0][2]


def test_with_moderation_off_the_hosted_world_says_names_cannot_be_checked(
        monkeypatch, voice):
    """Not registration's "choose another": no other name would pass either."""
    started = []
    monkeypatch.setattr("interface.run_session", lambda **kwargs: started.append(kwargs))
    monkeypatch.setenv("NESTED_WORLDS_CANONICAL_SEED", str(HOSTED))
    monkeypatch.setenv(moderation.DISABLE_MODERATION_ENV, "1")
    for name in ("Bea", "Wren"):
        with pytest.raises(SystemExit) as spoke:
            _speak(["--seed", str(HOSTED), "--name", name, "--message", "hello"])
        with pytest.raises(SystemExit) as played:
            main.cmd_play(_PlayArgs(name, HOSTED))
        assert str(spoke.value) == str(played.value) == main.MODERATION_OFF_NAME_REFUSAL
        assert "choose another" not in str(spoke.value)
    assert voice == [] and started == [] and _speak_rows(HOSTED) == []
    # Each refusal is still counted once for voice-health, as before.
    from server import observability
    (counts,) = observability.moderation_outcome_summary().values()
    assert counts["name"] == {"disabled": 4}
    # The reasons that a name itself is refused still come first.
    with pytest.raises(SystemExit, match="reserved world name"):
        _speak(["--seed", str(HOSTED), "--name", "Scout", "--message", "hello"])
    # Local multi-world mode never screens names.
    monkeypatch.setenv("NESTED_WORLDS_CANONICAL_SEED", "")
    _speak(["--seed", "42", "--name", "Bea", "--message", "hello"])
    assert voice == ["hello"]


def test_former_name_stays_taken_on_the_hosted_world_without_a_false_duplicate(
        monkeypatch, voice, capsys):
    from persistence import participants

    monkeypatch.setenv("NESTED_WORLDS_CANONICAL_SEED", str(HOSTED))
    key = "nw_" + "a" * 32
    persistence.mint_invite_key(key, "Élodie")
    owner = participants.identify(key)["id"]
    participants.rename(key, owner, "Mira", expected_name="Élodie")
    with pytest.raises(SystemExit, match="registered player's name"):
        _speak(["--seed", str(HOSTED), "--name", "e\u0301lodie", "--message", "hello"])
    with pytest.raises(SystemExit, match="registered player's name"):
        main.cmd_play(_PlayArgs("Ｅ\u0301lodie", HOSTED))
    assert not voice and not _speak_rows(HOSTED)

    participants.rename(key, owner, "Élodie", expected_name="Mira")
    main.main(["invite", "duplicates"])
    assert "No two registered names" in capsys.readouterr().out
