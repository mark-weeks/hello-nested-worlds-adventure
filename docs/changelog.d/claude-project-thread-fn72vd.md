Section: Changed

- **Twelve travelers get twelve voices, two places of one scale stop sounding like one, and the cast takes turns walking** (`consciousness/__init__.py`,
  `server/heartbeat.py`, `tests/test_consciousness.py`, `tests/test_roster.py`,
  `tests/test_heartbeat.py`, `tests/test_banter.py`, `tests/conftest.py`). Owner direction from the 15 December staging notes: the
  owner met seven travelers split 2/2/2/1 and found that places and travelers all
  spoke alike. The roster was already 3/3/3/3; the uneven sample came from
  `rng.choice` picking one walker per tick with no turn-taking. Each world now keeps a
  shuffled bag of the walking cast in process memory, so all twelve walk before anyone
  repeats, a benched name is filtered out on every draw, and a new deal never opens
  with the member who closed the last. The sameness had four causes in the prompts. A
  traveler's call carried only its name and archetype, so twelve travelers shared four
  two-sentence descriptions: `CAST_VOICES` now gives each one a sheet (rhythm,
  vocabulary, what it notices, its roster tic), sent in that traveler's own dynamic
  block. Places differed only by scale: `place_temperament` picks one of eight
  temperaments by a keyed hash of the node's name at voice time, with a mood line from
  `disturbed`, `stabilized` and `danger_level`; across the 344 Rooms of seed 42 at
  depth 7 the eight fall between 37 and 54 each. Every speaker was held to one
  sentence count and every exemplar ended on an aphorism: the archetypes and scales
  now carry their own cadences, six scale exemplars and three archetype exemplars were
  reshaped, and the agent bible says the scale notes are the places' voice, not the
  traveler's. Measured prompt growth, at the module's 4 characters per token: the
  world bible 18,880 to 19,277 characters and the agent bible 18,350 to 18,866 (cached
  prefix, about 100 and 130 tokens); the dynamic block grows by about 45 tokens for a
  place (64 with a mood line) and 91 on average for a traveler (102 at most). That is
  about 3% more input for a place reply and 5% for a traveler reply, above the 2%
  estimated to the owner before the work. One of 4,697 Python tests failed on the
  first full run: `tests/test_banter.py` pinned an rng seed to the old single draw, so
  it now uses a seed that takes the companion branch under the shuffled deal, and
  `tests/conftest.py` clears the walking order between tests. No model was called: whether the voices
  differ by ear is unverified until the owner hears them on the staging twin.
  **Verified:** `./scripts/check.sh` locally; results are in the pull request
  description.
  **Irreversibility check:** none — no migration, no golden re-pin, no new
  `world_mutations` write path, no world-meta pin and no era bank edit; the diff is
  prompt text, a name-keyed read-time choice that touches no stored row or generator
  bank, and an in-memory walking order.
