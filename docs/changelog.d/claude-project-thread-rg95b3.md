Section: Fixed

- **A sealed room's label, its gate and its renewal now count only solves made at
  the room, and the round 5 playtest's other server findings are fixed**
  (`persistence/__init__.py`, `causality/wiring.py`, `server/imageprompt.py`,
  `consciousness/__init__.py`, `multiverse/effects.py`, `multiverse/description.py`,
  `tests/test_round5_playtest.py`). Owner direction, 19 Dec: fix all 18 findings of
  the round 5 playtest (Claude-test, Codex and Grok Bot on the staging twin); this
  entry is the server half. Codex and Grok Bot both met a room whose passage read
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
  **Verified:** `./scripts/check.sh` exit 0: Ruff clean, 4,794 Python passed
  and 4 skipped, 401 Vitest, bundle fresh, installed-wheel smoke passed.
  Playwright not run (no client change in this half).
  **Irreversibility check:** none — no migration, no golden re-pin, no generator
  or era-bank change, no new `world_mutations` write path (three reads narrowed,
  one count added). `compute_event_effects` adds `disturbed: False` to the delta
  an existing solve row already carries; history is reconstructed from stored
  deltas, so earlier rows read as before.
