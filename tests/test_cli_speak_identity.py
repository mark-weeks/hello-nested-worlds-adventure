"""`python main.py speak` records a known actor in the hosted canonical world.

`play` has refused nameless sessions since ADR-004 §7 (no anonymous
gameplay); `speak` wrote its PLAYER_SPEAK row with no player at all. Into
the hosted world it now needs `--name`, refused by the same checks as `play`,
and records the row under that name and actor identity. Local multi-world
mode, the operator terminal, may stay nameless.
"""
from __future__ import annotations

import pytest

import main
import persistence
from multiverse import store
from server import moderation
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
    _mint_cli("Élodie")
    _mint_cli("Zoë")
    (zoe,) = [r for r in persistence.list_invite_keys() if r["name"] == "Zoë"]
    assert persistence.revoke_invite_key(zoe["key"][:16])
    refused = {
        "Scout": "reserved world name",                    # an agent of the world
        "élodie": "registered player's name",         # registered, other case
        "ZOË": "registered player's name",           # revoked, still taken
        "Ada​": "visible text",                       # invisible character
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
