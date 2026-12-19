"""Ordered creation, competing intentions, actual receivers and durable recovery."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from copy import deepcopy
from types import SimpleNamespace
import json
import multiprocessing
import os
from pathlib import Path
import signal
from urllib.parse import quote

import pytest

import persistence as db
from persistence import participants, interventions as work
from multiverse import interventions_v1 as physics, interventions_v2, store
from multiverse.senses import describe
from multiverse.situation import NODES

START = datetime(2026, 9, 20, 12)
SCORE = [{'op': 'weave'}, {'op': 'charge', 'amount': 3}, {'op': 'release'}]
REPEAT = [{'op': 'charge', 'amount': 3}, {'op': 'invert'}, {'op': 'release'}]  # repeatable once a resonator holds: the polarity flip is its lasting change


@pytest.fixture
def owner(accounts, monkeypatch):
    monkeypatch.setattr(work, '_now', lambda: START)
    return participants.identify(accounts[0])['id']


def accept(owner, name=NODES['instrument'], steps=SCORE, request='compose-001'):
    p = work.preview(382, name, steps)
    return work.accept(382, owner, name, request, p['steps'], p['expected'],
                       performer='Ada', actor_identity='participant:' + owner)


def events():
    return [r for r in db.get_mutations(382, 100) if r['type'].startswith('INTERVENTION')]


def test_order_creation_polarity_and_receiver_arrangements_have_distinct_effects():
    outward = physics.simulate({}, SCORE)
    inward = physics.simulate({}, [{'op': 'weave'}, {'op': 'charge', 'amount': 3}, {'op': 'invert'}, {'op': 'release'}])
    assert outward['state']['woven'] and outward['signal']['coherent']
    assert outward['signal']['strength'] == -inward['signal']['strength'] == 3
    inverted_after = physics.simulate({}, SCORE + [{'op': 'invert'}])
    assert inverted_after['signal']['strength'] == 3
    unbound, _ = physics.receive({'danger_level': 7}, outward['signal'], 1)
    bound, _ = physics.receive({'danger_level': 7, 'resonance': {'woven': True}}, outward['signal'], 1)
    quiet, _ = physics.receive({'danger_level': 7}, inward['signal'], 1)
    assert bound['resonance']['energy'] > unbound['resonance']['energy']
    assert bound['resonance']['echo'] < unbound['resonance']['echo']
    assert unbound['danger_level'] == 8 and quiet['danger_level'] == 6
    destroyed = physics.simulate({'resonance': outward['state']}, [{'op': 'unweave'}])
    assert not destroyed['state']['woven'] and destroyed['state']['scar'] == 1
    assert outward['state']['woven']  # pure, no input mutation


@pytest.mark.parametrize('bad', [[{'op':'delete_world'}], [{'op':'charge','amount':True}], [{'op':'release','amount':2}], [{'op':'weave','delta':{}}], [{'op':'invert'}]*5])
def test_invalid_scores_cannot_reach_world_writes(bad):
    with pytest.raises(ValueError):
        physics.simulate({}, bad)
    assert physics.parse_score('do not release') is None
    assert physics.parse_score('weave, charge 2, release')[-1]['op'] == 'release'


def test_stale_preview_retry_and_atomic_origin(owner, monkeypatch):
    p = work.preview(382, NODES['instrument'], SCORE)
    before = deepcopy(store.resolve_node_by_name(382, NODES['instrument']).properties)
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda _: work.accept(382, owner, NODES['instrument'], 'same-request', p['steps'], p['expected'], performer='Ada', actor_identity=owner), range(2)))
    assert results[0] == results[1] and len(events()) == 1
    assert store.resolve_node_by_name(382, NODES['instrument']).properties == before
    with pytest.raises(ValueError, match='changed since'):
        work.accept(382, owner, NODES['instrument'], 'another-request', p['steps'], p['expected'], performer='Ada', actor_identity=owner)
    with db._connection() as conn:
        assert conn.execute('SELECT count(*) FROM intervention_work').fetchone()[0] == 3
    # A failure after the material write leaves neither the delta nor a receipt.
    real = db.record_substance_change
    def fail(*args, **kwargs):
        real(*args, **kwargs)
        raise RuntimeError('injected after write')
    monkeypatch.setattr(db, 'record_substance_change', fail)
    with pytest.raises(RuntimeError):
        accept(owner, NODES['chain'], request='failed-request')
    assert not db.load_node_property_override(382, NODES['chain'])
    assert len(events()) == 1


def test_arrivals_use_current_receivers_land_once_and_enter_recap(owner):
    result = accept(owner)
    gallery = work.lineage(382, NODES['instrument'])[1]
    # Construct a receiving resonator AFTER the source commits.
    accept(owner, gallery.name, [{'op':'weave'}], 'receiver-weave')
    with ThreadPoolExecutor(2) as pool:
        counts = list(pool.map(lambda _: work.advance(382, now=START+timedelta(seconds=90)), range(2)))
    assert sum(counts) == 3
    state = db.load_node_property_override(382, gallery.name)['resonance']
    assert state['woven'] and state['energy'] > 0 and state['memory']
    assert work.advance(382, now=START+timedelta(days=1)) == 0
    assert sum(r['type'] == 'INTERVENTION_ARRIVED' for r in events()) == 3
    assert any(r['node'] == gallery.name for r in participants.recap(owner, 382))
    receipt = next(r for r in work.recent(382, NODES['instrument'], owner) if r['id'] == result['id'])
    assert receipt['pending'] == 0 and len(receipt['arrivals']) == 3


def test_delivery_failure_rolls_back_and_unknown_versions_remain_pending(owner, monkeypatch):
    accept(owner)
    original = db.record_substance_change
    def fail(*args, **kwargs):
        original(*args, **kwargs)
        if args[2] == 'INTERVENTION_ARRIVED':
            raise RuntimeError('after delivery write')
    monkeypatch.setattr(db, 'record_substance_change', fail)
    assert work.advance(382, now=START+timedelta(seconds=90)) == 0
    assert len(events()) == 1
    monkeypatch.setattr(db, 'record_substance_change', original)
    with db.transaction() as conn:
        conn.execute('UPDATE interventions SET version=99')
    assert work.advance(382, now=START+timedelta(seconds=150)) == 0
    with db._connection() as conn:
        assert conn.execute("SELECT count(*) FROM intervention_work WHERE status='pending'").fetchone()[0] == 3
    with db.transaction() as conn:
        conn.execute('UPDATE interventions SET version=1')
    assert work.advance(382, now=START+timedelta(seconds=220)) == 3


def test_http_actions_are_scale_native_and_never_delegate(http, accounts):
    name = NODES['instrument']
    assert http('/interventions?node='+quote(name), '')[0] == 403
    status, data, headers = http('/interventions?node='+quote(name))
    assert status == 200 and headers['Cache-Control'] == 'no-store'
    assert set(data['operators']) == {'mend', 'engrave', 'fracture', 'polish'}
    assert 'agents' not in data
    # The forecast route is closed for every body; the refusal says why.
    status, refusal, _ = http('/interventions/preview', body={'node':name, 'steps':[{'op':'engrave'}]})
    assert status == 409 and 'Consequences are discovered as they occur' in refusal['error']
    payload={'node':name,'steps':[{'op':'engrave'}],'version':3,'request_id':'own-action-001'}
    assert http('/interventions/commit', body=payload)[0] == 409
    assert http('/position', body={'node':name,'seed':382,'depth':9})[0] == 200
    for field in ('delegate', 'performer', 'actor_identity'):
        assert http('/interventions/commit', body={**payload,field:'Tessera'})[0] == 409
    assert not events()
    status, result, _ = http('/interventions/commit', body=payload)
    assert status == 200 and result['accepted']
    assert http('/interventions/commit', body=payload)[1] == result
    assert next(e for e in events() if e['type']=='INTERVENTION_COMMITTED')['player'] == participants.identify(accounts[0])['name']
    assert http('/node?node_name='+quote(name))[1]['node']['properties']['surface'] == 'engraved'
    # Without a model the intention path answers in fiction, never as a conflict.
    status, quiet, _ = http('/interventions/commit', body={'node':name,'intention':'do not engrave','version':3,'request_id':'negative-001'})
    assert status == 200 and quiet['ai'] is False and quiet['steps'] == [] and 'clearer shape' in quiet['response']


def test_choices_teach_attempts_without_forecasting(http):
    name = NODES['instrument']
    status, data, _ = http('/interventions?node=' + quote(name))
    assert status == 200 and data['version'] == 3 and len(data['choices']) == 4
    assert all('available' not in c and 'reason' not in c for c in data['choices'])
    assert not any(word in json.dumps(data) for word in ('"preview"', '"expected"', '"changed"', '"route"', '"signal"'))
    assert http('/interventions/preview', body={'node':name,'steps':[{'op':'engrave'}]})[0] == 409
    assert not events()


def test_malformed_requests_are_400_and_world_conflicts_stay_409(http):
    name = NODES['instrument']
    # Request-shape mistakes are the client's 400 (AGENTS.md: malformed bodies).
    assert http('/interventions/preview', body={'node': 7, 'steps': [{'op': 'engrave'}]})[0] == 400
    assert http('/interventions/preview', body={'node': name, 'steps': 'engrave'})[0] == 400
    assert http('/interventions/preview', body={'node': name, 'intention': ['engrave']})[0] == 400
    assert http('/interventions/commit', body={'node': name, 'steps': [{'op': 'engrave'}], 'expected': 'x' * 24, 'version': 'two'})[0] == 400
    assert http('/interventions/commit', body={'node': name, 'steps': 'engrave', 'expected': 'x' * 24, 'version': 2})[0] == 400
    for version in (1, 2):
        assert http('/interventions/commit', body={'node': name, 'expected': 'x' * 24, 'version': version})[0] == 400
    assert http('/interventions?node=' + quote('x' * 129))[0] == 400
    # Valid shapes that conflict with the world remain 409.
    assert http('/interventions/preview', body={'node': name, 'steps': [{'op': 'cleave'}]})[0] == 409
    assert http('/interventions/preview', body={'node': name, 'steps': []})[0] == 409
    assert http('/interventions/commit', body={'node': name, 'steps': [{'op': 'engrave'}], 'expected': 'x' * 24, 'version': 99})[0] == 409
    assert http('/interventions/commit', body={'node': name, 'steps': [{'op': 'engrave'}], 'expected': 'stale', 'version': 2})[0] == 409
    assert not events()


def test_intention_failures_stay_in_fiction(http, monkeypatch):
    from server import guard, intervention_api
    from consciousness import interventions as proposal
    name = NODES['instrument']
    http('/position', body={'node':name,'seed':382,'depth':9})
    counter = iter(range(20))
    def submit():
        return http('/interventions/commit', body={'node':name,'intention':'let the surface remember the river',
                    'version':3,'request_id':f'quiet-{next(counter):08d}'})
    monkeypatch.setenv('NESTED_WORLDS_DISABLE_AI', '1')
    monkeypatch.setattr('consciousness.runtime.configured', lambda *args, **kwargs: True)
    status, data, _ = submit()
    assert status == 200 and data == {'ai':False,'response':intervention_api._UNSHAPED,'steps':[],'accepted':False}
    monkeypatch.delenv('NESTED_WORLDS_DISABLE_AI')
    monkeypatch.setattr(guard, 'consume_anthropic', lambda **kwargs: False)
    # The voice budget is charged inside generate, after the model-action
    # cap and before the provider. propose() may run, and model_for may look
    # up the selected adapter for its default id; the provider must not be
    # contacted.
    from consciousness import runtime
    contacted = []

    def must_not_call(**kwargs):
        contacted.append(kwargs)
        raise AssertionError('budget must gate the model')

    monkeypatch.setattr(runtime.get_provider(), 'generate', must_not_call)
    assert submit()[1]['response'] == guard.QUIET_RESPONSE
    assert contacted == []
    monkeypatch.setattr(guard, 'consume_anthropic', lambda **kwargs: True)
    monkeypatch.setattr(proposal, 'propose', lambda *args, **kwargs: (_ for _ in ()).throw(RuntimeError('upstream 529')))
    status, data, _ = submit()
    assert status == 200 and not data['accepted'] and data['response'] == intervention_api._UNSETTLED
    assert 'upstream' not in json.dumps(data)
    def decline(*args, **kwargs):
        raise proposal.Unsupported('That intention reaches beyond what this place can enact.')
    monkeypatch.setattr(proposal, 'propose', decline)
    status, data, _ = submit()
    assert status == 200 and data['ai'] and data['declined'] and not data['accepted']
    assert not events()
    monkeypatch.setattr(proposal, 'propose', lambda *args, **kwargs: [{'op':'engrave','amount':1}])
    status, data, _ = submit()
    assert status == 200 and data['accepted'] and data['changed'] == {'surface':'engraved'}


def test_openai_compatible_intention_stays_in_fiction(http, monkeypatch, caplog):
    """A ready plan is accepted. A bad body, a refusal, and schema-off stay HTTP 200."""
    import logging
    from consciousness import runtime
    from consciousness.openai_compat_provider import (
        API_KEY_ENV, BASE_URL_ENV, STRUCTURED_OUTPUTS_ENV, provider as compat,
    )
    from server import intervention_api

    ready = '{"status":"ready","ambiguity":"none","steps":[{"op":"engrave","amount":1}]}'
    script = [
        ("stop", ready, None, "echo-intent-20261101"),
        ("stop", "not json", None, "echo-bad"),
        ("stop", "ALLOW", "no", "echo-refusal"),
    ]
    calls = []

    def transport(request):
        body = json.loads(request.body)
        calls.append(body)
        finish, text, refusal, model = script[len(calls) - 1]
        return (200, (), json.dumps({
            "model": model,
            "choices": [{
                "finish_reason": finish,
                "message": {"role": "assistant", "content": text, "refusal": refusal},
            }],
        }).encode())

    monkeypatch.setenv(runtime.PROVIDER_ENV, "openai_compatible")
    monkeypatch.setenv(BASE_URL_ENV, "https://secret-host.example/v1")
    monkeypatch.setenv(API_KEY_ENV, "sk-test-provider-SECRET")
    monkeypatch.setenv(STRUCTURED_OUTPUTS_ENV, "1")
    monkeypatch.setenv(runtime.INTENT_MODEL_ENV, "requested-intent-not-stored")
    monkeypatch.setenv(runtime.NODE_MODEL_ENV, "compat-node")
    monkeypatch.setenv(runtime.INHABITANT_MODEL_ENV, "compat-inhabitant")
    monkeypatch.setenv(runtime.MODERATION_MODEL_ENV, "compat-moderation")
    monkeypatch.setattr(compat, "_transport", transport)
    name = NODES["instrument"]
    assert http("/position", body={"node": name, "seed": 382, "depth": 9})[0] == 200

    def submit(intention, request_id):
        return http("/interventions/commit", body={
            "node": name, "intention": intention, "version": 3, "request_id": request_id,
        })

    with caplog.at_level(logging.INFO):
        status, data, _headers = submit("cut a pattern", "compat-ready-01")
        assert status == 200 and data["accepted"] is True, data
        assert calls[0]["model"] == "requested-intent-not-stored"
        assert calls[0]["response_format"]["type"] == "json_schema"
        assert calls[0]["response_format"]["json_schema"]["strict"] is True
        schema = json.dumps(calls[0]["response_format"]["json_schema"]["schema"])
        assert "engrave" in schema
        assert "requested-intent-not-stored" not in json.dumps(data)
        assert "echo-intent-20261101" not in json.dumps(data)
        assert "sk-test-provider-SECRET" not in json.dumps(data)
        committed = [row for row in events() if row["type"] == "INTERVENTION_COMMITTED"]
        assert len(committed) == 1
        assert db.provenance_of(committed[0]["id"]) == {
            "provider": "openai_compatible",
            "resolved_model": "echo-intent-20261101",
        }
        status, data, _headers = submit("cut a pattern", "compat-bad-01")
        assert status == 200 and not data["accepted"]
        assert data["response"] == intervention_api._UNSETTLED
        assert "upstream" not in json.dumps(data)
        status, data, _headers = submit("cut a pattern", "compat-refusal-01")
        assert status == 200 and not data["accepted"]
        assert data["response"] == intervention_api._UNSETTLED
        assert len(calls) == 3
        monkeypatch.delenv(STRUCTURED_OUTPUTS_ENV)
        status, data, _headers = submit("cut a pattern", "compat-schema-off")
        assert status == 200 and data["response"] == intervention_api._UNSETTLED
        assert len(calls) == 3
        assert "UnsupportedCapability" in caplog.text
        assert "sk-test-provider-SECRET" not in caplog.text
        assert "secret-host.example" not in caplog.text


def test_schema_off_intention_charges_nothing(http, accounts, monkeypatch, caplog):
    """Three schema-off intentions send nothing and leave both budgets at zero."""
    import logging
    from consciousness import runtime
    from consciousness.openai_compat_provider import (
        API_KEY_ENV, BASE_URL_ENV, STRUCTURED_OUTPUTS_ENV, provider as compat,
    )
    from server import guard, intervention_api

    calls = []

    def transport(request):
        calls.append(request)
        raise AssertionError("schema-off must not send")

    monkeypatch.setenv(runtime.PROVIDER_ENV, "openai_compatible")
    monkeypatch.setenv(BASE_URL_ENV, "https://secret-host.example/v1")
    monkeypatch.setenv(API_KEY_ENV, "sk-test-provider-SECRET")
    monkeypatch.delenv(STRUCTURED_OUTPUTS_ENV, raising=False)
    monkeypatch.setenv(runtime.INTENT_MODEL_ENV, "requested-intent-not-stored")
    monkeypatch.setenv(runtime.NODE_MODEL_ENV, "compat-node")
    monkeypatch.setenv(runtime.INHABITANT_MODEL_ENV, "compat-inhabitant")
    monkeypatch.setenv(runtime.MODERATION_MODEL_ENV, "compat-moderation")
    monkeypatch.setattr(compat, "_transport", transport)
    name = NODES["instrument"]
    assert http("/position", body={"node": name, "seed": 382, "depth": 9})[0] == 200
    day = guard._utc_day()
    user_voice = guard._user_bucket(guard.ANTHROPIC_BUCKET, accounts[0])
    user_actions = guard._user_bucket(guard.MODEL_ACTIONS_BUCKET, accounts[0])
    with caplog.at_level(logging.INFO):
        for index in range(3):
            status, data, _headers = http("/interventions/commit", body={
                "node": name,
                "intention": "cut a pattern",
                "version": 3,
                "request_id": f"compat-schema-off-{index}",
            })
            assert status == 200 and data["response"] == intervention_api._UNSETTLED, data
            assert data["accepted"] is False
        assert calls == []
        assert "UnsupportedCapability" in caplog.text
        assert "sk-test-provider-SECRET" not in caplog.text
        assert "secret-host.example" not in caplog.text
    assert db.get_cost_calls(guard.ANTHROPIC_BUCKET, day) == 0
    assert db.get_cost_calls(user_voice, day) == 0
    assert db.get_cost_calls(user_actions, day) == 0


def test_senses_follow_literal_properties_and_material_history(owner):
    node=store.resolve_node_by_name(382,NODES['instrument'])
    before=describe(node)
    assert before['plate'] == '/media/places/instrument-v1.png'
    assert before['texture'] == 'filament'
    original=deepcopy(node.properties)
    accept(owner)
    node.properties=work.live(382,node)
    after=describe(node)
    assert after['woven'] and after['memory'] and after['revision'] != before['revision']
    assert after['description'] != before['description']
    assert 'woven resonator' in after['description'] and 'harmonic memory' in after['description']
    assert node.properties['aspect'] == original['aspect']
    assert store.resolve_node_by_name(382, node.name).properties == original
    node.properties={**original,'aspect':'A changed aspect that the curated plate no longer represents.'}
    assert describe(node)['plate'] is None
    assert before['family'] == after['family']
    node.properties={**original,'condition':'pristine'}
    assert describe(node)['plate'] is None  # the visibly broken reference no longer fits


def test_model_can_only_propose_bounded_operations(monkeypatch):
    from consciousness import interventions as proposal
    from consciousness.anthropic_provider import provider
    def response(text):
        return SimpleNamespace(stop_reason='end_turn',content=[SimpleNamespace(type='text',text=text)])
    answers=iter([response('{"status":"ready","ambiguity":"none","steps":[{"op":"engrave","amount":1}]}'),response('{"status":"ready","ambiguity":"none","steps":[{"op":"invent_canon","amount":1}]}'),response('{"status":"unsupported","ambiguity":"none","steps":[]}')])
    calls=[]
    def create(**kwargs):
        calls.append(kwargs)
        return next(answers)
    monkeypatch.setattr(provider,'_get_client',lambda:SimpleNamespace(messages=SimpleNamespace(create=create)))
    assert proposal.propose('cut a pattern',{'level':'Object'}) == [{'op':'engrave','amount':1}]
    with pytest.raises(ValueError):
        proposal.propose('invent a galaxy',{'level':'Object'})
    with pytest.raises(ValueError):
        proposal.propose('ambiguous',{'level':'Object'})
    assert calls[0]['output_config']['format']['type'] == 'json_schema'
    assert events() == []


def _die_during_arrival(path):
    db._DB_PATH = Path(path)
    original = db.record_substance_change
    def die(*args, **kwargs):
        result = original(*args, **kwargs)
        if args[2] == 'INTERVENTION_ARRIVED':
            os.kill(os.getpid(), signal.SIGKILL)
        return result
    db.record_substance_change = die
    work.advance(382, now=START + timedelta(seconds=90))


def test_process_death_backup_restore_and_future_proposals_keep_v1_promises(owner, tmp_path, monkeypatch):
    accept(owner, NODES['chain'])
    process = multiprocessing.get_context('spawn').Process(target=_die_during_arrival, args=(str(db._DB_PATH),))
    process.start()
    process.join(15)
    assert not process.is_alive() and process.exitcode == -signal.SIGKILL
    assert len(events()) == 1
    backup = tmp_path / 'restored.db'
    db.backup_to(backup)
    monkeypatch.setattr(db, '_DB_PATH', backup)
    db._initialized.discard(backup)
    def future(*args):
        raise AssertionError('a current proposal interpreter must not redefine an accepted v1 signal')
    # v2 is the current vocabulary; accepted v1 work keeps its own interpreter.
    monkeypatch.setattr(interventions_v2, 'receive', future)
    assert work.advance(382, now=START + timedelta(seconds=90)) == 3
    assert work.advance(382, now=START + timedelta(seconds=120)) == 0
    assert {r['node'] for r in events()} == {NODES['chain'], NODES['instrument'], NODES['gallery'], NODES['region']}


def test_wayback_keeps_birth_and_present_senses_distinct_and_receipts_survive_movement(http, accounts):
    name = NODES['instrument']
    http('/position', body={'node':name,'seed':382,'depth':9})
    payload = {'node':name,'steps':[{'op':'engrave'}],'request_id':'historical-01','version':3}
    result = http('/interventions/commit', body=payload)[1]
    http('/position', body={'node':NODES['region'],'seed':382,'depth':9})
    assert http('/interventions/commit', body=payload)[1] == result
    before = events()
    present = http('/wayback?node_name='+quote(name))[1]['node']
    birth = http('/wayback?node_name='+quote(name)+'&at=0')[1]['node']
    assert present['properties']['surface'] == 'engraved'
    assert birth['properties']['surface'] != 'engraved'
    assert present['senses']['revision'] != birth['senses']['revision']
    assert 'surface is engraved' in present['senses']['description']
    assert 'surface is engraved' not in birth['senses']['description']
    assert present['properties']['aspect'] == birth['properties']['aspect']
    assert events() == before


def test_old_delegated_receipt_recovers_but_cannot_authorize_new_work(http, accounts):
    participant = participants.identify(accounts[0])['id']
    name = NODES['instrument']
    preview = work.preview(382, name, SCORE)
    result = work.accept(382, participant, name, 'legacy-entrusted', preview['steps'], preview['expected'],
                         performer='Tessera', actor_identity='Tessera', delegate='Tessera')
    payload = {'node': name, 'request_id':'legacy-entrusted', 'steps':preview['steps'],
               'expected':preview['expected'], 'delegate':'Tessera'}
    assert http('/interventions/commit', body=payload)[1] == result
    assert http('/interventions/commit', body={**payload,'request_id':'new-entrusted'})[0] == 409
    assert len(events()) == 1


def test_scale_spectra_change_materials_and_order_matters():
    from multiverse import interventions_v2 as native
    from multiverse.verbs import VERBS
    for level in VERBS:
        assert len(native.vocabulary(level)) == 4
    object_props = {'condition':'damaged','surface':'rough hewn'}
    engrave = native.simulate(object_props, [{'op':'engrave'}], 'Object')
    polish = native.simulate(object_props, [{'op':'engrave'},{'op':'polish'}], 'Object')
    assert engrave['changed']['surface'] == 'engraved'
    assert polish['changed']['surface'] == 'mirror smooth'
    assert object_props == {'condition':'damaged','surface':'rough hewn'}
    with pytest.raises(ValueError, match='does not belong'):
        native.simulate(object_props, [{'op':'seed'}], 'Object')
    with pytest.raises(ValueError):
        native.simulate(object_props, [{'op':'engrave','amount':2}], 'Object')
    assert native.parse_score('do not engrave', 'Object') is None
    assert native.parse_score('engrave, polish', 'Object') == [{'op':'engrave','amount':1},{'op':'polish','amount':1}]
    assert native.simulate({'resonance':'3:5','ecliptic_tilt_deg':10}, [{'op':'incline'}], 'Planetary System')['changed'] == {'ecliptic_tilt_deg':13}
    delta, _ = native.receive({'resonance':'3:5'}, {'strength':2,'coherent':True,'motif':'abc'}, 1)
    assert 'resonance' not in delta
    assert delta['acoustic_resonance']['memory'] == 'abc'
    assert native.read_state({'resonance':'3:5', **delta})['echo'] > 0


def test_v2_delayed_origin_and_receiving_work_settle_once(owner, monkeypatch):
    monkeypatch.setenv('NESTED_WORLDS_MATURATION_SCALE', '0.01')
    node = work.lineage(382, NODES['region'])[-1]  # Galaxy
    assert node.level == 'Galaxy'
    before = work.live(382,node)
    preview = work.preview(382, node.name, [{'op':'scatter'}], version=2)
    assert preview['matures_in'] == 3
    args=(382, owner, node.name, 'new-delayed', preview['steps'], preview['expected'])
    result = work.accept(*args, performer='Ada', actor_identity=owner, version=2)
    assert result['changed'] == {}
    assert work.live(382,node) == before
    assert work.advance(382, now=START+timedelta(seconds=2)) == 0
    assert work.advance(382, now=START+timedelta(seconds=100)) == 3
    assert work.live(382,node)['star_density'] < before['star_density']
    assert work.advance(382, now=START+timedelta(seconds=200)) == 0
    assert work.accept(*args, performer='Ada', actor_identity=owner, version=2) == result


def test_v2_changed_conditions_can_exhaust_delayed_action_without_false_waves(owner, monkeypatch):
    monkeypatch.setenv('NESTED_WORLDS_MATURATION_SCALE', '0.01')
    node = work.lineage(382, NODES['region'])[-1]
    db.record_substance_change(382,node.name,'TEST',None,{}, {'shape':'irregular'})
    preview=work.preview(382,node.name,[{'op':'spiral'}],version=2)
    work.accept(382,owner,node.name,'shape-later',preview['steps'],preview['expected'],performer='Ada',actor_identity=owner,version=2)
    db.record_substance_change(382,node.name,'TEST',None,{}, {'shape':'spiral'})
    assert work.advance(382,now=START+timedelta(seconds=100)) == 3
    arrivals = [r for r in events() if r['type']=='INTERVENTION_ARRIVED']
    assert len(arrivals)==3 and all(not r['data']['materialized'] for r in arrivals)
    assert work.advance(382,now=START+timedelta(seconds=200))==0


def test_committed_and_arrived_rows_speak_in_fiction(owner):
    import consciousness
    from multiverse.history import narrate
    result = accept(owner)
    assert work.advance(382, now=START + timedelta(seconds=90)) == 3
    rows = events()
    committed = [r for r in rows if r['type'] == 'INTERVENTION_COMMITTED']
    arrivals = [r for r in rows if r['type'] == 'INTERVENTION_ARRIVED']
    assert len(committed) == 1 and len(arrivals) == 3
    # The chronicle projection leads with the authored flavor and cites the commit.
    prose = committed[0]['narration']
    assert prose['phase'] == 'action' and prose['actor_label'] == 'Ada'
    assert prose['text'].startswith('At ') and result['flavor'] in prose['text']
    assert prose['text'].endswith(f"Action #{result['event_id']}.")
    for row in arrivals:
        prose = row['narration']
        assert prose['phase'] == 'arrival' and prose['origin'] == NODES['instrument']
        assert row['data']['flavor'] in prose['text'] and prose['actor_label'] == 'Ada'
        assert prose['text'].endswith(f"Source action #{result['event_id']}.")
        assert prose['source_event_id'] == result['event_id']
    # Node voices remember the same fiction, never the mechanical row label.
    memory = consciousness._history_block(rows)
    assert result['flavor'] in memory and arrivals[0]['data']['flavor'] in memory
    assert 'intervention committed' not in memory and 'intervention arrived' not in memory
    assert 'something happened' not in memory
    # Raw rows without a flavor or a source still stay in fiction.
    bare = narrate({'type': 'INTERVENTION_ARRIVED', 'node': 'Receiver-12', 'data': {'hop': 2}})
    assert bare['text'] == 'A change from an earlier arrangement reached Receiver [12]. The original action is unrecorded.'
    bare = narrate({'type': 'INTERVENTION_COMMITTED', 'node': 'Origin-11', 'player': 'Ada', 'data': {}})
    assert bare['text'] == 'Ada set an arrangement in motion at Origin [11].' and bare['phase'] == 'accepted'


def test_delayed_commit_and_settlement_take_accepted_and_outcome_phases(owner, monkeypatch):
    monkeypatch.setenv('NESTED_WORLDS_MATURATION_SCALE', '0.01')
    node = work.lineage(382, NODES['region'])[-1]
    preview = work.preview(382, node.name, [{'op': 'scatter'}], version=2)
    result = work.accept(382, owner, node.name, 'delayed-prose', preview['steps'], preview['expected'],
                         performer='Ada', actor_identity=owner, version=2)
    assert work.advance(382, now=START + timedelta(seconds=100)) == 3
    rows = events()
    committed = next(r for r in rows if r['type'] == 'INTERVENTION_COMMITTED')
    assert committed['narration']['phase'] == 'accepted' and result['flavor'] in committed['narration']['text']
    settled = next(r for r in rows if r['type'] == 'INTERVENTION_ARRIVED' and r['data']['hop'] == 0)
    assert settled['narration']['phase'] == 'outcome'
    assert 'The delayed action takes hold' in settled['narration']['text']
    assert settled['narration']['text'].endswith(f"Source action #{result['event_id']}.")
    later = [r for r in rows if r['type'] == 'INTERVENTION_ARRIVED' and r['data']['hop'] > 0]
    assert later and all(r['narration']['phase'] == 'arrival' for r in later)


def test_failed_consequences_back_off_exponentially_and_keep_the_promise(owner, caplog):
    import logging
    accept(owner)
    with db.transaction() as conn:
        conn.execute('UPDATE interventions SET version=99')
    caplog.set_level(logging.WARNING, logger='persistence.interventions')
    moment = START + timedelta(seconds=90)
    waits = []
    for _ in range(4):
        assert work.advance(382, now=moment) == 0
        with db._connection() as conn:
            attempts, retry = conn.execute(
                'SELECT attempts, retry_at FROM intervention_work WHERE hop=1').fetchone()
            # Later hops wait for their predecessor and never accrue failures.
            assert conn.execute('SELECT SUM(attempts) FROM intervention_work WHERE hop>1').fetchone()[0] == 0
        waits.append((datetime.fromisoformat(retry) - moment).total_seconds())
        moment = datetime.fromisoformat(retry)
    assert waits == [1, 2, 4, 8] and attempts == 4
    records = [r for r in caplog.records if r.name == 'persistence.interventions']
    assert len(records) == 4 and [r.levelno for r in records] == [logging.ERROR] + [logging.WARNING] * 3
    assert sum(1 for r in records if r.exc_info) == 1
    # The backoff is capped and no attempt count ever discards the promise.
    with db.transaction() as conn:
        conn.execute('UPDATE intervention_work SET attempts=20, retry_at=NULL WHERE hop=1')
    assert work.advance(382, now=moment) == 0
    with db._connection() as conn:
        retry = conn.execute('SELECT retry_at FROM intervention_work WHERE hop=1').fetchone()[0]
    assert (datetime.fromisoformat(retry) - moment).total_seconds() == 300
    with db.transaction() as conn:
        conn.execute('UPDATE interventions SET version=1')
    assert work.advance(382, now=moment + timedelta(seconds=300)) == 3


def test_blocked_successors_never_starve_independent_work(owner):
    # Sixteen arrangements whose first hop keeps failing leave 32 due-but-blocked
    # successors with lower ids than a healthy seventeenth arrangement's first hop.
    accept(owner, request='starve-00')
    for n in range(1, 17):  # the resonator holds; gathering and releasing repeats at will
        accept(owner, steps=REPEAT, request=f'starve-{n:02}')
    with db.transaction() as conn:
        conn.execute('UPDATE interventions SET version=99 WHERE rowid < (SELECT MAX(rowid) FROM interventions)')
    moment = START + timedelta(seconds=90)
    settled = work.advance(382, now=moment)  # the failing first hops back off; the healthy one lands
    assert settled >= 1
    with db._connection() as conn:
        healthy = conn.execute('''SELECT w.hop, w.status FROM intervention_work w JOIN interventions i ON i.id=w.intervention_id
            WHERE i.version=1 ORDER BY w.hop''').fetchall()
        assert healthy[0] == (1, 'completed')
        blocked = conn.execute('''SELECT COUNT(*) FROM intervention_work w JOIN interventions i ON i.id=w.intervention_id
            WHERE i.version=99 AND w.hop>1 AND w.attempts>0''').fetchone()[0]
        assert blocked == 0  # successors behind a failing hop were never even attempted
    # Later passes finish the healthy arrangement while the others stay pending, undiscarded.
    for _ in range(2):
        moment += timedelta(seconds=400)
        work.advance(382, now=moment)
    with db._connection() as conn:
        assert conn.execute('''SELECT COUNT(*) FROM intervention_work w JOIN interventions i ON i.id=w.intervention_id
            WHERE i.version=1 AND w.status='completed' ''').fetchone()[0] == 3
        assert conn.execute("SELECT COUNT(*) FROM intervention_work WHERE status='pending'").fetchone()[0] == 48


def test_recap_keeps_an_older_unsettled_commitment_visible(owner):
    first = accept(owner, request='older-promise')
    with db.transaction() as conn:
        conn.execute('UPDATE interventions SET version=99 WHERE id=?', (first['id'],))
    for n in range(8):
        accept(owner, steps=REPEAT, request=f'newer-promise-{n}')
    work.advance(382, now=START + timedelta(seconds=90))
    recap = work.recent(382, NODES['instrument'], owner)
    assert len(recap) == 8
    assert recap[0]['id'] == first['id'] and recap[0]['pending'] == 3
    assert all(r['pending'] == 0 for r in recap[1:])
