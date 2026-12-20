"""Small, owner-scoped projection of the existing append-only speech record."""

import persistence as db


def recent_exchanges(seed: int, participant: str, target: str, *, traveler: bool) -> list[dict]:
    """Return recorded exchanges in reading order, following credential rotation.

    A named traveler can move. Match the addressee across places, while a
    place's thread is local to that place. Neither query uses a display name
    to determine ownership, or sends back actor identifiers or raw event data.
    """
    where = ("mutation_type = 'AGENT_VOICE' AND json_extract(data, '$.agent') = ?"
             if traveler else "mutation_type = 'PLAYER_SPEAK' AND node_name = ?")
    # Otherwise SQLite may prefer the whole node index for ORDER BY id,
    # walking unrelated events on every visit to a busy room.
    index = 'idx_speech_traveler' if traveler else 'idx_speech_place'
    with db._connection() as conn:
        rows = conn.execute(f"""
            SELECT id, json_extract(data, '$.message'), json_extract(data, '$.reply')
            FROM world_mutations INDEXED BY {index}
            WHERE world_seed = ? AND {where}
              AND actor_identity IN (
                  SELECT mine.actor_identity FROM participant_credentials AS mine
                  WHERE mine.participant_id = ? AND NOT EXISTS (
                      SELECT 1 FROM participant_credentials AS other
                      WHERE other.actor_identity = mine.actor_identity
                        AND other.participant_id <> mine.participant_id
                  )
              )
              AND json_extract(data, '$.redacted') IS NULL
              AND json_type(data, '$.message') = 'text'
              AND json_type(data, '$.reply') = 'text'
            ORDER BY id DESC LIMIT 20
        """, (seed, target, participant)).fetchall()
    return [{"id": row[0], "message": row[1], "response": row[2]} for row in reversed(rows)]
