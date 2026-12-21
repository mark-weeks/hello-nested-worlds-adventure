"""Round 7: a legacy solve settled a place without clearing its old disturbance."""
import json
from urllib.parse import urlencode

import pytest

import persistence
from causality import CausalityBus, EventKind
from causality.staging import drain_due_hops
from causality.wiring import record_origin_event, wire_world_handlers
from consciousness import _temperament_line
from multiverse import store
from server.world_mechanics import resolve_node, served_children

SEED = 382


@pytest.fixture
def room():
    node = store.world_tree(seed=SEED, max_depth=8)
    while node.level != "Room":
        node = node.children[0]
    return node


def _legacy_solve(node):
    # Reproduce the two deltas emitted before #225.
    for kind, delta in (("DANGER_ALERT", {"disturbed": True}),
                        ("PUZZLE_SOLVED", {"stabilized": True})):
        persistence.record_substance_change(SEED, node.name, kind, None, {},
                                            delta, strength=1.0)


def _assert_settled(props):
    assert props["stabilized"] is True
    assert props["disturbed"] is False


def test_legacy_room_and_passage_agree_on_reload_without_rewriting_history(http, room):
    child = room.children[0]
    for node in (room, child):
        _legacy_solve(node)

    status, data, _ = http("/world?depth=8")
    assert status == 200
    place = data["world"]
    while place["level"] != "Room":
        place = place["children"][0]
    live = resolve_node(SEED, room.name)
    for node, passage, speaker in ((room, place, live),
                                  (child, place["children"][0], served_children(SEED, live)[0])):
        assert passage["name"] == speaker.name == node.name
        query = urlencode({"node_name": node.name})
        status, data, _ = http("/node?" + query)
        assert status == 200
        current = data["node"]
        _assert_settled(current["properties"])
        assert current["properties"] == passage["properties"] == speaker.properties
        description = current["senses"]["description"].lower()
        assert "an answered question steadies this place" in description
        assert "disturbance" not in description
        assert "you are settled" in _temperament_line(speaker)

        status, history, _ = http("/wayback?at=2&" + query)
        assert status == 200
        raw = {"disturbed": True, "stabilized": True}
        assert history["node"]["properties"] == {**node.properties, **raw}
        assert history["timeline"]["total"] == 2
        assert persistence.fold_node_properties(SEED, node.name) == raw
        assert persistence.load_node_property_override(SEED, node.name) == raw


@pytest.mark.parametrize("legacy", [False, True])
def test_new_alert_and_solve_agree_in_memory_and_after_reload(room, legacy):
    bus = wire_world_handlers(CausalityBus(), SEED)
    if legacy:
        _legacy_solve(room)
    else:
        bus.emit(room, EventKind.DANGER_ALERT)
        record_origin_event(SEED, room, EventKind.PUZZLE_SOLVED, {})

    live = resolve_node(SEED, room.name)
    _assert_settled(live.properties)
    bus.emit(live, EventKind.DANGER_ALERT)
    assert live.properties["disturbed"] is True
    assert live.properties["stabilized"] is False
    assert resolve_node(SEED, room.name).properties == live.properties

    record_origin_event(SEED, live, EventKind.PUZZLE_SOLVED, {})
    _assert_settled(live.properties)
    assert resolve_node(SEED, room.name).properties == live.properties
    assert persistence.fold_node_properties(SEED, room.name) == {
        "stabilized": True, "disturbed": False}


def test_weak_hop_broadcasts_the_same_settled_state_from_a_cache_only_world(room):
    # Some old overlays predate recorded deltas. A weak hop must neither
    # restore their stale disturbance nor create a material change.
    raw = {"disturbed": True, "stabilized": True}
    with persistence._connect() as conn:
        conn.execute(
            """INSERT INTO node_runtime_state
               (world_seed, node_name, ripple_score, properties, updated_at, created_at)
               VALUES (?, ?, 0.0, ?, datetime('now'), datetime('now'))""",
            (SEED, room.name, json.dumps(raw)))

    live = resolve_node(SEED, room.name)
    _assert_settled(live.properties)
    persistence.enqueue_causal_hop(SEED, room.name, "DANGER_ALERT", 0.1, "up", {}, 0)
    broadcasts = []
    drain_due_hops(world_seed=SEED, broadcaster=lambda s, n, e: broadcasts.append(n.properties))
    assert broadcasts == [live.properties]
    assert persistence.load_node_property_override(SEED, room.name) == raw
    assert persistence.get_substance_deltas(SEED, room.name) == []
