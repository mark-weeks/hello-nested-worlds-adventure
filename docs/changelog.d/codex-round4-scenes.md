Section: Fixed

- **Scene prompts now describe the galaxy shape, sky and settlement state shown in
  Conditions** (`server/imageprompt.py`, `tests/test_imageprompt.py`,
  `tests/test_image_route_policy.py`). In the fourth playtest Codex saw spiral arms
  on an elliptical galaxy. Grok Bot saw a dark milk white sky and buildings in a
  region without a settlement. The old prompt requested spiral arms at every
  galaxy, told the artist to omit all lights on an uninhabited planet and asked for
  distant structures even in empty terrain. Each of ten galaxy shapes now has a
  visual description. An uninhabited planet can show a sunlit atmosphere. Rooms in
  empty terrain appear as isolated openings with their own lighting. In a fresh
  world 382 the prompt and its existing cache signature changed together for 157 of
  4,208 places (15 galaxies, 74 planets and 68 regions). The other 4,051 keys are
  unchanged. The longest prompt grew from 900 to 947 bytes, below the 1,600-byte
  assembly limit. Changed pictures can regenerate on demand within the existing
  ceilings. No stored pictures were deleted.
  **Verified:** 150 prompt and image route tests passed, including three reported
  scenes with the local provider fixture. Real image output awaits staging review.
  **Irreversibility check:** none — only prompt assembly, tests and this fragment
  changed. No birth or golden changes, migrations, chronicle writes, world-meta
  pins, era bank edits or spend limit changes.
