"""A display name can change without transferring the author of a past line."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import sqlite3
import threading
from types import SimpleNamespace
import uuid

import pytest

import main
import persistence as db
from persistence import community, participants, participation, sanctions


def test_upgrade_then_rename_preserves_credential_consent_position_and_history(monkeypatch):
    key = 'nw_' + 'a' * 32
    digest = db._credential_digest(key)
    migrations = db._list_migrations()
    version = next(v for v, path in migrations if path.name.endswith('_participant_former_names.sql'))
    with monkeypatch.context() as old:
        old.setattr(db, '_list_migrations', lambda: [m for m in migrations if m[0] < version])
        with db.transaction() as conn:
            conn.execute("INSERT INTO invite_keys (key,name,note) VALUES (?, 'Ada', 'Original invite')", (digest,))
        owner = participants.identify(key)['id']
        participants.save_note(owner, 382, 'Room-1', 'My question', 'note-0001')
        db.save_player_position(key, 'Room-1', 382, 5, 2, 3)
        notice = '{"revision":"fixture"}'
        revision = hashlib.sha256(notice.encode()).hexdigest()
        participation.accept(key, revision, notice)
        db.record_mutation(382, 'Room-1', 'PLAYER_SPEAK', 'Ada', {'message': 'Hello'}, actor_identity=digest[:16])
        before = db.lookup_invite_key(key)
        events = db.get_mutations(382)
        position = db.get_player_position(key)
    db._initialized.discard(db._DB_PATH)
    db.init_db()
    assert db.lookup_invite_key(key) == before
    assert db.claimed_player_names()[0]['former'] is False
    assert participants.rename(key, owner, '  Iris ', expected_name='Ada') == {'id': owner, 'name': 'Iris'}
    db._initialized.discard(db._DB_PATH)
    assert db.lookup_invite_key(key) == {**before, 'name': 'Iris'}
    assert db.get_player_position(key) == position
    assert participation.accepted(key, revision)
    assert participants.notes(owner, 382)[0]['text'] == 'My question'
    assert db.get_mutations(382) == events
    with db._connection() as conn:
        assert conn.execute('SELECT * FROM participant_former_names').fetchall() == [(owner, 'Ada')]
        assert conn.execute('SELECT credential_digest, participant_id, actor_identity FROM participant_credentials'
                            ).fetchall() == [(digest, owner, digest[:16])]


def test_former_name_stays_reserved_across_rotation_reuse_and_revocation(accounts):
    key, other = accounts
    owner = participants.identify(key)['id']
    second = participants.identify(other)['id']
    replacement = 'nw_' + 'c' * 32
    participants.rename(key, owner, 'Élodie', expected_name='Ada')
    participants.rename(key, owner, 'Ember', expected_name='Élodie')
    assert participants.rotate(key, replacement) == {'id': owner, 'name': 'Ember'}
    with pytest.raises(participants.Unauthorized):
        participants.rename(key, owner, 'Fox', expected_name='Ember')
    with pytest.raises(db.NameUnavailable):
        participants.rename(other, second, 'e\u0301lodie', expected_name='Bea')
    participants.rename(replacement, owner, 'ÉLODIE', expected_name='Ember')
    participants.rename(replacement, owner, 'ÉLODIE', expected_name='ÉLODIE')
    assert len(db.claimed_player_names()) == 4  # Ada, Bea, Ember and one Élodie
    assert sanctions.resolve('Ada') == {'id': owner, 'name': 'ÉLODIE'}
    assert db.revoke_invite_key(replacement)
    with pytest.raises(participants.Unauthorized):
        participants.rename(replacement, owner, 'Fox', expected_name='ÉLODIE')
    candidate = 'nw_' + 'd' * 32
    db.create_registration_token('nwr_future')
    for name in ('Ａｄａ', ' E\u0301LODIE ', 'ember'):
        with pytest.raises(db.NameUnavailable):
            db.mint_invite_key(candidate, name)
        with pytest.raises(db.NameUnavailable):
            db.redeem_registration_token('nwr_future', candidate, name)
        with pytest.raises(db.NameUnavailable):
            participants.rename(other, second, name, expected_name='Bea')
    assert db.lookup_registration_token('nwr_future')
    with pytest.raises(SystemExit, match='already registered'):
        main.cmd_invite(SimpleNamespace(invite_action='mint', name='ＥＭＢＥＲ', unscreened=True, note=None))


def test_name_limit_counts_distinct_claims_across_reuse_and_rotation(accounts):
    key, other = accounts
    owner = participants.identify(key)['id']
    current = 'Ada'
    for name in ('Élodie', 'River', 'Maple', 'MAPLE', 'ＡＤＡ', 'e\u0301lodie', 'river', 'RIVER'):
        participants.rename(key, owner, name, expected_name=current)
        current = name
    replacement = 'nw_' + 'c' * 32
    participants.rotate(key, replacement)
    with pytest.raises(participants.NameLimitReached):
        participants.rename(replacement, owner, 'Juniper', expected_name=current)
    assert participants.identify(replacement)['name'] == current
    with db._connection() as conn:
        rows = conn.execute('SELECT name FROM participant_former_names WHERE participant_id=?', (owner,)).fetchall()
    assert len(rows) == 3
    assert {db.name_key(row[0]) for row in rows} == {'ada', 'élodie', 'maple'}
    second = participants.identify(other)['id']
    for taken in ('Ada', 'ÉLODIE', 'Maple', 'River'):
        with pytest.raises(db.NameUnavailable):
            participants.rename(other, second, taken, expected_name='Bea')
    participants.rename(other, second, 'Juniper', expected_name='Bea')


def test_last_name_slot_cannot_be_claimed_twice(accounts):
    key = accounts[0]
    owner = participants.identify(key)['id']
    participants.rename(key, owner, 'Elm', expected_name='Ada')
    participants.rename(key, owner, 'Oak', expected_name='Elm')
    ready = threading.Barrier(2)

    def claim(name):
        ready.wait(timeout=10)
        try:
            participants.rename(key, owner, name, expected_name='Oak')
        except participants.StaleName:
            return False
        return True

    names = ['Pine', 'Cedar']
    with ThreadPoolExecutor(2) as pool:
        saved = list(pool.map(claim, names))
    assert sorted(saved) == [False, True]
    with pytest.raises(participants.NameLimitReached):
        participants.rename(key, owner, names[saved.index(False)], expected_name=names[saved.index(True)])


def test_mint_and_rotation_cannot_make_speech_look_keyless(accounts):
    replacement = 'nw_' + 'c' * 32
    collision = db._credential_digest(replacement)[:16]
    with pytest.raises(db.NameUnavailable):
        db.mint_invite_key(replacement, collision)
    key = accounts[0]
    owner = participants.identify(key)['id']
    participants.rename(key, owner, collision, expected_name='Ada')
    with pytest.raises(ValueError, match='different replacement'):
        participants.rotate(key, replacement)
    assert participants.identify(key) == {'id': owner, 'name': collision}
    assert not db.lookup_invite_key(replacement)


def test_recheck_owner_and_rollback_both_name_writes(accounts):
    key, other = accounts
    owner = participants.identify(key)['id']
    with pytest.raises(participants.Unauthorized):
        participants.rename(other, owner, 'Fox', expected_name='Bea')
    with pytest.raises(participants.StaleName):
        participants.rename(key, owner, 'Fox', expected_name='ada')
    for bad in (None, ['Fox'], 'x' * 33, 'a\u200bb', '\ud800', 'ＳＣＯＵＴ'):
        with pytest.raises(ValueError):
            participants.rename(key, owner, bad, expected_name='Ada')
    with db.transaction() as conn:
        conn.execute("""CREATE TRIGGER reject_rename BEFORE UPDATE OF name ON invite_keys
                        BEGIN SELECT RAISE(ABORT, 'injected name failure'); END""")
    with pytest.raises(sqlite3.IntegrityError):
        participants.rename(key, owner, 'Fox', expected_name='Ada')
    assert participants.identify(key) == {'id': owner, 'name': 'Ada'}
    with db._connection() as conn:
        assert conn.execute('SELECT * FROM participant_former_names').fetchall() == []


@pytest.mark.parametrize('other_path', ['mint', 'redeem'])
def test_rename_and_registration_serialize_one_unicode_name_claim(accounts, other_path):
    key = accounts[0]
    owner = participants.identify(key)['id']
    third = 'nw_' + 'c' * 32
    db.create_registration_token('nwr_issuer')
    ready = threading.Barrier(2)

    def claim(path):
        ready.wait(timeout=10)
        try:
            if path == 'rename':
                participants.rename(key, owner, 'Straße', expected_name='Ada')
            elif path == 'mint':
                db.mint_invite_key(third, 'STRASSE')
            else:
                db.redeem_registration_token('nwr_issuer', third, 'STRASSE')
        except db.NameUnavailable:
            return False
        return True

    with ThreadPoolExecutor(2) as pool:
        renamed, issued = pool.map(claim, ['rename', other_path])
    assert renamed != issued
    assert bool(db.lookup_invite_key(third)) == issued
    assert db.lookup_invite_key(key)['name'] == ('Straße' if renamed else 'Ada')
    if other_path == 'redeem':
        assert bool(db.lookup_registration_token('nwr_issuer')) == renamed


def _chat(key):
    return community.append_chat(
        user_key=key, session_id=uuid.uuid4().hex, world_seed=382, node_name='Room-1',
        text='A private line', display_name='ignored', retention_days=None,
        policy_snapshot='{"chat":{"enabled":true,"retention_mode":"until_deleted"}}')


def test_operator_uses_former_name_for_sanctions_and_private_erasure(accounts):
    key, other = accounts
    owner = participants.identify(key)['id']
    assert _chat(key)['name'] == 'Ada'
    participants.rename(key, owner, 'Iris', expected_name='Ada')
    replacement = 'nw_' + 'c' * 32
    participants.rotate(key, replacement)
    assert _chat(replacement)['name'] == 'Iris'
    _chat(other)
    assert sanctions.ban('ＡＤＡ', 'Fixture')['participant'] == owner
    with pytest.raises(participants.Unauthorized):
        participants.rename(replacement, owner, 'Fox', expected_name='Iris')
    assert community.delete_tester_chat('ada')['deleted'] == 2
    assert community.delete_tester_chat('Bea')['deleted'] == 1


def test_legacy_twins_stay_ambiguous_after_one_changes_name(accounts):
    key, other = accounts
    with db.transaction() as conn:
        conn.execute("UPDATE invite_keys SET name='Ａｄａ' WHERE key=?", (db._credential_digest(other),))
    owner = participants.identify(key)['id']
    participants.rename(key, owner, 'Iris', expected_name='Ada')
    _chat(key)
    _chat(other)
    with pytest.raises(ValueError, match='matches 2 registered players'):
        sanctions.ban('Ada', 'Ambiguous')
    with pytest.raises(community.AmbiguousTester):
        community.delete_tester_chat('Ａｄａ')
    assert sanctions.list_sanctions() == []
    assert community.status()['retained_chat'] == 2
