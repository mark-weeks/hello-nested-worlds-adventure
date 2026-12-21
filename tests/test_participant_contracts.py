"""Identity survives rotation; private data and retry receipts have actual owners."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import threading
from urllib.parse import quote

import pytest

import persistence
from persistence import intents, participants
from multiverse import store
from puzzles.instances import get_puzzle


def test_concurrent_first_use_and_rotation_keep_one_person(accounts):
    a, b = accounts
    with ThreadPoolExecutor(4) as pool:
        people = list(pool.map(participants.identify, [a] * 4))
    owner = people[0]['id']
    assert {p['id'] for p in people} == {owner}
    assert participants.identify(b)['id'] != owner
    node = store.world_tree(382).name
    participants.save_note(owner, 382, node, 'Private question', 'note-0001')
    participants.save_profile(owner, {'bio': 'My public bio', 'published': True})
    before = persistence.get_mutations(382)
    replacement = 'nw_' + 'c' * 32
    participants.rotate(hashlib.sha256(a.encode()).hexdigest()[:12], replacement)
    assert participants.identify(replacement)['id'] == owner
    with pytest.raises(participants.Unauthorized):
        participants.identify(a)
    assert participants.notes(owner, 382)[0]['text'] == 'Private question'
    assert participants.profile(owner)['bio'] == 'My public bio'
    assert persistence.get_mutations(382) == before
    assert set(participants.actor_aliases(hashlib.sha256(replacement.encode()).hexdigest()[:16])) == {
        hashlib.sha256(a.encode()).hexdigest()[:16], hashlib.sha256(replacement.encode()).hexdigest()[:16]}


def test_known_credential_resolves_while_another_writer_holds_the_lock(accounts):
    """Situation polls and act pre-flights must not queue behind the single writer."""
    import sqlite3
    owner = participants.identify(accounts[0])['id']
    writer = sqlite3.connect(persistence._DB_PATH, isolation_level=None)
    writer.execute('BEGIN IMMEDIATE')
    try:
        outcome = {}
        worker = threading.Thread(target=lambda: outcome.update(participants.identify(accounts[0])))
        worker.start()
        worker.join(2.0)
        assert not worker.is_alive(), 'identify() waited on the writer lock for a known credential'
        assert outcome == {'id': owner, 'name': 'Ada'}
        with pytest.raises(participants.Unauthorized):
            participants.identify('nw_' + 'z' * 32)
    finally:
        writer.execute('ROLLBACK')
        writer.close()
    assert participants.identify(accounts[1])['id'] != owner  # First use still enrolls.


def test_rotation_keeps_conversation_without_rewriting_history(accounts):
    a, _ = accounts
    original = hashlib.sha256(a.encode()).hexdigest()[:16]
    persistence.record_mutation(382, 'Room-1', 'PLAYER_SPEAK', 'Ada',
        {'identity': original, 'message': 'Remember the signal?', 'reply': 'I remember.'}, actor_identity=original)
    before = persistence.get_mutations(382)
    replacement = 'nw_' + 'c' * 32
    participants.rotate(a, replacement)
    current = hashlib.sha256(replacement.encode()).hexdigest()[:16]
    assert persistence.get_player_exchanges(382, 'Room-1', current)[0]['user'] == 'Remember the signal?'
    assert persistence.get_mutations(382) == before


def test_private_notes_never_appear_in_profiles_and_cannot_be_taken(accounts):
    a, b = [participants.identify(k)['id'] for k in accounts]
    participants.save_note(a, 382, 'Room-1', 'Never public', 'note-0001')
    participants.save_profile(a, {'bio': 'Unpublished', 'goals': 'Secret goal'})
    assert participants.profile(a)['bio'] == ''
    assert participants.notes(b, 382) == []
    with pytest.raises(ValueError):
        participants.save_note(b, 382, 'Room-1', '', 'note-0001')
    participants.save_profile(a, {'bio': 'Public', 'published': True})
    assert 'Never public' not in json.dumps(participants.profile(a))
    assert 'home' not in participants.profile(a)


def test_avatar_change_touches_nothing_else_in_the_profile(accounts):
    a, b = [participants.identify(k)['id'] for k in accounts]
    # No profile row yet: the avatar alone creates a private, empty profile.
    assert participants.set_avatar(b, 'river')['avatar'] == 'river'
    assert participants.profile(b, owner=True) | {'home': None} == {
        'id': b, 'name': 'Bea', 'bio': '', 'goals': '', 'avatar': 'river', 'published': False, 'home': None}
    participants.save_profile(a, {'bio': 'Public bio', 'goals': 'A goal', 'avatar': 'leaf', 'published': True})
    participants.set_home(a, 382, 'Room-1')
    saved = participants.set_avatar(a, 'star')
    assert saved == {'id': a, 'name': 'Ada', 'bio': 'Public bio', 'goals': 'A goal', 'avatar': 'star',
                     'published': True, 'home': {'seed': 382, 'node': 'Room-1'}}
    assert participants.profile(b, owner=True)['avatar'] == 'river'
    for bad in ('crown', '', None, 3, ['star']):
        with pytest.raises(ValueError):
            participants.set_avatar(a, bad)
    assert participants.profile(a)['avatar'] == 'star'


def test_every_avatar_survives_both_profile_writes_and_a_fresh_read(accounts):
    owner = participants.identify(accounts[0])['id']
    assert participants.AVATARS[:4] == ('lantern', 'leaf', 'star', 'river')
    assert len(set(participants.AVATARS)) == 16
    assert participants.profile(owner, owner=True)['avatar'] == 'lantern'
    for avatar in participants.AVATARS:
        participants.save_profile(owner, {'bio': 'Kept bio', 'avatar': avatar})
        assert participants.profile(owner, owner=True)['avatar'] == avatar
    for avatar in participants.AVATARS:
        participants.set_avatar(owner, avatar)
        saved = participants.profile(owner, owner=True)
        assert (saved['avatar'], saved['bio'], saved['published']) == (avatar, 'Kept bio', False)


def test_avatar_choice_stays_private_until_profile_publication(http, accounts):
    owner = http('/profile')[1]['profile']['id']
    def visitor():
        status, data, headers = http('/profile?participant=' + owner, key=accounts[1])
        assert status == 200 and headers['Cache-Control'] == 'no-store'
        return data['profile']

    assert http('/profile/save', body={'avatar': 'pilot', 'bio': 'Draft'})[0] == 200
    assert http('/profile/avatar', body={'avatar': 'moth'})[0] == 200
    assert http('/profile')[1]['profile']['avatar'] == 'moth'
    assert visitor() == {'id': owner, 'name': 'Ada', 'avatar': 'lantern', 'published': False, 'bio': '', 'goals': ''}
    assert http('/profile/save', body={'avatar': 'scribe', 'published': True})[0] == 200
    assert visitor()['avatar'] == 'scribe'
    assert http('/profile/avatar', body={'avatar': 'whale'})[0] == 200
    assert visitor()['avatar'] == 'whale'
    for route in ('/profile/save', '/profile/avatar'):
        assert http(route, body={'avatar': 'whale.svg'})[0] == 400
    assert visitor()['avatar'] == 'whale'
    assert http('/profile/save', body={'avatar': 'whale', 'published': False})[0] == 200
    assert visitor()['avatar'] == 'lantern'


def test_avatar_route_saves_for_the_key_that_asked_without_a_moderation_screen(http, accounts, monkeypatch):
    from server import moderation
    def forbidden(*args, **kwargs):
        raise AssertionError('an avatar carries no text to screen')
    assert http('/profile/save', body={'bio': 'Kept bio', 'goals': 'Kept goal', 'published': True, 'seed': 382})[0] == 200
    monkeypatch.setattr(moderation, 'screen', forbidden)
    before = persistence.get_mutations(382)
    status, data, _ = http('/profile/avatar', body={'avatar': 'river', 'seed': 382})
    assert status == 200
    assert (data['profile']['avatar'], data['profile']['bio'], data['profile']['published']) == ('river', 'Kept bio', True)
    assert http('/profile', key=accounts[1])[1]['profile']['avatar'] == 'lantern'
    status, data, _ = http('/profile/avatar', body={'avatar': 'crown', 'seed': 382})
    assert status == 400 and data['error'] == 'Choose an available avatar.'
    assert http('/profile/avatar', key='nw_' + 'z' * 32, body={'avatar': 'leaf', 'seed': 382})[0] == 403
    assert http('/profile')[1]['profile']['avatar'] == 'river'
    assert persistence.get_mutations(382) == before


def test_receipt_and_effect_rollback_together_and_reject_changed_intent(accounts):
    owner = participants.identify(accounts[0])['id']
    def fail():
        persistence.record_mutation(382, 'Room-1', 'TEST', 'Ada', {})
        raise RuntimeError('injected failure')
    with pytest.raises(RuntimeError):
        intents.execute(owner, 382, 'test', 'request-1', {'value': 1}, fail)
    assert persistence.get_mutations(382) == []
    def apply():
        persistence.record_mutation(382, 'Room-1', 'TEST', 'Ada', {})
        return {'accepted': True}
    assert intents.execute(owner, 382, 'test', 'request-1', {'value': 1}, apply) == ({'accepted': True}, False)
    assert intents.execute(owner, 382, 'test', 'request-1', {'value': 1}, fail) == ({'accepted': True}, True)
    with pytest.raises(ValueError):
        intents.execute(owner, 382, 'test', 'request-1', {'value': 2}, apply)
    assert len(persistence.get_mutations(382)) == 1


def test_open_puzzle_keeps_definition_through_code_change_and_new_epoch(monkeypatch):
    from dataclasses import replace
    from puzzles import generators, instances
    root = store.world_tree(382)
    original = get_puzzle(382, root)
    real = generators.build_puzzle
    monkeypatch.setattr(generators, 'build_puzzle', lambda node, epoch=0: replace(real(node, epoch),
        prompt='A new question', answer='a new answer'))
    monkeypatch.setattr(instances, 'DEFINITION_VERSION', 2)
    assert get_puzzle(382, root).prompt == original.prompt
    assert get_puzzle(382, root).answer == original.answer
    monkeypatch.setattr(instances, 'DEFINITION_VERSION', 1)
    assert get_puzzle(382, root, 1).answer == 'a new answer'
    assert persistence.get_mutations(382) == []


def test_http_private_access_rotation_and_retry(http, accounts):
    a, b = accounts
    root = store.world_tree(382)
    status, me, _ = http('/me')
    assert status == 200
    note = {'id': 'private-note-1', 'node': root.name, 'text': 'My private discovery'}
    assert http('/journal/note', body=note)[0] == 200
    status, data, headers = http('/journal/data', b)
    assert status == 200 and data['notes'] == []
    assert headers['Cache-Control'] == 'no-store'
    assert http('/journal/data', '')[0] == 403
    body = {'node_name': root.name, 'request_id': 'one-real-act'}
    first = http('/act', body=body)
    second = http('/act', body=body)
    assert first[0] == second[0] == 200
    assert first[1] == second[1]
    replacement = 'nw_' + 'c' * 32
    participants.rotate(a, replacement)
    assert http('/journal/data', a)[0] == 403
    assert http('/journal/data', replacement)[1]['notes'][0]['text'] == 'My private discovery'
    assert http('/act', replacement, body)[1] == first[1]
    assert http('/me', replacement)[1]['participant']['id'] == me['participant']['id']


def test_named_puzzle_rejects_a_renewed_question_without_consuming_attempt(http):
    root = store.world_tree(382)
    query = '/puzzle?node_name=' + quote(root.name)
    puzzle = http(query)[1]
    persistence.record_mutation(382, root.name, 'PUZZLE_REARM', None, {})
    before = persistence.get_mutations(382)
    response = http('/puzzle/attempt', body={'node_name': root.name, 'puzzle_name': puzzle['name'], 'answer': 'old guess'})
    assert response[0] == 409
    assert persistence.get_mutations(382) == before


def test_renewal_between_read_and_acceptance_cannot_solve_old_instance(monkeypatch):
    from server.rooms import get_room, puzzle_attempt, PuzzleRenewed
    root = store.world_tree(382)
    puzzle = get_puzzle(382, root)
    persistence.record_mutation(382, root.name, 'PUZZLE_REARM', None, {})
    with pytest.raises(PuzzleRenewed):
        with puzzle_attempt(get_room(382), root.name, puzzle.name, 'Ada', True, expected_epoch=0):
            pytest.fail('A stale question must not enter the effect scope.')


def test_question_evidence_preserves_original_conditions_and_escapes_html(http):
    root = store.world_tree(382)
    persistence.record_substance_change(382, root.name, 'TEST_CHANGE', None, {}, {'evidence_test': '<script>first()</script>'})
    http('/puzzle?node_name=' + quote(root.name))
    persistence.record_substance_change(382, root.name, 'TEST_CHANGE', None, {}, {'evidence_test': 'later conditions'})
    status, html, headers = http('/puzzle/evidence?node_name=' + quote(root.name) + '&epoch=0')
    assert status == 200 and 'later conditions' not in html
    assert '&lt;script&gt;first()&lt;/script&gt;' in html and '<script>' not in html
    assert 'Conditions when this question opened' in html
    assert headers['Cache-Control'] == 'no-store'
    assert http('/puzzle/evidence?node_name=' + quote(root.name) + '&epoch=100')[0] == 404
    # The same observations as data, for a client to show beside the question.
    status, data, _headers = http('/puzzle/evidence?format=json&node_name=' + quote(root.name) + '&epoch=0')
    assert status == 200 and data['epoch'] == 0 and data['prompt']
    shown = {row['node']: row['properties'] for row in data['conditions']}
    assert shown[root.name]['evidence_test'] == '<script>first()</script>'
    assert 'later conditions' not in str(data)
    assert http('/puzzle/evidence?format=json&node_name=' + quote(root.name) + '&epoch=100')[0] == 404


def test_new_routes_enforce_canonical_world_before_any_parallel_history(http):
    for path in ('/situation', '/me', '/profile', '/journal/data', '/puzzle/evidence'):
        assert http(path + '?seed=999')[0] in (400, 409)
    assert not persistence.world_is_born(999)


def test_first_open_hydrates_entire_lineage_and_keeps_original_evidence():
    from puzzles.instances import evidence
    from multiverse.situation import NODES
    node = store.resolve_node_by_name(382, NODES['instrument'])
    ancestor = node.parent.parent
    persistence.record_substance_change(382, node.name, 'TEST_CHANGE', None, {}, {'signal': 'current'})
    persistence.record_substance_change(382, ancestor.name, 'TEST_CHANGE', None, {}, {'climate': 'copper rain'})
    get_puzzle(382, node)
    snapshot = {r['node']: r['properties'] for r in evidence(382, node.name, 0)}
    assert snapshot[node.name]['signal'] == 'current'
    assert snapshot[ancestor.name]['climate'] == 'copper rain'
    assert 'signal' not in node.properties  # Caller-owned tree remains untouched.
    persistence.record_substance_change(382, ancestor.name, 'TEST_CHANGE', None, {}, {'climate': 'later'})
    get_puzzle(382, node)
    assert evidence(382, node.name, 0)[2]['properties']['climate'] == 'copper rain'


def test_constellation_read_does_not_open_child_questions(http, monkeypatch):
    from persistence import puzzle_content
    from puzzles import generators, instances
    from multiverse.situation import NODES
    from multiverse.utils import find_node
    from server.world_mechanics import constellation_progress

    root = store.world_tree(382)
    container = find_node(root, NODES['region'])
    child = container.children[0]
    result = http('/puzzle?node_name=' + quote(container.name))
    assert result[0] == 200
    assert all(puzzle_content.read(382, n.name, 0) is None for n in container.children)
    persistence.record_substance_change(382, child.name, 'TEST_CHANGE', None, {}, {'scene': 'after preview'})
    opened = instances.get_puzzle(382, child)
    assert instances.evidence(382, child.name, 0)[0]['properties']['scene'] == 'after preview'
    # Stored names, not a later generator interpretation, identify prior human solves.
    persistence.record_mutation(382, child.name, 'PUZZLE_SOLVED', 'Ada', {'puzzle': opened.name})
    from dataclasses import replace
    build = generators.build_puzzle
    monkeypatch.setattr(generators, 'build_puzzle', lambda node, epoch=0: replace(build(node, epoch), name='Future question'))
    assert constellation_progress(382, container) == (1, len(container.children))
    assert all(puzzle_content.read(382, n.name, 0) is None for n in container.children[1:])


@pytest.mark.parametrize('command', ['puzzles', 'agent'])
def test_cli_opens_questions_from_current_properties(command, monkeypatch):
    from argparse import Namespace
    import main
    from puzzles.instances import evidence
    root = store.world_tree(382)
    persistence.record_substance_change(382, root.name, 'TEST_CHANGE', None, {}, {'scene': 'current cli world'})
    if command == 'puzzles':
        monkeypatch.setattr('builtins.input', lambda _: 'skip')
        main.cmd_puzzles(Namespace(seed=382, limit=1))
    else:
        # Exercise the actual CLI tree and actual agent puzzle resolver without
        # relying on the FSM happening to choose INTERACT on this particular root.
        def traverse(agent, node, max_nodes):
            assert node.properties['scene'] == 'current cli world'
            agent._attempt_puzzle(node)
        monkeypatch.setattr(main.Agent, 'traverse', traverse)
        main.cmd_agent(Namespace(seed=382, name='Test Walker', danger_threshold=7, max_nodes=1))
    assert evidence(382, root.name, 0)[0]['properties']['scene'] == 'current cli world'


def test_cli_question_tour_shows_each_place_with_its_address(monkeypatch, capsys):
    """A question may ask about the place's address (ADR-041 D3), and a
    name no longer carries it, so the standalone tour prints it."""
    from argparse import Namespace
    import main
    root = store.world_tree(382)
    played = [root, root.children[0], root.children[0].children[0]]
    # A wrong guess each time: walking away without a guess ends the tour.
    monkeypatch.setattr('builtins.input', lambda _: 'not the answer')
    main.cmd_puzzles(Namespace(seed=382, limit=3))
    lines = capsys.readouterr().out.splitlines()
    for node, address in zip(played, ('1', '11', '111')):
        assert node.address == address
        place = lines.index(f'{node.name} ({node.level}), address {address}')
        # The place and its address come before that place's question.
        question = next(i for i, line in enumerate(lines) if i > place and line.startswith('=== '))
        assert not any(line.startswith('=== ') for line in lines[place:question])
    assert sum(', address ' in line for line in lines) == 3


def test_new_question_evidence_pins_and_shows_each_address_and_old_evidence_still_reads(http):
    from puzzles.instances import evidence
    from multiverse.situation import NODES
    node = store.resolve_node_by_name(382, NODES['instrument'])
    get_puzzle(382, node)
    rows = evidence(382, node.name, 0)
    lineage = []
    place = node
    while place is not None:
        lineage.append(place)
        place = place.parent
    assert [(r['node'], r['address']) for r in rows] == [(n.name, n.address) for n in lineage]
    assert rows[0]['address'] == node.address and rows[-1]['address'] == '1'
    status, html, _ = http('/puzzle/evidence?node_name=' + quote(node.name) + '&epoch=0')
    assert status == 200
    for place in lineage:
        assert f'<h2>{place.name}</h2><p>Address {place.address}</p>' in html

    # A snapshot pinned before addresses were captured has none to show.
    root = lineage[-1]
    get_puzzle(382, root)
    old = [{k: v for k, v in row.items() if k != 'address'} for row in evidence(382, root.name, 0)]
    with persistence.transaction() as conn:
        conn.execute('UPDATE puzzle_instances SET evidence=? WHERE world_seed=382 AND node_name=?',
                     (json.dumps(old), root.name))
    status, html, _ = http('/puzzle/evidence?node_name=' + quote(root.name) + '&epoch=0')
    assert status == 200 and f'<h2>{root.name}</h2><dl>' in html
    assert 'Address' not in html and 'None' not in html
    for key in old[0]['properties']:
        assert f'<dt>{key}</dt>' in html
