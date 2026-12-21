"""Display names are unique across players. Account data follows the participant."""
from concurrent.futures import ThreadPoolExecutor

import persistence
from persistence import participants
from server import guard, moderation


def test_name_taken_retry_and_stale_save(http, accounts):
    first, second = accounts
    me = participants.identify(first)
    other = participants.identify(second)
    participants.save_profile(me['id'], {'bio': 'Private draft', 'avatar': 'river'})
    before = http('/profile')[1]
    assert before['can_rename'] is True
    assert before['name_limit'] == 4
    visit = '/profile?participant=' + me['id']
    assert before['former_names'] == []
    assert {'can_rename', 'name_limit', 'former_names'}.isdisjoint(http(visit, second)[1])
    old = persistence.get_mutations(382)
    endpoint = '/profile/name'
    for spelling in ('Bea', ' ＢＥＡ ', 'bEa'):
        status, data, headers = http(endpoint, first, {'name': spelling, 'expected_name': 'Ada'})
        assert status == 409 and data == {'error': 'That name is taken. Choose another name.'}
        assert headers['Cache-Control'] == 'no-store'
        assert http('/profile')[1] == before
    status, data, headers = http(endpoint, first, {
        'name': '  Élan  ', 'expected_name': 'Ada',
        'participant': other['id'], 'published': True, 'avatar': 'star',
    })
    assert status == 200 and headers['Cache-Control'] == 'no-store'
    assert data == {'participant': {**me, 'name': 'Élan'}, 'former_names': ['Ada']}
    assert http('/me')[1]['participant'] == data['participant']
    assert http('/profile')[1]['profile'] == {**before['profile'], 'name': 'Élan'}
    public = http(visit, second)[1]['profile']
    assert public['name'] == 'Élan' and public['bio'] == '' and not public['published']
    assert guard.registered_name(first) == 'Élan'
    assert http(endpoint, first, {'name': 'Juniper', 'expected_name': 'Ada'})[0] == 409
    assert http(endpoint, second, {'name': 'Ada', 'expected_name': 'Bea'})[0] == 409
    assert http(endpoint, second, {'name': 'e\u0301lan', 'expected_name': 'Bea'})[0] == 409
    assert participants.identify(second) == other
    assert persistence.get_mutations(382) == old


def test_previous_names_visible_only_in_own_editor_and_survive_rotation(http, accounts):
    first, second = accounts
    owner = participants.identify(first)['id']
    participants.save_profile(owner, {'published': True})
    for old, new in [('Ada', 'ADA'), ('ADA', 'Juniper'), ('Juniper', 'Elm')]:
        assert http('/profile/name', first, {'name': new, 'expected_name': old})[0] == 200
    replacement = 'nw_' + 'c' * 32
    participants.rotate(first, replacement)
    assert http('/profile', first)[0] == 403
    assert http('/profile', replacement)[1]['former_names'] == ['ADA', 'Juniper']
    assert http('/profile', second)[1]['former_names'] == []
    for path, key in [('/profile?participant=' + owner, second),
                      ('/me', replacement), ('/journal/data', replacement)]:
        status, data, _ = http(path, key)
        assert status == 200
        assert 'former_names' not in data and 'former_names' not in data['profile']
        assert 'Juniper' not in str(data)


def test_fifth_name_leaves_current_name_intact_and_allows_a_return(http):
    def change(old, new):
        return http('/profile/name', body={'name': new, 'expected_name': old})[:2]

    for old, new in [('Ada', 'Elm'), ('Elm', 'Oak'), ('Oak', 'Fir')]:
        assert change(old, new)[0] == 200
    assert change('Fir', 'Pine') == (409, {
        'error': 'You can keep up to 4 different names. Choose a name you used before.'})
    assert http('/profile')[1]['profile']['name'] == 'Fir'
    assert http('/profile')[1]['former_names'] == ['Ada', 'Elm', 'Oak']
    assert change('Fir', 'ＥＬＭ')[1]['former_names'] == ['Ada', 'Fir', 'Oak']


def test_rename_checks_credential_validation_and_local_screen_even_if_private(http, accounts, monkeypatch):
    endpoint = '/profile/name'
    request = {'name': 'Juniper', 'expected_name': 'Ada'}
    assert http(endpoint, 'nw_' + '0' * 32, request)[0] == 403
    assert http(endpoint, body={'name': 'Juniper'})[0] == 400
    for bad in ('', '  ', 'x' * 33, 'a\u200bb', 'É\nMae', '\ud800', [], None, 4):
        assert http(endpoint, body={**request, 'name': bad})[0] == 400, repr(bad)
    for reserved in (' Ｓｅｌａ ', 'Observer'):
        assert http(endpoint, body={**request, 'name': reserved})[0] == 403
    screened = []
    monkeypatch.setattr(moderation, 'name_refusal', lambda s: screened.append(s) or moderation.NAME_BLOCK)
    assert http(endpoint, body=request)[:2] == (403, {'error': moderation.NAME_BLOCK})
    assert screened == ['Juniper']
    assert guard.registered_name(accounts[0]) == 'Ada'
    monkeypatch.setattr(guard.RATE_LIMITER, 'allow', lambda ip: False)
    assert http(endpoint, body=request)[0] == 429
    assert screened == ['Juniper']


def test_concurrent_claim_has_one_winner_and_a_retry(http, accounts):
    def claim(index):
        return http('/profile/name', accounts[index], {
            'name': ('Rowan', 'ＲＯＷＡＮ')[index], 'expected_name': ('Ada', 'Bea')[index],
        })[0]

    with ThreadPoolExecutor(2) as pool:
        codes = list(pool.map(claim, [0, 1]))
    assert sorted(codes) == [200, 409]
    lost = codes.index(409)
    assert http('/profile/name', accounts[lost], {
        'name': 'River', 'expected_name': ('Ada', 'Bea')[lost],
    })[0] == 200
    assert {persistence.name_key(guard.registered_name(k)) for k in accounts} == {'rowan', 'river'}
