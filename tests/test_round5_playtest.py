"""Round 5 playtest findings (19 Dec 2026), reproduced as behaviour tests."""
from __future__ import annotations

import pytest

import persistence
from causality import EventKind
from causality.delivery import accept_event
from causality.staging import drain_due_hops
from multiverse import store
from puzzles.gates import seal_check
from puzzles.generators import build_puzzle
from server.handlers import _node_to_dict


@pytest.fixture(autouse=True)
def _zero_hop_delay(monkeypatch):
    monkeypatch.setenv("NESTED_WORLDS_HOP_DELAY", "0")
    yield


def _walk(node, out):
    out.append(node)
    for child in node.children:
        _walk(child, out)
    return out


def _region_with_locked_room(seed):
    for node in _walk(store.world_tree(seed=seed), []):
        if node.level == "Region":
            locked = [c for c in node.children if c.properties.get("locked")]
            if locked:
                return node, locked[0]
    raise AssertionError("no region holds a locked room")


def _served(seed, room):
    return _node_to_dict(
        room, children=False,
        opened=persistence.nodes_solved_since_rearm(seed))["sealed"]


def _drain(seed):
    while drain_due_hops(world_seed=seed):
        pass


class TestSealLabelFollowsTheGate:
    """Codex and Grok Bot: a room read "Seal open" while entry was refused."""

    def test_a_neighbours_solve_rippling_in_does_not_open_the_label(self):
        seed = 5101
        region, room = _region_with_locked_room(seed)
        accept_event(seed, region, EventKind.PUZZLE_SOLVED,
                     {"puzzle": build_puzzle(region, 0).name,
                      "contributors": ["Ada"]},
                     player_name="Ada", actor_identity="ada-id")
        _drain(seed)
        hops = [m for m in persistence.get_node_history(seed, room.name)
                if m["type"] == "PUZZLE_SOLVED"]
        assert hops, "the region's solve reaches the room as a ripple"
        assert seal_check(seed, room) is not None
        assert _served(seed, room) is True

    def test_a_ripple_named_like_the_rooms_own_puzzle_does_not_open_the_gate(self):
        # Every sealed room's puzzle carries the same name, so the name on a
        # travelling solve cannot be what opens a door.
        seed = 5102
        region, room = _region_with_locked_room(seed)
        accept_event(seed, region, EventKind.PUZZLE_SOLVED,
                     {"puzzle": build_puzzle(room, 0).name,
                      "contributors": ["Ada"]},
                     player_name="Ada", actor_identity="ada-id")
        _drain(seed)
        assert seal_check(seed, room) is not None
        assert _served(seed, room) is True

    def test_ripples_do_not_renew_a_puzzle_nobody_solved(self):
        seed = 5103
        region, room = _region_with_locked_room(seed)
        accept_event(seed, region, EventKind.PUZZLE_SOLVED,
                     {"puzzle": build_puzzle(region, 0).name},
                     player_name="Ada", actor_identity="ada-id")
        _drain(seed)
        accept_event(seed, room, EventKind.DANGER_ALERT, {},
                     player_name="Ada", actor_identity="ada-id")
        _drain(seed)
        assert persistence.count_node_mutations(seed, room.name, "PUZZLE_REARM") == 0

    def test_a_real_solve_still_opens_both_and_survives_later_ripples(self):
        seed = 5104
        region, room = _region_with_locked_room(seed)
        accept_event(seed, room, EventKind.PUZZLE_SOLVED,
                     {"puzzle": build_puzzle(room, 0).name,
                      "contributors": ["Ada"]},
                     player_name="Ada", actor_identity="ada-id")
        _drain(seed)
        assert seal_check(seed, room) is None and _served(seed, room) is False
        # More than the evidence window of ripples from the region above.
        for _ in range(25):
            accept_event(seed, region, EventKind.PUZZLE_SOLVED,
                         {"puzzle": build_puzzle(region, 0).name},
                         player_name="Ada", actor_identity="ada-id")
            _drain(seed)
        assert seal_check(seed, room) is None and _served(seed, room) is False


class TestAPlaceRemembersWhatWasAsked:
    """Codex: a region said "no earlier question is recorded here" sixteen
    minutes after answering one."""

    def _speak(self, monkeypatch, transcript):
        import consciousness
        from types import SimpleNamespace
        from multiverse.node import SpatialNode
        seen = {}

        def generate(**call):
            seen.update(call)
            return SimpleNamespace(require_text=lambda: "ok", provider="test",
                                   resolved_model="test")
        monkeypatch.setattr(consciousness.runtime, "generate", generate)
        consciousness.speak(SpatialNode(name="Fen", level="Region", properties={}),
                            "Do you remember what I asked?", transcript=transcript,
                            speaker="Ada")
        return seen

    def test_six_exchanges_are_carried_and_older_ones_are_counted(self):
        for i in range(9):
            persistence.record_mutation(
                5, "Fen", "PLAYER_SPEAK", "Ada",
                {"message": f"question {i}", "reply": f"answer {i}", "identity": "ada"})
        turns = persistence.get_player_exchanges(5, "Fen", "ada")
        assert [t["user"] for t in turns] == [f"question {i}" for i in range(3, 9)]
        assert turns[0]["earlier"] == 3
        assert all("earlier" not in t for t in turns[1:])

    def test_a_short_conversation_carries_no_count(self):
        persistence.record_mutation(
            5, "Fen", "PLAYER_SPEAK", "Ada",
            {"message": "hello", "reply": "hush", "identity": "ada"})
        assert persistence.get_player_exchanges(5, "Fen", "ada") == [
            {"user": "hello", "assistant": "hush"}]

    def test_the_voice_is_told_the_turns_are_its_memory(self, monkeypatch):
        seen = self._speak(monkeypatch, [
            {"user": "What is it like here?", "assistant": "Rain.", "earlier": 2}])
        context = seen["system"][1].text
        assert "They are your memory of this visitor" in context
        assert "You spoke 2 more times before those" in context
        assert context.index("your memory of this visitor") < len(context)
        # The count is a note to the voice; the turns stay the words spoken.
        assert seen["messages"] == [
            {"role": "user", "content": "What is it like here?"},
            {"role": "assistant", "content": "Rain."},
            {"role": "user", "content": "Do you remember what I asked?"}]

    def test_a_first_conversation_says_nothing_about_earlier_turns(self, monkeypatch):
        context = self._speak(monkeypatch, [])["system"][1].text
        assert "earlier turns" not in context


class TestReadingsAgreeWithThemselves:
    def test_a_solve_ends_disturbed_as_unrest_ends_stabilized(self):
        """Grok Bot: a planet read "stabilized yes" and "disturbed yes"."""
        from multiverse.effects import compute_event_effects
        assert compute_event_effects({"disturbed": True}, EventKind.PUZZLE_SOLVED, 1.0) == {
            "stabilized": True, "disturbed": False}
        assert compute_event_effects({"stabilized": True}, EventKind.DANGER_ALERT, 1.0) == {
            "disturbed": True, "stabilized": False}
        assert compute_event_effects({}, EventKind.PUZZLE_SOLVED, 1.0) == {"stabilized": True}

    def test_the_change_reaches_the_served_place(self):
        seed = 5105
        planet = next(n for n in _walk(store.world_tree(seed=seed), [])
                      if n.level == "Planet")
        accept_event(seed, planet, EventKind.DANGER_ALERT, {},
                     player_name="Ada", actor_identity="ada-id")
        assert persistence.load_node_property_override(seed, planet.name).get("disturbed") is True
        accept_event(seed, planet, EventKind.PUZZLE_SOLVED, {"puzzle": "x"},
                     player_name="Ada", actor_identity="ada-id")
        served = persistence.load_node_property_override(seed, planet.name)
        assert served.get("stabilized") is True and served.get("disturbed") is False

    def test_a_planet_counts_people_and_an_empty_one_says_so(self):
        from multiverse.description import describe_place
        from multiverse.interventions_v2 import read_state
        def said(population):
            props = {"population": population}
            return describe_place("Planet", props, read_state(props))
        assert "572,084,853 people live here" in said(572084853)
        assert "no one lives here" in said(0).lower()
        assert "inhabitant" not in said(0) + said(1) + said(12)

    def test_a_system_is_told_its_worlds_in_orbit_are_not_all_places(self):
        import consciousness
        from multiverse.node import SpatialNode
        text = consciousness._voice_properties(
            SpatialNode("S", "Planetary System", properties={"planet_count": 12}))
        assert "worlds in orbit 12" in text and "planet_count" not in text
