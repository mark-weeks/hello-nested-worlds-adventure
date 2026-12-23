Section: Fixed
Status: Update checklist C2c evidence. The browser and CLI hide authored hints. Stop counting API hints inferred from attempt rows as hints offered to players. Those rows cannot establish hint use. Treat Resonant Word letter feedback as part of the puzzle.

- **Puzzle shows progress and solver credit in the same place at all eleven
  scales** (`frontend/src/components/Interact.jsx`, `Constellation.jsx`,
  `static/app/`, `static/guide.html`, `puzzles/augury.py`, `puzzles/engine.py`,
  `server/handlers.py`, `frontend/e2e/`).
  A player looking for **Rooms and credit** on a planet had no way to tell
  why it was missing (#243). **Progress and credit** now names the current
  solver when known or marks the question unanswered. Seven scales explain
  that the puzzle stands alone and point to the four with room or system
  lists. The lists stay above the question, even on long boards.
  At the owner’s request, the browser and CLI hide authored puzzle hints.
  The Resonant Word keeps the letter feedback its rules depend on.
  Review found that this also hid the Causal Augury’s rules. Every Augury
  now offers the same reference for all 11 upward laws and the 5% cutoff
  before the first guess. It reads the engine’s public rules without using
  the puzzle’s hints, selecting a law for the player or forecasting a route.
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
  After review, 76 focused Python checks and five Chromium tests passed.
  At Amber Willow Fens the law reference was available before the first
  guess and neither of two misses showed a hint. The reference fit at
  1440 px, 390 px and 320 px with doubled text on the narrowest screen.
  **Irreversibility check:** none — the browser and CLI show public rules
  supplied separately from stored questions. No change to puzzle definitions,
  birth or golden pins, migrations, chronicle writes, world metadata or era names.
