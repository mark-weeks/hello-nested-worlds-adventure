Section: Fixed

- **A settled place no longer shows a second badge for an old disturbance**
  (`multiverse/utils.py`, `causality/wiring.py`, `causality/staging.py`,
  `tests/test_live_conditions.py`). Round 7 found both conditions active
  in Hidden Crown Chamber and on both object passages. Alerts have always
  cleared stabilization. Before #225, a later solve left the disturbance
  set. Live readers and event handlers now treat that pair as settled.
  Wayback retains both flags at the original step.
  **Verified:** Ruff and 64 focused tests passed. The two legacy checks
  that failed before the fix now agree on the room and child across
  `/world`, `/node`, descriptions and voice. A strength 0.1 hop on a
  cache-only place produced one settled broadcast and zero material deltas.
  **Irreversibility check:** none — only live reads and the inputs to existing
  transitions change. No migration, golden re-pin, new chronicle writer,
  history rewrite, world metadata or era bank change.
