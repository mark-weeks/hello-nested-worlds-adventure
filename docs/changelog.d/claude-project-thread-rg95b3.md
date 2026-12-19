Section: Fixed

- **A sealed room's label, its gate and its renewal now count only solves made at
  the room, a threshold no longer shows what is inside, and the round 5
  playtest's other findings are fixed**
  (`persistence/__init__.py`, `causality/wiring.py`, `server/imageprompt.py`,
  `consciousness/__init__.py`, `multiverse/effects.py`, `multiverse/description.py`,
  `persistence/interventions.py`, `frontend/src/App.jsx`,
  `frontend/src/components/{SceneView,TextPanel,Interact,Wayback,Chronicle}.jsx`,
  `frontend/src/{drafts,feed,panelRows,mutations,auth}.js`,
  `static/{navigation,interface,nodeart,clientlogic}.js`, `static/guide.html`,
  `static/app/`, `tests/test_round5_playtest.py`,
  `frontend/e2e/round5-playtest.spec.js`). Owner direction, 19 Dec: fix all 18
  findings of the round 5 playtest (Claude-test, Codex and Grok Bot on the
  staging twin). Codex and Grok Bot both met a room whose passage read
  "Seal open" and whose Conditions read "seal: open" while entry was refused. The
  cause: every hop of a solve's ripple is chronicled at the node it reaches as a
  `PUZZLE_SOLVED` row carrying the origin's payload, and three readers took such
  a row for a solve of that node. The label (`nodes_solved_since_rearm`) opened
  when a region's solve rippled into its rooms. The renewal count
  (`_maybe_rearm`) re-armed rooms nobody had solved, which is how a tester met
  "Renewal 2". The gate's own read (`get_puzzle_solve`) keeps a 20-row window
  that ripples could fill, and every sealed room's puzzle has the same name, so
  a ripple that named it would have opened the door. One rule,
  `persistence._SOLVED_HERE`, now serves all three and the agents' seal signal:
  a solve made here has no queue delivery, no hop number, and a strength of 1.0
  or none. The new tests fail on main at the label (served `sealed` False
  against a closed gate) and pass here; 25 later ripples no longer close a room
  that was solved. Rows already on a world are untouched: a room re-armed by a
  ripple keeps its renewal number.
  The picture prompt for a galaxy now opens with the shape ("A picture of a
  shell galaxy"), eight non-armed shapes have more literal descriptions, and
  those eight list spiral arms under "Never show". All three testers saw arms on
  an elliptical or shell galaxy whose prompt only described its own form.
  `PROMPT_REVISION` moves to `sensory-v3`, so each place's picture is made once
  more on its next view, within the existing daily caps. Whether the image
  model now draws the shape is not verified here: no image route is reachable
  from this environment.
  A place carries six earlier exchanges with a visitor (was three) and is told
  how many older ones there were, and that these turns are its memory of the
  visitor even where the recorded-history window no longer lists them. Codex
  was told "no earlier question is recorded here" sixteen minutes after an
  answer; the cause is inferred from the code (a 50-row history window on a
  busy region, a three-exchange transcript), not reproduced against the model.
  A voice is no longer told it appears as "mineral" "in still air" when the
  place has no material or air (a galaxy repeated both). A planetary system's
  `planet_count` reaches its voice as worlds in orbit, not as enterable places.
  A solve now clears `disturbed` as an alert already cleared `stabilized`, so a
  place does not read as both. A planet's sentence counts "people" and says
  "no one lives here" at zero.
  In the client, all three testers saw a sealed room's generated interior and
  the list of what it holds while the text said it was out of reach. Standing
  at a threshold now draws the place the player is actually in, hides "Within
  this place" and the room's readings, and says once that what is within stays
  out of reach. The seal notice names the tab that takes the key (on Speak it
  said "answer box below"), and a room that refuses entry is read again so its
  label follows the refusal. Unsent Speak and chat text returns after a reload
  of the tab (`drafts.js`, session storage, dropped under another
  invitation); an earlier browser test asserted the opposite and now asserts
  this. Recent events show one line per source action with a count of the
  other places it reached, preferring the arrival at the reader's own place:
  one action had filled the feed with twenty near-identical lines. "×1.00" is
  gone and weaker events read "felt at N% strength". Replay History's readings
  are no longer cut to a 21 px strip, and nested values read as words, not
  JSON. Readings carry units and grouped digits (gravity in g, stellar density
  with the range galaxies begin in, "worlds in orbit"), the "Reward:" line reads as a
  sentence, the cosmic-scale cue line drops "mineral" and "still atmosphere"
  where a place has neither, the drawn galaxy follows eight non-spiral shapes
  (the spiral path and its pinned digest are unchanged), a finished action
  "takes hold" where "settles" had meant both its first effect and its end,
  Chronicle times are local, a new arrival gets one optional first step it can
  hide, and a player's own row leaves Travelers. Three reports did not
  reproduce locally and are unchanged: the root label clipped at 1,920 px, an
  unclickable map dot, and a blank scene after leaving the map. Not changed:
  "inhabitant" in the participation notice (policy text) and regions that
  share a condition phrase (born content).
  Codex's executing review of the first ready head found five things, all
  reproduced and fixed here. Renewal compared lifetime counts of solves and
  renewals, so on a world that already holds a renewal written for a ripple, a
  really solved room stayed open through the next material disturbance, and
  two solves in one epoch renewed an unsolved one; it now asks whether a solve
  made here is later than the last renewal (`solved_here_since_rearm`), and
  two new tests fail on the earlier head. This batch's own first renewal test
  sent its alert down a path that never renews and so proved nothing; it now
  uses the recording handler. A feed folded at backfill kept only the newest
  arrival's words, so after a reload the arrival at the reader's place could
  read as "1 other place"; each counted place keeps its line. The sealed
  room's row is left out of "Conditions when this question opened" and Replay
  History waits for entry. A recipient chosen by hand after a traveler's Speak
  shortcut is kept across tabs. Stellar density had read "on a scale of 50 to
  500" for 525.
  A second review (Claude) added two: the cue line had gone empty on every
  planet, whose air is its `sky` (74 planets on seed 382, by the reviewer's
  count), so the line now also shows `sky` and whatever the senses read out of
  geometry, biome or aspect; and a hop row from 4 to 7 July 2026 that carries
  only `_origin` still read as a solve made here, so `_SOLVED_HERE` excludes
  it. Ripple rows from before 4 July carry no mark and cannot be told apart;
  the staging twin was first deployed on 13 December 2026, so it holds none.
  **Verified:** `./scripts/check.sh` with `ENFOLDED_E2E=1` on the merge of main
  at `b1bfba0`: Ruff clean, 4,796 Python passed and 4 skipped, 428 Vitest,
  bundle fresh, installed-wheel smoke passed, Playwright 198 passed and 9
  failed. One of the nine is `core-loop-keyboard.spec.js:148`, which also
  fails on main. The other eight asserted displays this batch changes (a bare
  density figure, an unfolded arrival line, an empty Speak box after reload);
  after the tests and the fold preference were corrected, those eight and the
  four new round 5 tests passed (17 of 17 in `delivery`, `history`,
  `reporting:570` and `round5-playtest`), with 429 Vitest. After the review
  fixes: Ruff clean, 308 Python in the eleven affected suites, 431 Vitest,
  bundle rebuilt, and 48 of 48 Playwright in `delivery`, `history`,
  `reporting`, `round4-playtest`, `round5-playtest`, `map-seal` and `wayback`.
  After the second review's fixes: Ruff clean, 16 round 5 tests and 179
  Python in five neighbouring suites, 431 Vitest, bundle rebuilt, Playwright
  24 of 24 in `round5-playtest`, `ux`, `map-seal` and `smoke`, 8 of 8 in
  `expressive`. Codex's re-review then found that the recipient fix reused a
  shortcut number after travel, so a second shortcut addressed the first
  traveler; shortcuts are now numbered for the life of the page, and a browser
  test that fails without the change asserts the recipient in the request
  sent (431 Vitest, 25 of 25 Playwright in `reporting`, `round4-playtest` and
  `ai-speech-disclosure`). The full suite was not repeated after these
  corrections.
  **Irreversibility check:** none — no migration, no golden re-pin, no generator
  or era-bank change, no new `world_mutations` write path (three reads narrowed,
  one read added). `compute_event_effects` adds `disturbed: False` to the delta
  an existing solve row already carries; history is reconstructed from stored
  deltas, so earlier rows read as before.
