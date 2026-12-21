Section: Fixed

- **Entering an opened room survives reload, and Puzzle points to the next
  unanswered place** (`frontend/src/App.jsx`, `frontend/src/components/`,
  `static/journal.js`, `static/identity.js`, `persistence/participants.py`,
  `persistence/speech.py`, `frontend/e2e/`). All three Round 7 reloads
  after automatic entry lost the room. The position queue now distinguishes
  standing outside from entering, even while the room name stays the same.
  A galaxy or region explains its separate puzzle credit and links to
  unanswered members through the usual seal checks. The whole-world map
  offers search by name or position. Following a roster entry keeps group
  chat selected. Earlier exchanges show their place and local time. The
  name editor counts slots and offers reserved names privately.
  Grok Bot's Journal and Chronicle findings led to folding related arrivals
  under Event details and distinguishing a pending or failed read from an
  empty world history.
  **Verified:** 464 Vitest checks, 36 focused name and participant checks
  and 13 speech-history checks passed. Three Chromium cases covered map
  and scene entry, a missed solve broadcast and consecutive interrupted
  saves. The tab kept the room across both reloads and cleared its
  recovery record after the server acknowledged entry.
  Separate browser runs covered both constellation scales, name reuse,
  Chronicle recovery and map search down to 320 pixels with doubled text.
  See the PR verification record for the combined run.
  **Irreversibility check:** none — existing position and rename operations
  keep their authorization and ownership rules. Other server changes read
  existing records. No migration, chronicle write path, birth or golden
  change, world metadata pin or era bank edit.
