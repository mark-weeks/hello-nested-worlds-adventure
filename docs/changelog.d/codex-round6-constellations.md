Section: Fixed

- **A puzzle now shows its shared constellation and the Journal keeps personal credit**
  (`server/world_mechanics.py`, `server/handlers.py`, `persistence/participants.py`,
  `server/participant_api.py`). For the owner's Round 6 request, each room and
  planetary system reports the same current member solves as its region or galaxy.
  One incoming echo could previously masquerade as a lighting and suppress the
  local one. Only the local completion now counts. Renewal lowers current progress
  while preserving the first lighting. The private Journal counts direct answers
  and first lightings finished by the participant across linked invites in this
  world, with eight recent receipts. No credit comes from names, ambient solves,
  incoming ripples or a mirrored twin. An older set whose every child was solved
  but whose first lighting was blocked by an echo stays unlit. Reads and repeat
  answers never backfill history or confer credit. After renewal the solver who
  completes the set earns its first recorded lighting. Each set reads renewal
  counts for just its members in one query. A display name matching the actor
  key or a scrubbed name makes personal credit unverifiable, so the Journal
  omits that receipt and preserves the shared result.
  Land after #229 for the participant credit index. Without it a 250,000-event
  fixture hit the read limit. With it the Journal counted 2,500 answers and
  returned the latest eight receipts.
  **Verified:** Ruff, 57 focused Python tests and 17 fragment checks passed.
  The initial local full run had 4,881 passes, one skip and one moderation
  WebSocket timeout. That case passed in the focused rerun. The revised branch
  has no local full-suite, Vitest, bundle, installed-wheel or browser result.
  **Irreversibility check:** none — existing atomic completion writes and history
  remain in place. No migration, new write path, generator pin or born-world change.
