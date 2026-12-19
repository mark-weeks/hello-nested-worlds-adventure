Section: Fixed

- **Scene prompts now describe the galaxy shape, sky and settlement state shown in
  Conditions** (`server/imageprompt.py`, `tests/test_imageprompt.py`,
  `tests/test_image_route_policy.py`). In the fourth playtest Codex saw spiral arms
  on an elliptical galaxy. Grok Bot saw a dark milk white sky and buildings in a
  region without a settlement. The old prompt requested spiral arms at every
  galaxy, told the artist to omit all lights on an uninhabited planet and asked for
  distant structures even without a settlement. Each of ten galaxy shapes now has a
  visual description. A milk white atmosphere stays luminous without assuming a
  time of day. In regions without settlements each room appears as an opening
  with its own lighting. A wide view allows for underground and drowned terrain.
  In a fresh world 382, ten unsettled regions with ruins or abandoned streets
  allow remnants. All 58 other unsettled regions explicitly exclude buildings
  and towns. The prompt and its cache signature changed together for 157 of 4,208
  places (15 galaxies, 74 planets and 68 regions) compared with `f7e49b7`. The
  other 4,051 keys are unchanged. Average prompt size grew from 716.49 to 717.66
  bytes and the maximum from 900 to 947 bytes, below the 1,600-byte assembly
  limit. Changed pictures can regenerate on demand within the existing ceilings.
  No stored pictures were deleted.
  **Verified:** 162 prompt and image route tests passed, covering all twelve
  terrains and three reported scenes with the local provider fixture. Another
  69 related tests and Ruff passed. See the PR for full-suite results.
  Real image output awaits staging review.
  **Irreversibility check:** none — only prompt assembly, tests and this fragment
  changed. No birth or golden changes, migrations, chronicle writes, world-meta
  pins, era bank edits or spend limit changes.
