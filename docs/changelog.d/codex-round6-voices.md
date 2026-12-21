Section: Fixed

- **Places remember a turn once and travelers know who answered** (`consciousness/__init__.py`,
  `persistence/__init__.py`, `tests/test_consciousness.py`,
  `docs/evaluation/2026-12-21-voice-inputs.md`). The owner’s Round 6 voice
  follow-up started with a practical question that got an image before an
  answer. In a local capture one room reply appeared twice for the room
  and as “you answered” for Sela. The place now matches its own transcript
  against shared history by local event ID. Each request carries that event
  once, with the place as speaker. Redacted rows contribute neither speech
  nor counts. Travelers get separate field notes and examples. Shared
  authored blocks fell from 13,702 to 3,507 characters. Both prompts ask
  for a plain answer first on practical questions.
  **Verified:** 93 tests passed across the voice, resolution and Round 5
  files, including offline request captures for all 12 cast members. Ruff
  and whitespace checks passed. The cache advisory estimates 4,158 and
  2,118 tokens, both above the default 1,024 reference. No live calls,
  cache hits or output quality measured.
  **Irreversibility check:** none — prompt text and transcript reads only
  in production. Writes in the new tests target temporary databases. No
  migration, new chronicle write path, birth or golden change, world-meta
  pin or era bank change.
