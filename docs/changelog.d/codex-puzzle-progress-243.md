Section: Fixed

- **Puzzle shows progress and solver credit in the same place at all eleven
  scales** (`frontend/src/components/Interact.jsx`, `Constellation.jsx`,
  `static/app/`, `static/guide.html`, `puzzles/engine.py`, `frontend/e2e/`).
  A player looking for **Rooms and credit** on a planet had no way to tell
  why it was missing (#243). **Progress and credit** now names the current
  solver when known or marks the question unanswered. Seven scales explain
  that the puzzle stands alone and point to the four with room or system
  lists. The lists stay above the question, even on long boards.
  At the owner’s request, the browser and CLI hide authored puzzle hints.
  The Resonant Word keeps the letter feedback its rules depend on.
  **Verified:** Ruff, 464 Vitest checks, bundle freshness and installed-wheel
  smoke passed. Python reported 4,999 passes and one skip. The skipped
  history check passed separately after fetching the v0.1.1-qa.2 tag.
  The hint change landed during that run, so the 26 answer-withdrawal and
  frontend contract checks also ran separately and passed. Both versions
  of the guide were checked in Chromium. All 40 focused browser tests
  passed with one worker after an earlier two-worker run timed out loading
  the world in a renewal test.
  Keyboard journeys covered all eleven scales at 1440 × 900 and 390 × 844.
  Moving from region to planet cleared the open list, its first finish
  and the region’s own solver. A separate 320 px touch check found no
  horizontal overflow at any scale with normal or doubled text.
  **Irreversibility check:** none — browser and CLI display, bundle, tests and
  documentation only. No migration, chronicle write, birth or golden pin,
  world metadata or era name changed.
