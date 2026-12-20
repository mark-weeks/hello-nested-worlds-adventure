"""Authenticated profile/journal endpoints, kept outside fictional world writes."""
from persistence import blocks, participants
from multiverse import store
from server import guard, moderation
from server.world_mechanics import node_addresses


def handle(handler, path, qs, body=None):
    routes = {'/me', '/profile', '/journal/data', '/journal/note', '/profile/save', '/profile/avatar', '/profile/home', '/blocks'}
    if path not in routes:
        return False
    handler._private_response = True
    try:
        me = participants.identify(guard.supplied_key(handler.headers, qs))
        if path == '/blocks':
            from server.rooms import BLOCKS_LOCK, sync_blocks
            from server.block_targets import resolve, wire_blocks
            target = resolve(me['id'], body.get('participant')) if body is not None else None
            with BLOCKS_LOCK:
                if body is None:
                    result = blocks.list_blocks(me['id'])
                else:
                    result = blocks.set_block(me['id'], target, body.get('blocked'))
                    sync_blocks(me['id'], result)
            handler._send_json({'blocks': wire_blocks(me['id'], result)})
            return True
        seed = guard.world_seed(body.get('seed') if body is not None else qs.get('seed', [''])[0])
        if body is None:
            if path == '/me':
                data = {'participant': me, 'profile': participants.profile(me['id'], owner=True)}
            elif path == '/profile':
                target = qs.get('participant', [me['id']])[0]
                data = {'profile': participants.profile(target, owner=target == me['id'])}
            elif path == '/journal/data':
                data = {'seed': seed, 'participant': me,
                        'profile': participants.profile(me['id'], owner=True),
                        'notes': participants.notes(me['id'], seed),
                        'achievements': participants.achievements(me['id'], seed),
                        'recap': participants.recap(me['id'], seed)}
                # Each place the journal links to, with its address: the
                # client cannot read a position out of a name (ADR-041 D3).
                home = data['profile'].get('home')
                data['addresses'] = node_addresses(seed, [
                    home['node'] if home and home.get('seed') == seed else None,
                    *(note['node'] for note in data['notes']),
                    *(change['node'] for change in data['recap']),
                    *(item['node'] for item in (data['achievements'] or {}).get('recent', []))])
            else:
                raise ValueError('This action requires a submission.')
        elif path == '/profile/save':
            # Validate the whole save before moderation, so no invalid request
            # spends a screen or sends text anywhere; only Boolean true publishes.
            bio, goals, _avatar, published = participants.validate_profile(body)
            if published is True:
                verdict = moderation.screen(
                    bio + '\n' + goals,
                    user_key=guard.supplied_key(handler.headers, qs) or None,
                    surface='profile')
                if not verdict.allowed:
                    if verdict.outcome == 'block':
                        raise ValueError(moderation.PROFILE_DECLINE)
                    # Same definitive-hold shape as Ideas: 422, held true.
                    raise moderation.PolicyHold(moderation.PROFILE_HOLD)
            data = {'profile': participants.save_profile(me['id'], body)}
        elif path == '/profile/avatar':
            # The avatar alone: no free text, so nothing to screen, and a bio
            # or visibility saved elsewhere meanwhile is left as it stands.
            data = {'profile': participants.set_avatar(me['id'], body.get('avatar'))}
        elif path in ('/journal/note', '/profile/home'):
            name = body.get('node', '')
            if not isinstance(name, str) or len(name) > 128:
                raise ValueError('Choose a place in this world.')
            node = store.resolve_node_by_name(seed, name) if name else None
            if name and node is None or path == '/journal/note' and node is None:
                raise ValueError('Choose a place in this world.')
            if path == '/profile/home':
                if name and not participants.has_visited(me['id'], seed, name):
                    raise ValueError('Choose a place you have already visited.')
                participants.set_home(me['id'], seed, name or None)
                data = {'profile': participants.profile(me['id'], owner=True)}
            else:
                participants.save_note(me['id'], seed, name, body.get('text'), body.get('id'))
                data = {'saved': True}
        else:
            raise ValueError('This page is read-only.')
        handler._send_json(data)
    except participants.Unauthorized as exc:
        handler._send_error(str(exc), 403)
    except moderation.PolicyHold as exc:
        handler._send_json({"error": str(exc), "held": True}, 422)
    except (ValueError, TypeError) as exc:
        handler._send_error(str(exc), 400)
    return True
