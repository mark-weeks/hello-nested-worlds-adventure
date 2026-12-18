Section: Fixed

- **Keep drafts through travel and make the world map and action receipts readable**
  (`frontend/src/App.jsx`, `frontend/src/components/`, `frontend/src/panelRows.js`,
  `static/navigation.js`, `static/interventions.js`, `static/clientlogic.js`).
  In round 4 Grok Bot lost unsent text at a seal. Both testers saw an action
  appear to arrive and then start another wait. A draft now stays in Speak
  while moving or opening a puzzle, in memory for the current viewer. A saved
  chat log waits until the viewer is confirmed before it appears. Receipts
  distinguish a due effect from an observed arrival and name the origin even
  when folded. The world map marks a sealed threshold as outside. Nearby cards
  stack when space runs out and whole-world labels fit inside the frame.
  Passages draw the arrow even when the font lacks it. Readings include units,
  history names travelers, and the roster and event feed share a More disclosure
  for eligible Block and Report actions. The Ideas board waits for a refusal
  before showing invite instructions (Grok C33, `static/ideas.html`).
  **Verified:** local Chromium showed a 38 px cut at 1180 px and 47 px at 1097 px
  before the fix. Afterward the selected labels fit and cards had no horizontal
  overflow at 390, 1097, 1180 and 1920 px. All 393 frontend tests passed with
  one worker after a timeout under load. Ten delivery and restart journeys plus
  21 map, history, Ideas and control checks passed on disposable worlds.
  Chromium confirmed same-viewer chat recovery, isolation before and after
  viewer confirmation, and draft retention across a deeper journey. The
  arrow correction passed all 186 browser tests on adb47e8. After integrating
  the seal and retry changes from #219, eight affected journeys passed again.
  **Irreversibility check:** none — presentation, local interaction, tests,
  design notes and rebuilt assets only. No birth or golden changes, migrations,
  new `world_mutations` writes, world-meta pins or era bank edits.
