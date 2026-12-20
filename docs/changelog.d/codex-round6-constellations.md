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
  incoming ripples or a mirrored twin.
  **Verified:** 27 focused Python tests passed on the initial implementation.
  **Irreversibility check:** none — existing atomic completion writes and history
  remain in place. No migration, new write path, generator pin or born-world change.
