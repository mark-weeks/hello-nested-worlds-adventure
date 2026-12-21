Section: Fixed

- **Voices credit the first lighting and travelers weigh different choices** (`consciousness/__init__.py`,
  `persistence/__init__.py`, `server/handlers.py`, `tests/test_constellation_credit.py`).
  In Round 7 a galaxy and a region could name the finisher but denied
  knowing who first lit the set. Both voice routes now read Puzzle’s
  first local lighting even after renewal or ten newer events. A withheld
  record supplies no name, date or reason. Unlit sets without a record
  add no prompt text. Dates carry UTC and the prompts discourage guessing
  the visitor’s local day after Grok Bot saw a one-day discrepancy. All
  four travelers sampled in the same galaxy advised tracing the strain.
  Each archetype now weighs a different choice at a disturbed place,
  without seeing peers’ replies to the same question. The comparison uses
  the original traveler name before formatting.
  **Verified:** 184 focused tests and 32 fragment tests passed, as did
  Ruff and whitespace checks. Offline captures covered both scales, both
  voice routes and all 12 cast members. Review checks covered redaction,
  names that render alike, and synthetic credit in both evaluation paths
  with player database access forbidden. The cache advisory estimates
  4,191 and 2,204 tokens. No live calls, output quality or cache hits
  measured.
  **Irreversibility check:** none — only prompts and read-only projections
  change at runtime. Test writes target temporary databases. No migration,
  new chronicle write path, birth or golden change, world-meta pin or
  era bank change.
