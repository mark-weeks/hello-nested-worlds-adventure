Section: Fixed

- **Keep drafts through travel and make the world map and action receipts readable**
  (`frontend/src/App.jsx`, `frontend/src/components/`, `frontend/src/panelRows.js`,
  `static/navigation.js`, `static/interventions.js`, `static/clientlogic.js`).
  In round 4 Grok Bot lost unsent text at a seal. Both testers saw an action
  appear to arrive and then start another wait. A draft now stays in Speak
  while moving or opening a puzzle, in memory for the current viewer. Speak
  and traveler chat keep their drafts when that viewer reconnects. A change
  of viewer clears unsent text, held lines and private replies. Receipts
  distinguish a due effect from an observed arrival and name the origin even
  when folded. The world map marks a sealed threshold as outside. Nearby cards
  keep the curved tree and highlight the path in panels at least 40rem wide.
  Arrow keys reveal levels that do not fit. Whole-world labels use the zoom
  bounds and shortlist from #223, then fit measured names inside the map frame.
  Passages draw the arrow even when the font lacks it. Readings include units,
  history names travelers, and the roster and event feed share a More disclosure
  for eligible Block and Report actions. The Ideas board waits for a refusal
  before showing invite instructions (Grok C33, `static/ideas.html`).
  Review caught three regressions. At 1920 px an Atom had lost its links.
  Fitting all eleven levels then split “SubatomicParticle” across lines.
  With 10rem columns, the same view shows levels 3–11, the label fits on
  one line and the gaps between cards grew from 14 to 20 px. At 2304 px
  all eleven levels fit. Replay History keeps every saved property,
  including the aspect and puzzle flag. If Speak
  fails after travel, the line returns to the same viewer's empty draft unless
  they edited it, sent again or explicitly switched recipients.
  **Verified:** Before the fix, Chromium showed a 38 px cut at 1180 px and
  47 px at 1097 px. Selected labels and nearby cards now fit at 390, 1097,
  1180 and 1920 px. The original #223 resize test passed unchanged. A new
  viewer-switch check failed on the retained chat draft before the fix and
  passed afterward. Ten focused browser journeys passed, one on isolated
  rerun after a timeout. The large-map unit test timed out under load, so
  it now checks all four boundaries using the extrema of all points. All
  401 Vitest tests passed. After review, 54 Python tests, Ruff, the bundle
  comparison and installed-wheel smoke passed. The deep map had no horizontal
  cuts or overlapping cards at 390, 1097, 1180, 1440 or 1920 px. Browser tests
  also covered failed sends and the aspect at birth. See the PR for full results.
  **Irreversibility check:** none — presentation, local interaction, tests,
  design notes and rebuilt assets only. No birth or golden changes, migrations,
  new `world_mutations` writes, world-meta pins or era bank edits.
