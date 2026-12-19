Section: Changed
Status: README puzzle-engine row and `docs/pitch/beta-brief.md` step 3: the seed-382 figures (decode 33.75%, world-reading 65.59%, largest family 19.94%, prompts 99.90%, answers 54.06%) are now decode 6.82%, no world-reading measure, largest family 9.41% (Causal Augury, 396), prompts 99.38%, answers 53.30%, 19 families
Status: checklist D2: the gate no longer has a world-reading floor of 55%; it now requires no retired family, decode families at most 12%, no family above 25%, at least 14 families and at least 8 kinds, and seed 382 passes it
Status: checklist "On puzzles" note: "world-reading" no longer describes the puzzle mix

- **Puzzles are worked out, not looked up: the lookup families and the stated-shift cipher are retired and
  reasoning families replace them** (`puzzles/classics.py`, `puzzles/originals.py`, `puzzles/boards.py`,
  `puzzles/judge.py`, `puzzles/riddles.py`, `puzzles/letter_sums.py`, `puzzles/generators.py`,
  `puzzles/instances.py`, `puzzles/quality.py`, `puzzles/types.py`, `puzzles/data.py`, `puzzles/gates.py`,
  `server/handlers.py`, `tests/test_puzzle_families.py`, `tests/test_continuity_freeze.py`).
  Owner direction on 19 December after the round 5 test: remove the "navigation" type entirely, the ciphers that
  "simply turn letters of the alphabet forward" are dull, and nobody wants the Ancestral Compass ("read its
  theme; keep that reading's first and last letter"); puzzles should be classics plus clever originals. The owner
  chose "Full rework plus boards" on the proposal card. Measured before, on main `2115712` (seed 42, 4,921
  places): Keeper Witness 19.5%, Ancestral Compass 19.2%, shift cipher 10.6%, lineage 6.5%, bond 5.6%, enfold
  0.4%, so 61.8% of places asked a question the owner called dull. All six are gone, with the three static
  navigation puzzles and three static Caesar puzzles; `PuzzleKind.NAVIGATION` stays in the enum only so stored
  rows decode. In their place: tumbler codes with graded clues, truth-and-lies witnesses, arrival orderings,
  measuring vessels, a last-stone game, letter sums (400 searched from the world's own vocabulary), 39 riddles
  and 20 scale rhymes dealt so siblings never share one, the Resonant Word (each miss returns per-letter
  echoes), carvings in six methods that are implied and never named, the Single Thread, the Waking, richer
  number patterns, and three boards (lamps, a sliding frame, turning channels) whose answer is a list of moves
  replayed on the public board. Anagrams remain at difficulty 1 and 2 only (81 places, 1.9%); the Causal Augury
  is unchanged. One module, `puzzles/judge.py`, now decides every answer for HTTP, co-op and the terminal.
  `/puzzle` gains two public fields, `mode` and `board`; a board is playable today through the answer box
  because the prompt prints it. Seed 382 after: 4,208 puzzles, 19 families, 10 kinds, largest family 9.41%,
  decode 6.82%, prompts 99.38% unique, answers 53.30% unique, no retired family, every answer accepted by the
  judge and none leaking into its prompt or hints. Difficulty stays a per-node draw.
  A sealed room now asks a tumbler code of its own instead of its region's weather, which fixes two round 5
  findings handed over by the fixes thread: two sealed rooms in one region asked the same question, and the
  prompt said "is sealed" to a reader already inside. `puzzle_gate` therefore returns `keeper: None`.
  A place that had already opened a retired question keeps its stored row untouched: if nobody solved it, the
  current family's question is served in its place at read time (`instances.retired`); if it was solved, the
  old record stands. No migration and no row rewrite.
  Surprises: the Waking served 0.6% of what its weight asked because the answer is one of the words in its own
  prompt, which the leak screen rejects; a named `among` mode exempts only the prompt-token test. The first
  cryptarithm search by brute force did not finish in ten minutes and a column-wise search replaced it. The
  first family test file took 7 m 44 s for the same reason and now takes 17 s.
  Deviation from the proposal: the Single Thread uses each scale's vocabulary, not the names of the places
  inside, because a place resolved from storage carries its ancestors but not its children.
  `GENERATOR_VERSION` is not bumped: no bank, breadth or name changed and the node, name and world digests at
  both depths are identical; only the eight puzzle digests moved (both depths, base and renewal epochs 1 and 2).
  Known gaps, all in the client and waiting for the client bundle held by PR #226: the app has no board
  screens; the seal notice and the Player's Guide still say a seal's key "is written in" the place above
  (`frontend/src/components/Interact.jsx`, `frontend/src/seal.js`, `static/participation.js`); and two tests
  in `frontend/e2e/map-seal.spec.js` open a seal by typing the region's weather and fail against this server.
  Until that half lands the Browser E2E job is red on those two and the branch should not be deployed.
  **Verified:** `./scripts/check.sh`: Ruff clean, 4,800 Python passed and 4 skipped, 401 Vitest passed, bundle
  fresh, installed-wheel smoke passed. Playwright was interrupted by a container restart after 122 passes and
  three failures: the two `map-seal.spec.js` tests above and `core-loop-keyboard.spec.js:148`, which fails on
  unchanged main. The six other puzzle-touching specs were then run alone and all 27 tests passed; the rest of
  the browser suite was not completed locally.
  **Irreversibility check:** golden re-pin, intentional and owner-approved for this change on 2026-12-19 (the
  proposal card stated that picking a build option approves it): the eight puzzle digests in
  `tests/test_continuity_freeze.py` change because new places are born with different questions; world, name,
  count, breadth and canary pins are untouched, the era banks are untouched, and stored `world_nodes` and
  `puzzle_instances` rows are never rewritten. No migration, no new `world_mutations` write path, no
  world-meta pin.
