Section: Changed
Status: checklist D4: evidence now names per-scale picture terms, scale rules and children in the scene prompt; the owner's 20-node acceptance is still open
Status: checklist L4: the image prompt no longer carries the born name (only the kind word of a room or object), and now carries a few born properties of the places inside the node

- **A scene picture is now asked for in terms a picture can show, at the right scale, with
  the places inside it in the frame** (`server/imageprompt.py`, `server/handlers.py`,
  `server/world_mechanics.py`, `multiverse/store.py`, `tests/test_imageprompt.py`, `tests/test_image_route_policy.py`).
  Owner direction from the 15 December staging test: generated art did not reflect a
  place's conditions, drew things of the wrong size for the scale, and never showed the
  places inside the one pictured. Printing the prompts for one node per scale of world
  382 showed why. Properties went out as raw `key: value` pairs (`asteroid_belt: True`,
  `danger_level: 7`). The born name went out whole, so a galaxy called "Mossbound Bell
  Disc" invited moss and a bell. Every untouched place carried "ethereal, minimal,
  untouched", which is most of a new world. Children were absent. The prompt now states
  the subject per scale, turns each born property into a picture term or sets it aside
  (a pulsar "sweeping two narrow beams of light", "a visible asteroid belt"; hum periods
  and weights in numbers are dropped), adds one line per scale of what belongs in the
  frame and what never does, and lists up to 6 children in the parent's terms (planets
  orbiting the star, objects standing in the room by kind, material and condition). The
  born name is left out except the kind word of a room or object (Gallery, Instrument).
  The untouched mood now says only that nobody has been there. Children come from a new
  `store.children_of` (one indexed read of the born rows) with their current property
  overlays applied by `world_mechanics.served_children`, so a child changed before the
  picture is made is drawn as it is now (Codex's review reproduced a room describing a
  fractured object by its born condition). Children take no part in the picture key: a
  later change to a child does not buy the parent a new picture. Flags that actions set
  after birth (kindled, warded, fractured and seven more) are pictured when true and
  never printed as `flag: True`; a string is quoted only when it is a few plain words,
  so punctuation or digits keep a value out (both from the Claude review of d3ac950). The key's revision moves from `sensory-v1` to
  `sensory-v2`, so every stored picture is made again on the next visit to its place,
  within the route's existing daily and per-player ceilings; the old files and rows are
  left where they are and nothing deletes them. Measured over all 4,208 born nodes of
  world 382: no node falls back to a raw pair, 2,703 nodes name children, and the prompt
  grows from a mean of 439 bytes (max 496) to 716 (max 900), against the documented
  2,000-byte input bound; the prompt sheds optional lines to stay under 1,600. At the
  route's text-input price that is about 6% more per picture. The planetary system's
  stored `planet_count` is not pictured because it disagrees with the planets actually
  born (5 stored against 2 born in the sampled system). No picture was generated in
  this work: whether the model obeys the scale rules is unverified until the owner
  looks at staging.
  **Verified:** `tests/test_imageprompt.py` and `tests/test_image_route_policy.py`
  exercise the prompt builder over the whole born world and the `/image` endpoint's
  sent prompt and cache key; `./scripts/check.sh` passed (Ruff, Python, Vitest, frontend
  build and bundle freshness, installed-wheel smoke), with counts in the pull request.
  Playwright was not run.
  **Irreversibility check:** none — no migration, no golden re-pin (the generator banks,
  `GENERATOR_VERSION` and `tests/test_continuity_freeze.py` are untouched; `multiverse/store.py`
  gains a read-only lookup), no new `world_mutations` write path, no `world_meta` pin and
  no era bank change. The image route's ceilings, prices and spend limits are unchanged;
  the provider now receives a few born properties of child nodes and no longer the born
  name, still with no player text.
