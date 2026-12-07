Section: Fixed

- **`python main.py speak` screens lines into the hosted world before recording
  them** (`main.py`, `tests/test_shared_text_fail_closed.py`,
  `tests/test_every_line_moderation.py`). `cmd_speak` wrote a `PLAYER_SPEAK`
  chronicle row without calling `server.moderation.screen`, although the moderation
  module's own rule says CLI speech into the canonical world is shared text, and
  interactive play (`interface._speak_to`) already followed it. Other voices read
  those rows as history. The command now applies the same gate as interactive play:
  when `writes_shared_chronicle(seed)` is true, which includes an unreadable seed
  setting, the line goes through `screen(..., surface="cli")` before the voice is
  called. A local block prints the authored decline line and a hold prints the hold
  line; neither calls the voice nor writes a `PLAYER_SPEAK` row (`store.world_tree`
  runs first and can still birth the world's nodes on a first visit). CLI speech
  keeps the local-first rule (`"cli"` is not in `EVERY_LINE_SURFACES`): a clean line
  is not classified, and with AI switched off it gets the voice's quiet line, not the
  hold line. On a hosted world the CLI carries no player credential, so the model
  policy refuses its classify and voice calls before any request: an ambiguous line
  is held and a clean line answers quietly, and neither records. Local multi-world
  mode stays the unscreened operator terminal. Found while reviewing the C1
  every-line moderation work; not part of that pull request.
  **Verified:** the `cmd_speak` test (blocklisted line declined, unreadable seed setting
  held, clean line recorded) and six hosted-policy cases (ambiguous line held with
  no request under an ALLOW, BLOCK or UNDECIDED classifier; blocklisted line declined
  locally; clean line unclassified and unrecorded with AI on or off). Five of these
  fail on `main`'s unscreened `main.py` and all pass with the fix. On the branch
  merged with current `main`, `./scripts/check.sh` passed: Ruff clean, 4,490 Python
  tests passed with one skip, 262 client unit tests passed, bundle freshness and the
  installed-wheel smoke test passed. Browser E2E was not run locally (opt-in).
  **Irreversibility check:** none — no migration, no golden re-pin, no world-meta or
  era-bank change, and no new `world_mutations` write path: the diff only adds a
  screen in front of the existing `record_mutation` call in `cmd_speak`, so it can
  write fewer rows, never new ones. It touches moderation, so it waits for the
  owner's read.
