"""Personal Speak threads use recorded turns, not chat logs or display names."""
from urllib.parse import quote

import pytest

import persistence
from persistence import participants
from tests.test_every_line_moderation import controlled, hosted  # noqa: F401


def test_voice_receipts_recover_only_the_askers_turns(hosted, accounts):
    node = hosted.root.name
    place = "/speech/history?node_name=" + quote(node)
    traveler = "/speech/history?agent_name=Tessera"
    for path, query in [("/speak", place), ("/agent/voice", traveler)]:
        expected = []
        for message in ("What can I hear?", "Are you human?"):
            status, answer, _ = hosted.http(path, body=dict(
                node_name=node, message=message, agent_name="Tessera", include_turn_id=True))
            assert status == 200 and isinstance(answer["turn_id"], int)
            recorded = persistence.get_node_history(382, node, limit=1)[0]
            assert recorded["id"] == answer["turn_id"]
            expected.append(dict(id=answer["turn_id"], message=message,
                                 response=answer["response"], ai=answer["ai"],
                                 node=node, at=recorded["at"]))
        assert [t["ai"] for t in expected] == [True, False]
        calls = len(hosted.requests)
        status, data, headers = hosted.http(query)
        assert status == 200 and headers["Cache-Control"] == "no-store"
        assert data == {"turns": expected}
        assert hosted.http(query + "&participant=other", accounts[1])[1] == {"turns": []}
        assert len(hosted.requests) == calls
        persistence.redact_mutation(expected[0]["id"], reason="private operator note")
        assert hosted.http(query)[1] == {"turns": expected[1:]}

    hosted.verdict = "BLOCK"
    _, refused, _ = hosted.http("/speak", body=dict(
        node_name=node, message="A new question", include_turn_id=True))
    assert "turn_id" not in refused
    assert len(hosted.http(place)[1]["turns"]) == 1


def test_rename_cannot_hide_new_speech_as_a_keyless_exchange(hosted, accounts):
    actor = persistence._credential_digest(accounts[0])[:16]
    for name in (actor, actor.upper()):
        status, data, _ = hosted.http('/profile/name', body={'name': name, 'expected_name': 'Ada'})
        assert status == 409 and data == {'error': 'That name is taken. Choose another name.'}
    # Other 16-digit hex names are fine.
    assert hosted.http('/profile/name', body={'name': 'abcdef0123456789', 'expected_name': 'Ada'})[0] == 200
    node = hosted.root.name
    status, answer, _ = hosted.http('/speak', body=dict(
        node_name=node, message='Are you human?', include_turn_id=True))
    assert status == 200
    turns = hosted.http('/speech/history?node_name=' + quote(node))[1]['turns']
    assert [turn['id'] for turn in turns] == [answer['turn_id']]


def test_thread_filters_world_recipient_rotation_and_limit(http, accounts):
    original, other = [persistence._credential_digest(k)[:16] for k in accounts]

    def save(i, *, agent="Tessera", owner=original, seed=382, kind="AGENT_VOICE"):
        return persistence.record_mutation(seed, f"Room {i}", kind, "Same label",
            dict(agent=agent, message=f"Question {i}", reply="Answer", identity=owner),
            actor_identity=owner)

    kept = [save(i) for i in range(22)]
    save(22, owner=other)
    save(23, agent="Sela")
    save(24, seed=111)
    save(25, kind="PLAYER_CHAT")
    save(26, kind="PLAYER_SPEAK")
    replacement = "nw_" + "c" * 32
    participants.rotate(accounts[0], replacement)
    url = "/speech/history?agent_name=Tessera"
    assert http(url, accounts[0])[0] == 403
    turns = http(url, replacement)[1]["turns"]
    assert [t["id"] for t in turns] == kept[-20:]
    assert [t["node"] for t in turns] == [f"Room {i}" for i in range(2, 22)]
    assert http("/speech/history?node_name=Room%2026", replacement)[1]["turns"][0]["message"] == "Question 26"
    assert http("/speech/history?node_name=Room%2025", replacement)[1]["turns"] == []


@pytest.mark.parametrize("query", ["", "agent_name=A&node_name=B", "node_name=B&node_name=A",
                                    "agent_name=%20", "node_name=B&seed=123"])
def test_bad_address_cannot_select_another_world(http, query):
    assert http("/speech/history?" + query)[0] == 400
    assert not persistence.world_is_born(123)


def test_ambiguous_actor_cannot_recover_another_participants_speech(http, accounts):
    actors = [persistence._credential_digest(k)[:16] for k in accounts]
    for key in accounts:
        participants.identify(key)
    persistence.record_mutation(382, "Room", "PLAYER_SPEAK", "Reader",
        {"message": "Question", "reply": "Answer"}, actor_identity=actors[0])
    url = "/speech/history?node_name=Room"
    assert len(http(url, accounts[0])[1]["turns"]) == 1
    with persistence.transaction() as conn:
        conn.execute("UPDATE participant_credentials SET actor_identity=? WHERE actor_identity=?",
                     actors)
    for key in accounts:
        assert http(url, key)[1] == {"turns": []}


def test_traveler_history_follows_the_spelling_accepted_by_voice(hosted, accounts):
    variant = " ｔＥＳＳＥＲＡ\u200b "
    status, answer, _ = hosted.http("/agent/voice", body=dict(
        node_name=hosted.root.name, message="Are you human?", agent_name=variant,
        include_turn_id=True))
    assert status == 200 and answer["agent"] == "Tessera"
    for name in (variant, "Tessera", "tessera", " TESSERA ", "Tessera\u200b", " " * 40 + "Tessera"):
        status, data, _ = hosted.http("/speech/history?agent_name=" + quote(name))
        assert status == 200
        assert [turn["id"] for turn in data["turns"]] == [answer["turn_id"]]
    assert hosted.http("/speech/history?agent_name=Unknown")[1] == {"turns": []}


@pytest.mark.parametrize("kind,recipient", [
    ("PLAYER_SPEAK", "node_name=Room"),
    ("AGENT_VOICE", "agent_name=Tessera"),
])
def test_keyless_name_matching_a_credential_is_not_a_personal_exchange(http, accounts, kind, recipient):
    actor = persistence._credential_digest(accounts[0])[:16]
    data = {"message": "Hello", "reply": "Welcome", "agent": "Tessera"}
    owned = persistence.record_mutation(382, "Room", kind, "Ada", data, actor_identity=actor)
    # Keyless writers store the display name itself as the actor. The
    # resulting value can be identical to a participant's credential prefix.
    persistence.record_mutation(382, "Room", kind, actor, data, actor_identity=actor)
    status, result, _ = http("/speech/history?" + recipient)
    assert status == 200
    assert [turn["id"] for turn in result["turns"]] == [owned]
