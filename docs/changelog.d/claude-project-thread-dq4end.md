Section: Changed
Status: README puzzle-engine row and `docs/pitch/beta-brief.md` step 3: the seed-382 figures (decode 33.75%, world-reading 65.59%, largest family 19.94%, prompts 99.90%, answers 54.06%) are now decode 6.84%, no world-reading measure, largest family 9.41% (Causal Augury, 396), prompts 99.38%, answers 53.33%, 19 families
Status: checklist D2: the gate no longer has a world-reading floor of 55%; it now requires no retired family, decode families at most 12%, no family above 25%, at least 14 families and at least 8 kinds, and seed 382 passes it
Status: checklist "On puzzles" note: "world-reading" no longer describes the puzzle mix

- **Puzzles are worked out, not looked up: the lookup families and the stated-shift cipher are retired and
  reasoning families replace them** (`puzzles/classics.py`, `puzzles/originals.py`, `puzzles/boards.py`,
  `puzzles/judge.py`, `puzzles/riddles.py`, `puzzles/letter_sums.py`, `puzzles/generators.py`,
  `puzzles/instances.py`, `puzzles/quality.py`, `puzzles/types.py`, `puzzles/data.py`, `puzzles/gates.py`,
  `server/handlers.py`, `frontend/src/components/PuzzleBoard.jsx`, `frontend/src/board.js`,
  `frontend/src/components/Interact.jsx`, `static/participation.js`, `static/guide.html`,
  `tests/test_puzzle_families.py`, `tests/test_continuity_freeze.py`).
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
  `/puzzle` gains two public fields, `mode` and `board`; the prompt also prints the board, so a text client
  can play it. Seed 382 after: 4,208 puzzles, 19 families, 10 kinds, largest family 9.41%,
  decode 6.84%, prompts 99.38% unique, answers 53.33% unique, no retired family, every answer accepted by the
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
  The app half followed once the client bundle was free (PRs #226 and #225 merged first). The three boards
  are drawn and worked in the Puzzle tab (`frontend/src/components/PuzzleBoard.jsx`, `frontend/src/board.js`):
  every cell is a button that names its state in words, Undo and Start over are free, the status line says
  when the goal is reached, and what is submitted is the move list the server replays, so the app decides
  nothing. A board has no typed answer box. The Resonant Word keeps each miss's letter-by-letter answer in
  view. The seal notice, the feed line and the Player's Guide no longer say a seal's key "is written in" the
  place above. "Conditions when this question opened" is now offered only for a Causal Augury, the one family
  that reads the world; on the others it said "this question still uses these conditions", which was untrue.
  A seal's question is no longer dressed in one of the room's own readings ("The lighting here is dim"),
  which the threshold view from PR #225 withholds. Surprise: CI showed four `map-seal.spec.js` failures
  against the server half where the interrupted local run had shown two; all four used one helper that typed
  the region's weather, and it now deduces the code from the listed tries (`frontend/e2e/tumbler.js`).
  Not done: the boards' rules are still spelled out in the question text beside the drawn board, and what the
  Resonant Word answered is not kept across a reload. No human has played the new puzzles.
  Codex's executing review of `c57d234` found four defects, all reproduced and fixed. (1) The gentlest number
  pattern showed five alternating gaps and stored the wrong sixth, so the correct continuation was refused at
  every such place (31 in seed 382, 29 in seed 42); no test had inferred a continuation from the printed
  terms, and `TestNumberPatterns` now does for all nine rules. This moved the eight puzzle digests again,
  within the same approved re-pin. (2) A replaced seal shared the name "The Sealed Room" with the retired
  one, and attempts, solves and the stale-question check go by name: the replacement inherited misses, and
  once solved the retired question came back. A successor that would repeat the retired name is pinned as
  "… · Recast". (3) The board took moves without limit while the judge reads 400; `/puzzle` now serves
  `max_moves` and the board stops there, with Undo and Start over left on. (4) Sliding a tile from the
  keyboard dropped focus to the page; focus now follows the tile, and returns to the board when Undo
  switches itself off.
  A second review of `c57d234` added four findings, all reproduced and fixed. Riddles and scale rhymes are
  dealt by position, not by the RNG, so a renewed place asked the same riddle again (102 of 213 renewals in
  seed 382 by the reviewer's count); a place now moves 11 along its pool at each renewal and goes through the
  whole pool before repeating. The measuring-vessels hint said the other vessel "takes longer" in 6 options
  where both starts tie; it now says so. The judge refuses a board that is not a full square, where an empty
  lamp grid had counted as all lit. Two stale references went. The renewal change moved four puzzle digests.
  **Verified:** on the merged branch (main `ef934ac`): Ruff clean; 4,819 Python passed and 4 skipped, run in
  three parts because one run outlives this container; 438 Vitest passed (6 new in `board.test.js`); bundle
  rebuilt, committed and fresh; installed-wheel smoke passed; Playwright 212 passed and 1 failed, the failure
  being `core-loop-keyboard.spec.js:148`, which fails in this container on unchanged main and passes in CI.
  Five new browser tests in `puzzle-boards.spec.js` solve each board and the Resonant Word in the app.
  After the review fixes the affected checks were rerun, not the whole suite: Ruff clean, 354 Python in the
  puzzle, seal, pin, contract and fragment files, 438 Vitest, bundle rebuilt and fresh, and the 17 tests of
  `puzzle-boards.spec.js` and `map-seal.spec.js` (two of them new: keyboard focus and the move limit).
  After the second review: Ruff clean, 333 Python in the same files (56 in `test_puzzle_families.py`), 438
  Vitest, bundle rebuilt and committed, and 20 browser tests in the board, seal and round 5 specs.
  **Irreversibility check:** golden re-pin, intentional and owner-approved for this change on 2026-12-19 (the
  proposal card stated that picking a build option approves it): the eight puzzle digests in
  `tests/test_continuity_freeze.py` change because new places are born with different questions; world, name,
  count, breadth and canary pins are untouched, the era banks are untouched, and stored `world_nodes` and
  `puzzle_instances` rows are never rewritten. No migration, no new `world_mutations` write path, no
  world-meta pin.
