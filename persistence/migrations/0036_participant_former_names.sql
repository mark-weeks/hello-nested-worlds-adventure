-- A past spelling can still identify the author of a recorded line. Keep it
-- reserved to that participant when their display name or credential changes.
-- Existing names stay in invite_keys. No backfill or history rewrite.
CREATE TABLE participant_former_names (
    participant_id TEXT NOT NULL REFERENCES participants(id),
    name TEXT NOT NULL,
    PRIMARY KEY (participant_id, name)
) WITHOUT ROWID;
