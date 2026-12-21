Section: Added

- **Reserve a traveler's name across edits** (`server/participant_api.py`,
  `persistence/participants.py`, `server/rooms.py`, `server/websocket.py`,
  `docs/development/discovery-return.md`). The owner asked for editable,
  unique names in Round 6. Two concurrent claims for Rowan and ＲＯＷＡＮ
  produced one save and one editable conflict. Registration, operator
  minting and renaming check current and former names under the same
  Unicode rule. Each participant can hold four distinct names, including
  the current one. Changing case or reusing a name costs no extra slot.
  Minting, renaming and key replacement guard against a display name
  that would hide the player's new Speak turns. The participant and key
  stay the same. Live rosters follow the new name, respecting blocks.
  Older chat and world entries keep the name used at the time.
  **Verified:** 26 name and speech tests passed, including attempts to
  take the last slot concurrently, a rejected fifth name, reuse after key
  rotation, local moderation and the privacy filter for keyless turns. The
  163 socket and room tests covered live tabs and join races. The schema-35 upgrade
  fixture preserves saved position, consent, notebook and recorded speech.
  A full-suite upgrade check caught the new table missing its SQLite
  row identifier. With ordinary row storage restored, 35 schema, name
  and wheel-inventory tests passed, including that upgrade check.
  Ruff passed. See the PR for full checks and browser integration.
  **Irreversibility check:** migration 0036 adds the operational table
  `participant_former_names` for the owner-requested uniqueness check.
  It starts empty and holds at most three former names per participant.
  No backfill, history rewrite, new chronicle write path,
  birth or golden change, world metadata pin or era bank change. Follow
  the launch rehearsal in fly-deployment §8. Keep writers compatible with
  schema 36 after upgrade. The owner must review this step before merge.
