"""Descriptions derive from the current snapshot, never from a separate live read."""
from copy import copy, deepcopy

import pytest

from causality import EventKind
from multiverse import interventions_v3 as v3
from multiverse.effects import compute_event_effects
from multiverse.generator import generate_node_hierarchy
from multiverse.interventions_v2 import simulate, vocabulary
from multiverse.naming import node_key
from multiverse.node import SpatialNode
from multiverse.senses import describe


def test_descriptions_follow_every_independent_v3_action_in_the_reference_world():
    pending = [generate_node_hierarchy(seed=382, max_depth=11)]
    attempts = changes = 0
    while pending:
        node = pending.pop()
        pending.extend(node.children)
        original = deepcopy(node.properties)
        before = describe(node)['description']
        aspect = original['aspect'][0].upper() + original['aspect'][1:]
        assert before.endswith(aspect), node.address
        actions = v3.vocabulary(node.level)
        assert len(actions) == 4, node.level
        for op in actions:
            plan = v3.attempt([{'op': op}], node.level, node_key(node))
            delta, _, _ = v3.settle(original, plan)
            snapshot = copy(node)
            snapshot.properties = {**original, **delta}
            after = describe(snapshot)['description']
            assert (after != before) == bool(delta), (node.address, op, delta)
            assert after.endswith(aspect), (node.address, op)
            attempts += 1
            changes += bool(delta)
        assert node.properties == original, node.address
    assert attempts == 4_208 * 4
    assert 0 < changes < attempts


def test_v2_descriptions_follow_all_supported_material_changes_without_mutating_nodes():
    root = generate_node_hierarchy(seed=382, max_depth=11)
    node = root
    levels = 0
    while node:
        original = deepcopy(node.properties)
        before = describe(node)['description']
        aspect = original['aspect'][0].upper() + original['aspect'][1:]
        assert before.endswith(aspect) and node.properties == original
        for op in vocabulary(node.level):
            try:
                plan = simulate(original, [{'op': op}], node.level, node.name)
            except ValueError:  # A bounded action may already be exhausted here.
                continue
            node.properties = {**original, **plan['changed']}
            after = describe(node)['description']
            assert after != before and after.endswith(aspect), (node.level, op)
            assert node.properties['aspect'] == original['aspect']
        node.properties = original
        levels += 1
        node = node.children[0] if node.children else None
    assert levels == 11


def test_incomplete_descriptions_do_not_invent_state_or_future_outcomes():
    node = SpatialNode('Unspecified-1', 'Object', properties={'aspect': 'it waits.'})
    assert describe(node)['description'] == 'It waits.'
    node.properties.update({'condition': 'damaged', 'surface': '<b>engraved</b>'})
    description = describe(node)['description']
    assert 'damaged' in description and '<b>engraved</b>' in description
    # Rendering owns text escaping. The shared value is literal, with no inferred actor.
    assert 'repaired' not in description and 'will' not in description


@pytest.mark.parametrize("shape,phrase", [
    ("elliptical", "an elliptical form"),
    ("irregular", "an irregular form"),
    ("barred spiral", "a barred spiral form"),
])
def test_galaxy_description_uses_the_served_shape_and_density(shape, phrase):
    node = SpatialNode("Test field", "Galaxy", properties={"shape": shape, "star_density": 155})
    assert describe(node)["description"] == f"Stellar density is 155. The stars hold {phrase}."


@pytest.mark.parametrize('flag,trace', [
    ('disturbed', 'A disturbance lingers here.'),
    ('stabilized', 'An answered question steadies this place.'),
    ('fractured', 'A fracture remains.'),
    ('constellated', 'Its constellation has been completed.'),
])
def test_galaxy_traces_follow_density_and_drift_before_shape_and_dust(flag, trace):
    node = SpatialNode('Mirror', 'Galaxy', properties={
        'star_density': 418, 'drift_kmps': 230.4, 'shape': 'tidal plume',
        'dust': 'burnt umber', 'aspect': 'it waits.', flag: True,
    })
    assert describe(node)['description'] == (
        f'Stellar density is 418. The galaxy drifts at 230.4 km/s. {trace} '
        'The stars hold a tidal plume form. Burnt umber dust lies between the stars. It waits.'
    )


def test_planet_article_follows_the_current_biome():
    node = SpatialNode('Shoal', 'Planet', properties={'biome': 'ocean'})
    assert describe(node)['description'] == 'An ocean biome covers the surface.'
    node.properties['biome'] = 'forest'
    assert describe(node)['description'] == 'A forest biome covers the surface.'


def test_disturbance_and_settling_follow_the_snapshot_in_both_directions():
    node = SpatialNode('Hall', 'Room', properties={'lighting': 'dark', 'aspect': 'it waits.'})
    assert describe(node)['description'] == 'The room is dark. It waits.'
    for event, line in [
        (EventKind.DANGER_ALERT, 'A disturbance lingers here.'),
        (EventKind.PUZZLE_SOLVED, 'An answered question steadies this place.'),
        (EventKind.DANGER_ALERT, 'A disturbance lingers here.'),
    ]:
        node.properties.update(compute_event_effects(node.properties, event, 1))
        assert describe(node)['description'] == f'The room is dark. {line} It waits.'


def test_region_retains_unrest_when_danger_returns_to_its_birth_level():
    node = SpatialNode('Shoal', 'Region', properties={'danger_level': 4, 'aspect': 'it waits.'})
    assert describe(node)['description'] == 'Danger is noticeable. It waits.'
    node.properties.update(compute_event_effects(node.properties, EventKind.PUZZLE_SOLVED, 1))
    assert describe(node)['description'] == 'Danger is low. An answered question steadies this place. It waits.'
    node.properties.update(compute_event_effects(node.properties, EventKind.DANGER_ALERT, 1))
    assert describe(node)['description'] == 'Danger is noticeable. The region is restless. It waits.'


def test_constellation_is_a_record_of_completion_without_a_current_solve_count():
    node = SpatialNode('Delta', 'Region', properties={
        'terrain': 'terraced', 'constellated': True, 'warded': True, 'aspect': 'it waits.',
    })
    assert describe(node)['description'] == (
        'The terrain is terraced. Its constellation has been completed. '
        'A ward marks the boundary. It waits.'
    )
