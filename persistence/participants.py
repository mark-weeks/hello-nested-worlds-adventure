"""Participant ownership separate from credentials and immutable world history."""
from __future__ import annotations

from contextlib import closing
import json
import secrets
import sqlite3

import persistence as db

# Stable profile IDs. Artwork may change without rewriting a saved choice.
AVATARS = (
    "lantern", "leaf", "star", "river",
    "moth", "fox", "whale", "owl",
    "compass", "key", "lyre", "prism",
    "pilot", "scribe", "scout", "weaver",
)


class Unauthorized(ValueError):
    pass


def _ensure(conn, digest):
    row = conn.execute(
        "SELECT participant_id FROM participant_credentials WHERE credential_digest=?",
        (digest,)).fetchone()
    if row:
        return row[0]
    participant = secrets.token_hex(16)
    conn.execute("INSERT INTO participants(id) VALUES (?)", (participant,))
    conn.execute("""INSERT INTO participant_credentials
        (credential_digest, participant_id, actor_identity) VALUES (?, ?, ?)""",
        (digest, participant, digest[:16]))
    return participant


# Live means not revoked and not sanctioned (migration 0029). A sanctioned
# participant is refused here exactly as a revoked one is, so journal,
# profile and Ideas read the same "current personal invite" refusal and
# never learn why. Their data stays; the same credential resolves to the
# same participant once the sanction ends.
_LIVE_INVITE = ("SELECT name FROM invite_keys WHERE key=? AND revoked_at IS NULL "
                f"AND {db._UNSANCTIONED}")


def require_live_credential(conn, key: str) -> tuple[str, str]:
    """Return digest and name for a live key on this connection, without enrolling.

    Call within the caller's read connection or write transaction so consent
    and identity use exactly the same revocation and sanction rules.
    """
    if not key:
        raise Unauthorized("A current personal invite is required.")
    digest = db._credential_digest(key)
    row = conn.execute(_LIVE_INVITE, (digest,)).fetchone()
    if not row:
        raise Unauthorized("A current personal invite is required.")
    return digest, row[0]


def identify(key: str) -> dict:
    """Always require a live invite, including in otherwise ungated local mode.

    Every authenticated read (situation polls, act pre-flight, journal,
    profile) passes through here, so the steady state must not queue behind
    the single SQLite writer: a known credential is resolved on a plain
    connection, and the write transaction is entered only on first use.
    """
    db.init_db()
    with db._connection() as conn:
        digest, name = require_live_credential(conn, key)
        known = conn.execute(
            "SELECT participant_id FROM participant_credentials WHERE credential_digest=?",
            (digest,)).fetchone()
    if known:
        return {"id": known[0], "name": name}
    with db.transaction() as conn:
        # Re-read under the write lock: a revocation may have landed between reads.
        digest, name = require_live_credential(conn, key)
        participant = _ensure(conn, digest)
    return {"id": participant, "name": name}


# One current and up to three former names per participant, across key rotations.
NAME_LIMIT = 4


class NameLimitReached(ValueError):
    """A new claim would exceed this participant's name allowance."""


class ReservedName(ValueError):
    """The name belongs to a world identity."""


class StaleName(ValueError):
    """The invitation's name changed after the player opened the editor."""


def validate_name(name: str) -> str:
    """Validate a new player name. The HTTP boundary also screens it locally."""
    from agents.identities import canonical

    if not isinstance(name, str) or not name.strip():
        raise ValueError("A name is required.")
    name = name.strip()
    if len(name) > 32:
        raise ValueError("A name can contain at most 32 characters.")
    try:
        name.encode("utf-8")
    except UnicodeEncodeError:
        raise ValueError("A name must be plain text.") from None
    if not db.name_is_visible_text(name):
        raise ValueError(db.INVISIBLE_NAME_ERROR)
    if canonical(name) is not None:
        raise ReservedName("That name belongs to the world. Choose another name.")
    return name


def _former_names(conn, participant: str) -> list[str]:
    return [row[0] for row in conn.execute(
        "SELECT name FROM participant_former_names WHERE participant_id=? ORDER BY name",
        (participant,))]


def _reserve_previous_name(conn, participant: str, current: str, name: str) -> None:
    """Keep each distinct claim exactly once, inside the rename transaction."""
    requested = db.name_key(name)
    if requested == db.name_key(current):
        return  # Spelling changes need no extra reservation.
    former = {db.name_key(raw): raw for raw in _former_names(conn, participant)}
    if requested in former:
        # The reclaimed name moves to invite_keys. Swap it with the old name
        # so returning never costs a slot or releases a claim to someone else.
        conn.execute("UPDATE participant_former_names SET name=? WHERE participant_id=? AND name=?",
                     (current, participant, former[requested]))
    elif len(former) >= NAME_LIMIT - 1:
        raise NameLimitReached(
            f"You can keep up to {NAME_LIMIT} different names. Choose a name you used before.")
    else:
        conn.execute("INSERT INTO participant_former_names(participant_id, name) VALUES (?, ?)",
                     (participant, current))


def rename(key: str, participant: str, name: str, *, expected_name: str) -> dict:
    """Change just the current display name, preserving attribution and ownership."""
    return rename_with_reservations(key, participant, name, expected_name=expected_name)[0]


def rename_with_reservations(key: str, participant: str, name: str, *,
                             expected_name: str) -> tuple[dict, list[str]]:
    """Report the editor's own remaining claims from the same transaction as the save."""
    name = validate_name(name)
    with db.transaction() as conn:
        # An invitation can rotate, be revoked or become suspended after the
        # request starts. Check ownership again under the same lock as minting.
        digest, current = require_live_credential(conn, key)
        owner = conn.execute("SELECT participant_id FROM participant_credentials "
                             "WHERE credential_digest=?", (digest,)).fetchone()
        if not owner or owner[0] != participant:
            raise Unauthorized("A current personal invite is required.")
        if expected_name != current:
            raise StaleName("Your name has changed in another session. Reload to see your current name.")
        if current != name:
            # Speech history excludes keyless rows where the actor is the display name.
            if db.name_key(name) == digest[:16] or any(
                    claim["key"] != digest for claim in db._name_claims(conn, name)):
                raise db.NameUnavailable(f"the name {name!r} is already registered")
            _reserve_previous_name(conn, participant, current, name)
            conn.execute("UPDATE invite_keys SET name=? WHERE key=?", (name, digest))
        return {"id": participant, "name": name}, _former_names(conn, participant)


def rotate(credential: str, replacement: str) -> dict:
    """Operator-only replacement, by secret or unique digest prefix; atomic."""
    if not replacement.startswith("nw_") or len(replacement) < 35:
        raise ValueError("Replacement must be a newly generated personal key.")
    with db.transaction() as conn:
        digest = db._credential_digest(credential)
        rows = conn.execute("SELECT key, name FROM invite_keys WHERE key=? AND revoked_at IS NULL",
                            (digest,)).fetchall()
        prefix = credential.strip().rstrip("…")
        if not rows and len(prefix) >= 12 and all(c in "0123456789abcdef" for c in prefix):
            rows = conn.execute("""SELECT key, name FROM invite_keys
                WHERE key LIKE ? AND revoked_at IS NULL""", (prefix + "%",)).fetchall()
        if len(rows) != 1:
            raise ValueError("No single active credential matched; nothing changed.")
        digest, name = rows[0]
        participant = _ensure(conn, digest)
        new_digest = db._credential_digest(replacement)
        if new_digest[:16] == db.name_key(name):
            raise ValueError("Choose a different replacement credential.")
        # Never merge independently issued accounts or resurrect an old alias.
        if conn.execute("SELECT 1 FROM participant_credentials WHERE credential_digest=?",
                        (new_digest,)).fetchone():
            raise ValueError("Replacement credential has already been used.")
        conn.execute("""INSERT INTO participant_credentials
            (credential_digest, participant_id, actor_identity) VALUES (?, ?, ?)""",
            (new_digest, participant, new_digest[:16]))
        conn.execute(f"UPDATE participant_credentials SET replaced_at={db._NOW} WHERE credential_digest=?",
                     (digest,))
        # Resume, name and budget configuration stay on the same operational row.
        # The group this player joined through follows the key (migration 0037).
        # Moved by hand, delete then re-insert: SQLite foreign keys are off
        # here, so nothing would carry or check the row for us.
        group = conn.execute("SELECT group_name FROM invite_key_groups WHERE key=?", (digest,)).fetchone()
        conn.execute("DELETE FROM invite_key_groups WHERE key=?", (digest,))
        conn.execute("UPDATE invite_keys SET key=? WHERE key=?", (new_digest, digest))
        if group:
            conn.execute("INSERT INTO invite_key_groups (key, group_name) VALUES (?, ?)", (new_digest, group[0]))
    return {"id": participant, "name": name}


def actor_aliases(identity: str) -> list[str]:
    """Explicit operator-established lineage only; no display-name inference."""
    db.init_db()
    with db._connection() as conn:
        owners = conn.execute("""SELECT DISTINCT participant_id FROM participant_credentials
            WHERE actor_identity=?""", (identity,)).fetchall()
        if len(owners) != 1:
            return [identity]
        return [r[0] for r in conn.execute("""SELECT actor_identity FROM participant_credentials
            WHERE participant_id=? ORDER BY created_at, credential_digest""", (owners[0][0],))]


# A profile has a name only while one of its participant's credentials is
# live: not revoked and not sanctioned. A sanctioned player's profile reads
# as unavailable to everyone, exactly as a revoked player's does, and is
# visible again once the sanction is lifted or expires. The owner view needs
# no exception: a sanctioned player cannot reach it, because the invite gate
# and `identify` refuse their credential first. `_UNSANCTIONED` correlates on
# the outer `invite_keys`, so that table is not aliased here.
_PROFILE_NAME = ("SELECT invite_keys.name FROM invite_keys JOIN participant_credentials c "
                 "ON c.credential_digest=invite_keys.key WHERE c.participant_id=? "
                 f"AND invite_keys.revoked_at IS NULL AND {db._UNSANCTIONED} LIMIT 1")


def profile(participant: str, *, owner=False, editor=False) -> dict:
    db.init_db()
    with db._connection() as conn:
        # Keep the current name and its reserved alternatives in the same
        # snapshot if another tab swaps them while this editor is opening.
        if owner and editor and not conn.in_transaction:
            conn.execute("BEGIN")
        row = conn.execute("""SELECT bio, goals, avatar, published, home_seed, home_node
            FROM participant_profiles WHERE participant_id=?""", (participant,)).fetchone()
        name = conn.execute(_PROFILE_NAME, (participant,)).fetchone()
        if owner and editor:
            former = _former_names(conn, participant)
    if not name:
        raise ValueError("That profile is unavailable.")
    result = {"id": participant, "name": name[0], "bio": "", "goals": "",
              "avatar": "lantern", "published": False}
    if row and (owner or row[3]):
        result.update(bio=row[0], goals=row[1], avatar=row[2], published=bool(row[3]))
    if owner:
        result["home"] = {"seed": row[4], "node": row[5]} if row and row[5] else None
        if editor:
            result["former_names"] = former
    return result


def validate_profile(data: dict) -> tuple[str, str, str, bool]:
    """``(bio, goals, avatar, published)`` for a profile save, or ValueError.

    The one shape check for a save: the route runs it before any screen, so
    only a valid request whose visibility is Boolean ``True`` can reach the
    classifier, and :func:`save_profile` runs it again before writing.
    """
    bio, goals = data.get("bio", ""), data.get("goals", "")
    avatar, published = data.get("avatar", "lantern"), data.get("published", False)
    if not isinstance(bio, str) or len(bio) > 500 or not isinstance(goals, str) or len(goals) > 500:
        raise ValueError("Bio and goals may each contain up to 500 characters.")
    if not isinstance(avatar, str) or avatar not in AVATARS or not isinstance(published, bool):
        raise ValueError("Choose an available avatar and profile visibility.")
    return bio, goals, avatar, published


def save_profile(participant: str, data: dict) -> dict:
    bio, goals, avatar, published = validate_profile(data)
    with db.transaction() as conn:
        conn.execute(f"""INSERT INTO participant_profiles(participant_id,bio,goals,avatar,published)
            VALUES (?,?,?,?,?) ON CONFLICT(participant_id) DO UPDATE SET
            bio=excluded.bio,goals=excluded.goals,avatar=excluded.avatar,
            published=excluded.published,updated_at={db._NOW}""",
            (participant, bio, goals, avatar, int(published)))
    return profile(participant, owner=True)


def set_avatar(participant: str, avatar) -> dict:
    """Change the preset avatar alone, in one statement.

    A whole-profile save sends back whatever bio, goals and visibility the
    caller last read, so a save made elsewhere in between would be undone.
    This touches no other column and carries no free text to screen.
    """
    if not isinstance(avatar, str) or avatar not in AVATARS:
        raise ValueError("Choose an available avatar.")
    with db.transaction() as conn:
        conn.execute(f"""INSERT INTO participant_profiles(participant_id,avatar)
            VALUES (?,?) ON CONFLICT(participant_id) DO UPDATE SET
            avatar=excluded.avatar,updated_at={db._NOW}""", (participant, avatar))
    return profile(participant, owner=True)


def set_home(participant: str, seed: int, node: str | None):
    with db.transaction() as conn:
        conn.execute(f"""INSERT INTO participant_profiles(participant_id,home_seed,home_node)
            VALUES (?,?,?) ON CONFLICT(participant_id) DO UPDATE SET
            home_seed=excluded.home_seed,home_node=excluded.home_node,updated_at={db._NOW}""",
            (participant, seed if node else None, node))


def notes(participant: str, seed: int) -> list[dict]:
    db.init_db()
    with db._connection() as conn:
        rows = conn.execute("""SELECT id,node_name,text,updated_at FROM journal_notes
            WHERE participant_id=? AND world_seed=? ORDER BY updated_at DESC,id LIMIT 100""",
            (participant, seed)).fetchall()
    return [dict(zip(("id", "node", "text", "updated_at"), row)) for row in rows]


def save_note(participant: str, seed: int, node: str, text: str, note_id: str) -> None:
    if not isinstance(text, str) or len(text) > 2000:
        raise ValueError("A note may contain up to 2,000 characters.")
    if not isinstance(note_id, str) or not 8 <= len(note_id) <= 80:
        raise ValueError("A stable note identifier is required.")
    with db.transaction() as conn:
        existing = conn.execute("SELECT participant_id,world_seed FROM journal_notes WHERE id=?",
                                (note_id,)).fetchone()
        if existing and existing != (participant, seed):
            raise ValueError("That note is unavailable.")
        if not text.strip():
            conn.execute("DELETE FROM journal_notes WHERE id=? AND participant_id=?", (note_id, participant))
            return
        count = conn.execute("SELECT COUNT(*) FROM journal_notes WHERE participant_id=? AND world_seed=?",
                             (participant, seed)).fetchone()[0]
        if not existing and count >= 100:
            raise ValueError("This journal holds 100 notes. Edit or remove one first.")
        conn.execute(f"""INSERT INTO journal_notes(id,participant_id,world_seed,node_name,text)
            VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
            node_name=excluded.node_name,text=excluded.text,updated_at={db._NOW}""",
            (note_id, participant, seed, node, text))


def recap(participant: str, seed: int) -> list[dict]:
    """Recent consequences at saved places or explicitly joined situations; no note text."""
    db.init_db()
    with db._connection() as conn:
        places = conn.execute("""WITH joined AS (
                SELECT DISTINCT s.id,s.opened_event_id,s.commitment_event_id,s.outcome_event_id
                FROM situations s JOIN situation_discoveries d ON d.situation_id=s.id
                WHERE d.participant_id=? AND s.world_seed=?
            ), linked_events AS (
                SELECT opened_event_id AS id FROM joined
                UNION SELECT commitment_event_id FROM joined
                UNION SELECT outcome_event_id FROM joined
                UNION SELECT w.event_id FROM situation_work w JOIN joined j ON j.id=w.situation_id
                UNION SELECT f.event_id FROM situation_followups f JOIN joined j ON j.id=f.situation_id
            )
            SELECT node_name FROM journal_notes WHERE participant_id=? AND world_seed=?
            UNION SELECT home_node FROM participant_profiles WHERE participant_id=? AND home_seed=?
            UNION SELECT m.node_name FROM linked_events e
                CROSS JOIN world_mutations m NOT INDEXED
                WHERE m.id=e.id AND m.world_seed=?""",
            (participant, seed, participant, seed, participant, seed, seed)).fetchall()
        # Completed receivers only: a queued next hop names a destination the
        # participant has not yet seen (ADR-028), so it stays out of the recap.
        intervention_places = conn.execute("""SELECT node_name FROM interventions WHERE participant_id=? AND world_seed=?
            UNION SELECT w.node_name FROM intervention_work w JOIN interventions i ON i.id=w.intervention_id
            WHERE i.participant_id=? AND i.world_seed=? AND w.status='completed'""", (participant, seed, participant, seed)).fetchall()
        places = list(set(places + intervention_places))
        # The partial material index skips chatter even at the same saved place.
        # Each place contributes at most eight candidates in event order.
        rows = []
        for (node,) in places:
            if node is not None:
                rows.extend(db._history_read(conn,
                    """SELECT id,node_name,mutation_type,data FROM world_mutations
                    INDEXED BY idx_world_mutations_material_node
                    WHERE world_seed=? AND node_name=? AND delta IS NOT NULL
                    ORDER BY id DESC LIMIT 8""", (seed, node),
                    index="idx_world_mutations_material_node").fetchall())
        rows = sorted(rows, key=lambda row: row[0], reverse=True)[:8]
    projected = {r['id']: r for r in db.presented_mutations(seed, [row[0] for row in rows])}
    changes = []
    for event_id, node, _, raw in rows:
        narration = projected.get(event_id, {}).get("narration") or {}
        change = {"event_id": event_id, "node": node,
                  "text": narration.get("text") or json.loads(raw).get("flavor")
                  or "A recorded change reached this place."}
        # Compact and group only authored narrations with their recorded
        # evidence. A flavor that looks like a source reference is still prose.
        if narration.get("text"):
            change["phase"] = narration["phase"]
            change["source_event_id"] = narration.get("source_event_id")
        changes.append(change)
    return changes



def has_visited(participant, seed, node):
    db.init_db()
    with db._connection() as conn:
        return bool(conn.execute("""SELECT 1 FROM invite_keys i JOIN participant_credentials c
            ON c.credential_digest=i.key WHERE c.participant_id=? AND i.last_seed=? AND i.last_node=?
            UNION SELECT 1 FROM world_mutations m JOIN participant_credentials c
            ON c.actor_identity=m.actor_identity WHERE c.participant_id=? AND m.world_seed=?
            AND m.node_name=? AND m.mutation_type IN ('PLAYER_MOVE','PLAYER_JOIN') LIMIT 1""",
            (participant, seed, node, participant, seed, node)).fetchone())


# Keep a Journal request bounded even with a long history or a restored
# schema lacking the actor index. Never turn a partial count into a badge.
_ACHIEVEMENT_SQL_STEPS = 2_000_000


def achievements(participant: str, seed: int) -> dict | None:
    """Direct answers and first lightings by this participant in this world.

    Only the answer that solved a question is a solve. A renewal is a new
    question, a mirrored twin is not. The finisher owns the lighting receipt.
    Use all explicitly linked credentials, excluding ambiguous actor keys.
    Keyless play stored the display name itself as actor. Even a digest-shaped
    name is no evidence of ownership. A missing display name on an untouched
    row implies a credential (keyless anonymous play has no actor), but an
    operator may have scrubbed that name on a redacted row before the explicit
    name_scrubbed marker existed. Leave those ambiguous receipts out.
    Counts and the newest eight receipts come from one read snapshot.
    """
    db.init_db()
    steps = 0

    def exhausted():
        nonlocal steps
        steps += 1000
        return steps >= _ACHIEVEMENT_SQL_STEPS

    with closing(db._connect()) as conn:
        conn.set_progress_handler(exhausted, 1000)
        try:
            rows = conn.execute(f"""
                SELECT id, node_name, mutation_type, recorded_at,
                       SUM(mutation_type='PUZZLE_SOLVED') OVER (),
                       SUM(mutation_type='CONSTELLATION_COMPLETE') OVER ()
                FROM world_mutations
                WHERE world_seed=?
                  AND mutation_type IN ('PUZZLE_SOLVED','CONSTELLATION_COMPLETE')
                  AND actor_identity IN (
                      SELECT mine.actor_identity FROM participant_credentials AS mine
                      WHERE mine.participant_id=? AND NOT EXISTS (
                          SELECT 1 FROM participant_credentials AS other
                          WHERE other.actor_identity=mine.actor_identity
                            AND other.participant_id<>mine.participant_id))
                  AND (player_name<>actor_identity OR (
                      player_name IS NULL AND json_extract(data, '$.redacted') IS NULL
                      AND json_extract(data, '$.name_scrubbed') IS NULL))
                  AND {db._ORIGIN_HERE}
                  AND json_extract(data, '$.agent') IS NULL
                  AND json_extract(data, '$.entangled_with') IS NULL
                  AND ((mutation_type='PUZZLE_SOLVED' AND json_type(data, '$.puzzle')='text')
                    OR (mutation_type='CONSTELLATION_COMPLETE' AND json_extract(data, '$.children') IS NOT NULL))
                ORDER BY id DESC LIMIT 8""", (seed, participant)).fetchall()
        except sqlite3.OperationalError as exc:
            if steps >= _ACHIEVEMENT_SQL_STEPS and str(exc) == "interrupted":
                return None
            raise
    return {
        "solved": rows[0][4] if rows else 0,
        "constellations": rows[0][5] if rows else 0,
        "recent": [{"id": row_id, "node": node, "recorded_at": date,
                    "kind": "solve" if kind == "PUZZLE_SOLVED" else "constellation"}
                   for row_id, node, kind, date, *_ in rows],
    }
