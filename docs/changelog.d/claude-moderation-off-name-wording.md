Section: Fixed

- **With moderation off, `play` and `speak` into the hosted world say why they stop**
  (`main.py`, `tests/test_cli_speak_identity.py`, `tests/test_shared_text_fail_closed.py`).
  Raised as a Low finding in the owner's review of PR #200. With moderation disabled,
  `moderation.name_refusal` refuses every name with registration's line, so a hosted
  `play` or `speak` printed "'Ada' — names can't be registered just now — choose
  another Use --name." The operator was not registering, and no other name would pass.
  `_checked_player_name` still calls `name_refusal` once, so the refusal is logged and
  counted in `voice-health` as before, and turns its `NAME_UNAVAILABLE` result into an
  operator-facing CLI line: "Moderation is off, so no player name can be checked —
  play and speech into the hosted world are paused until it is back on." Refusals of
  the name itself (missing, reserved, registered, invisible text, actor-identity shape)
  still come first; `/register` and `invite mint` keep their wording; local multi-world
  mode is unchanged.
  **Verified:** a new test drives `speak` through `main.build_parser()` and `cmd_play`
  with moderation off on the hosted world: both print the new line, word for word, with
  no voice call, session or row, and each refusal counts once as a disabled name screen
  (Codex's review found that an earlier head skipped the count); a reserved name is still refused as reserved; local
  mode still records. PR #197's unreadable-seed leg now asserts the new line. Eight
  affected suites passed (514 tests). The full `./scripts/check.sh` result is recorded
  in the pull request description.
  **Irreversibility check:** none — no migration, no golden re-pin, no world-meta or
  era-bank change and no `world_mutations` write path touched: one refusal message
  changes and the command still writes nothing. It touches moderation, so it waits for
  the owner's read.
