"""Present-tense set progress, permanent lighting, private personal receipts."""
from urllib.parse import quote

import pytest

import persistence
from multiverse import store
from persistence import participants, puzzle_content
from puzzles.instances import get_puzzle
from server import handlers

SEED = 382


def _container(level):
    def walk(node):
        yield node
        for child in node.children:
            yield from walk(child)

    return next(n for n in walk(store.world_tree(SEED))
                if n.level == level and len(n.children) == 2)


def _read(http, node):
    status, data, _ = http('/puzzle?depth=1&node_name=' + quote(node.name))
    assert status == 200
    return data


def _solve(http, node, key, epoch=0):
    question = get_puzzle(SEED, node, epoch)
    status, data, _ = http('/puzzle/attempt', key=key, body={
        'node_name': node.name, 'depth': 1,
        'puzzle_name': question.name, 'answer': question.answer})
    assert status == 200 and data['correct']
    return data


@pytest.mark.parametrize('level,word', [('Region', 'rooms'), ('Galaxy', 'systems')])
def test_progress_on_either_side_first_lighting_and_private_receipts(
        level, word, http, accounts, monkeypatch):
    a, b = accounts
    messages = []
    monkeypatch.setattr(handlers, 'broadcast', lambda room, message: messages.append(message))
    place = _container(level)
    left, right = place.children
    # An incoming echo of a different lighting cannot claim or block this one.
    persistence.record_mutation(SEED, place.name, 'CONSTELLATION_COMPLETE',
                                'Elsewhere', {'_hop': 1, 'by': 'Elsewhere'})
    before = _read(http, left)['parent_constellation']
    assert before == _read(http, place)['constellation']
    assert before['node'] == place.name and before['of'] == word
    assert before['solved'] == 0 and before['total'] == 2 and not before['complete']
    assert puzzle_content.read(SEED, right.name, 0) is None
    first = _solve(http, left, a)['parent_constellation']
    assert first == _read(http, right)['parent_constellation']
    assert first['solved'] == 1 and not first['complete']
    assert first['members'] == [
        {'node': left.name, 'solved': True, 'solver': 'Ada'},
        {'node': right.name, 'solved': False, 'solver': None}]
    assert _solve(http, left, b)['already_solved']
    final = _solve(http, right, b)['parent_constellation']
    assert final.pop('just_completed')
    assert final['complete'] and final['completed_by'] == 'Bea' and final['completed_at']
    assert final['solved'] == 2
    assert final == _read(http, place)['constellation']
    assert final == _read(http, left)['parent_constellation']
    assert final == _solve(http, right, a)['parent_constellation']
    assert [m['parent_constellation'] for m in messages if m['type'] == 'puzzle_solved'] == [first, final]

    journal_a = http('/journal/data', key=a)[1]['achievements']
    assert (journal_a['solved'], journal_a['constellations']) == (1, 0)
    journal_b = http('/journal/data?participant=' + participants.identify(a)['id'], key=b)[1]
    credits = journal_b['achievements']
    assert (credits['solved'], credits['constellations']) == (1, 1)
    assert [(item['kind'], item['node']) for item in credits['recent']] == [
        ('constellation', place.name), ('solve', right.name)]
    for item in credits['recent']:
        assert set(item) == {'node', 'kind', 'recorded_at', 'id'}
        assert journal_b['addresses'][item['node']]
    assert 'achievements' not in http('/profile?participant=' + participants.identify(b)['id'], key=a)[1]['profile']

    # A renewed question counts again. The set never pays out twice.
    persistence.record_mutation(SEED, right.name, 'PUZZLE_REARM', None, {})
    renewed = _read(http, right)['parent_constellation']
    assert renewed['solved'] == 1 and renewed['members'][1]['solver'] is None
    assert renewed['complete'] and renewed['completed_at'] == final['completed_at']
    again = _solve(http, right, a, epoch=1)['parent_constellation']
    assert again['members'][1]['solver'] == 'Ada' and again['solved'] == 2
    assert again['completed_by'] == 'Bea' and 'just_completed' not in again
    assert http('/journal/data', key=b)[1]['achievements'] == credits
    after = http('/journal/data', key=a)[1]['achievements']
    assert (after['solved'], after['constellations']) == (2, 0)

    # A content redaction preserves personal credit. Once the name is also
    # scrubbed the shared fact remains, but the personal claim is ambiguous.
    persistence.redact_mutation(credits['recent'][0]['id'])
    assert http('/journal/data', key=b)[1]['achievements'] == credits
    persistence.redact_mutation(credits['recent'][0]['id'], scrub_name=True)
    persistence.redact_mutation(after['recent'][0]['id'], scrub_name=True)
    scrubbed = _read(http, place)['constellation']
    assert scrubbed['complete'] and scrubbed['completed_by'] is None
    assert scrubbed['members'][1]['solved'] and scrubbed['members'][1]['solver'] is None
    assert http('/journal/data', key=b)[1]['achievements']['constellations'] == 0
    assert http('/journal/data', key=a)[1]['achievements']['solved'] == 1


def test_credit_uses_linked_credentials_only_and_excludes_mirrors_agents_and_hops(accounts):
    a, b = accounts
    owner = participants.identify(a)['id']
    old_key = persistence._credential_digest(a)[:16]
    other_key = persistence._credential_digest(b)[:16]
    for i in range(10):
        persistence.record_mutation(SEED, f'Room-{i}', 'PUZZLE_SOLVED', 'Ada',
                                    {'puzzle': f'Q{i}'}, actor_identity=old_key)
    for identity, data in [(other_key, {}), ('Ada', {}), (None, {}),
                           (old_key, {'entangled_with': 'twin'}), (old_key, {'_hop': 1}),
                           (old_key, {'_origin': 'elsewhere'}), (old_key, {'delivery': 'arrival'}),
                           (old_key, {'agent': 'Tessera'})]:
        persistence.record_mutation(SEED, 'elsewhere', 'PUZZLE_SOLVED', 'Ada',
                                    {'puzzle': 'other', **data}, actor_identity=identity)
    persistence.record_mutation(SEED + 1, 'Room-1', 'PUZZLE_SOLVED', 'Ada',
                                {'puzzle': 'away'}, actor_identity=old_key)
    replacement = 'nw_' + 'c' * 32
    participants.rotate(a, replacement)
    new_key = persistence._credential_digest(replacement)[:16]
    persistence.record_mutation(SEED, 'Room-10', 'PUZZLE_SOLVED', None,
                                {'puzzle': 'Q10'}, actor_identity=new_key)
    result = participants.achievements(owner, SEED)
    assert result['solved'] == 11 and result['constellations'] == 0
    assert [item['node'] for item in result['recent']] == [f'Room-{i}' for i in range(10, 2, -1)]
    # A short actor key that cannot uniquely identify a participant yields no credit.
    participants.identify(b)
    with persistence.transaction() as conn:
        conn.execute('UPDATE participant_credentials SET actor_identity=? WHERE actor_identity=?',
                     (old_key, other_key))
    assert participants.achievements(owner, SEED)['solved'] == 1
    assert participants.achievements(participants.identify(b)['id'], SEED)['solved'] == 0


def test_read_limit_never_reports_partial_or_zero_achievements(http, accounts, monkeypatch):
    key = persistence._credential_digest(accounts[0])[:16]
    with persistence.transaction():
        for i in range(100):
            persistence.record_mutation(SEED, f'Room-{i}', 'PUZZLE_SOLVED', None,
                                        {'puzzle': f'Q{i}'}, actor_identity=key)
    monkeypatch.setattr(participants, '_ACHIEVEMENT_SQL_STEPS', 1000)
    status, journal, _ = http('/journal/data')
    assert status == 200 and journal['achievements'] is None
    assert journal['notes'] == [] and journal['participant']['name'] == 'Ada'


def test_pre_upgrade_set_blocked_by_echo_waits_for_a_new_qualifying_solve(http, accounts):
    a, b = accounts
    place = _container('Region')
    persistence.record_mutation(SEED, place.name, 'CONSTELLATION_COMPLETE',
                                None, {'_hop': 1, '_origin': 'Elsewhere'})
    # Reproduce an old world whose every room was solved but whose echo
    # prevented the origin write. A visitor cannot claim the missing event.
    for child in place.children:
        puzzle = get_puzzle(SEED, child)
        persistence.record_mutation(SEED, child.name, 'PUZZLE_SOLVED', 'Bea',
                                    {'puzzle': puzzle.name},
                                    actor_identity=handlers._actor_identity(b, 'Bea'))
    before = persistence.get_mutations(SEED)
    unlit = _read(http, place)['constellation']
    assert unlit['solved'] == unlit['total'] == 2
    assert not unlit['complete'] and unlit['completed_by'] is None and unlit['completed_at'] is None
    first = place.children[0]
    repeat = _solve(http, first, a)
    assert repeat['already_solved'] and repeat['parent_constellation'] == unlit
    assert http('/journal/data', key=a)[1]['achievements'] == {
        'solved': 0, 'constellations': 0, 'recent': []}
    assert persistence.get_mutations(SEED) == before

    persistence.record_mutation(SEED, first.name, 'PUZZLE_REARM', None, {})
    lit = _solve(http, first, a, epoch=1)['parent_constellation']
    assert lit['just_completed'] and lit['completed_by'] == 'Ada'
    assert http('/journal/data', key=a)[1]['achievements']['constellations'] == 1
    original = http('/journal/data', key=b)[1]['achievements']
    assert (original['solved'], original['constellations']) == (2, 0)


def test_keyless_digest_lookalikes_never_grant_credit_even_after_name_redaction(accounts):
    owner = participants.identify(accounts[0])['id']
    digest = persistence._credential_digest(accounts[0])[:16]
    actor = handlers._actor_identity('', digest)
    assert actor == digest
    expected = {'solved': 0, 'constellations': 0, 'recent': []}
    for kind, data in [('PUZZLE_SOLVED', {'puzzle': 'Q'}),
                       ('CONSTELLATION_COMPLETE', {'children': 2})]:
        with persistence.transaction():
            persistence.record_mutation(SEED, 'Here', kind, digest, data, actor_identity=actor)
            row = persistence.latest_event_id()
        assert participants.achievements(owner, SEED) == expected
        persistence.redact_mutation(row, scrub_name=True)
        assert participants.achievements(owner, SEED) == expected
        # Old redactions removed the name before name_scrubbed existed.
        persistence.record_mutation(SEED, 'Here', kind, None, {**data, 'redacted': True},
                                    actor_identity=actor)
        assert participants.achievements(owner, SEED) == expected


def test_container_attempt_and_child_attempt_group_only_their_sets_renewals(http, accounts, monkeypatch):
    place = _container('Galaxy')
    members = [child.name for child in place.children]
    original = persistence.count_rearms_by_node
    groups = []

    def scoped(seed, node_name=None):
        assert node_name is not None
        if isinstance(node_name, list):
            groups.append(node_name)
        return original(seed, node_name)

    monkeypatch.setattr(persistence, 'count_rearms_by_node', scoped)
    container = _solve(http, place, accounts[0])
    assert 'parent_constellation' not in container and container['constellation']['node'] == place.name
    child = _solve(http, place.children[0], accounts[0])
    assert 'constellation' not in child and child['parent_constellation']['node'] == place.name
    assert _read(http, place)['constellation'] == child['parent_constellation']
    assert groups == [members, members, members]


@pytest.mark.parametrize('level', ['Region', 'Galaxy'])
def test_voices_know_first_light_after_renewal_outside_recent_history(
        level, accounts, http, monkeypatch):
    """Exercise both voice routes with Puzzle's public record and a local provider stub."""
    from types import SimpleNamespace
    from consciousness import runtime
    from server import guard, moderation

    a, b = accounts
    place = _container(level)
    left, right = place.children
    _solve(http, left, a)
    progress = _solve(http, right, b)['parent_constellation']
    assert progress['completed_by'] == 'Bea'
    persistence.record_mutation(SEED, right.name, 'PUZZLE_REARM', None, {})
    again = _solve(http, right, a, epoch=1)['parent_constellation']
    assert again['members'][1]['solver'] == 'Ada'
    for _ in range(11):
        persistence.record_mutation(SEED, place.name, 'AGENT_VISIT', None, {'agent': 'Tessera'})
    persistence.record_mutation(SEED, place.name, 'CONSTELLATION_COMPLETE', 'Elsewhere',
                                {'_hop': 1, '_origin': 'Another', 'children': 2})
    captured = []

    def generate(**request):
        captured.append(request)
        return runtime.Completion('A spoken response.', True)

    monkeypatch.delenv(guard.DISABLE_AI_ENV, raising=False)
    monkeypatch.setattr(runtime, 'configured', lambda *args, **kwargs: True)
    monkeypatch.setattr(runtime, 'generate', generate)
    monkeypatch.setattr(moderation, 'screen', lambda *args, **kwargs: SimpleNamespace(allowed=True))
    question = 'Who first lit this constellation? Which question was last?'
    for path, extra in [('/speak', {}), ('/agent/voice', {'agent_name': 'Tessera'})]:
        status, response, _ = http(path, key=a, body={
            'message': question, 'node_name': place.name, **extra})
        assert status == 200 and response['response'] == 'A spoken response.'
        request = captured[-1]
        fixed, context = request['system']
        assert fixed.cacheable and not context.cacheable
        assert request['messages'][-1]['content'] == question
        assert 'first lit by "Bea"' in context.text
        assert progress['completed_at'][:10] + ' UTC' in context.text
        assert 'first lit by "Ada"' not in context.text
        assert 'first lit by "Elsewhere"' not in context.text
        for private in (participants.identify(b)['id'], persistence._credential_digest(b)[:16],
                        get_puzzle(SEED, right, 1).answer):
            assert private not in context.text
