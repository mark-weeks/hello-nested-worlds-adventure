Section: Fixed

- **`python main.py speak` into the hosted world records a named, checked actor**
  (`main.py`, `README.md`, `tests/test_cli_speak_identity.py` (new),
  `tests/test_shared_text_fail_closed.py`, `tests/test_every_line_moderation.py`).
  `cmd_speak` wrote its `PLAYER_SPEAK` row with player `None` and no `actor_identity`,
  so on the canonical world the operator command left an anonymous trace that could not
  be attributed or found by actor, while `cmd_play` has refused nameless sessions since
  ADR-004 §7. Reported as an out-of-scope follow-up in review of PR #197; a concrete
  integrity defect, pre-existing and operator-only (it needs shell access to the host).
  `cmd_play`'s name checks move unchanged into one helper, `_checked_player_name`, which
  both commands call: a name is required, must be UTF-8 and must not be a reserved agent
  name, and on the hosted world must not be a registered or revoked player's name in any
  spelling, must be visible text and must pass `moderation.name_refusal`. `speak` gains
  `--name`; when `writes_shared_chronicle(seed)` is true the name is required and
  checked before the voice is called, and the row is recorded as `interface._speak_to`
  records it (player and `actor_identity` set to the name, `data.identity` set). Local
  multi-world mode may stay nameless; a name given there gets `play`'s local checks. One
  consequence: with moderation disabled, `name_refusal` refuses every name on the hosted
  world (an unreadable seed setting counts as hosted), so `speak` there now stops at the
  name instead of printing the hold line for the message. It still writes nothing. PR
  #197's unreadable-seed test leg now expects that refusal; the hold path for an
  accepted name is covered by a forced busy verdict in the new file. The hosted
  every-line CLI tests now pass a name; they first used the fixture's registered player
  name, which `speak` correctly refused. The README's `speak` example ran on the default
  (hosted) seed and now passes `--name`. Builds on PR #197's screen: written stacked on
  it, then merged with `main` after it landed.
  **Verified:** the new tests drive `speak` through `main.build_parser()`: a named
  hosted line records player, `actor_identity` and `data.identity`; no name and a blank
  name are refused with no voice call and no row; five names (reserved agent, registered
  name in another case, revoked name, zero-width-space name, a name `name_refusal`
  declines) are refused by `speak` with messages identical to `cmd_play`'s; a busy
  verdict holds a named line; local and non-hosted seeds still record nameless rows.
  After the merge with `main`, the ten affected suites passed. The full
  `./scripts/check.sh` result is recorded in the pull request description.
  **Irreversibility check:** none — no migration, no golden re-pin, no world-meta or
  era-bank change, and no new `world_mutations` write path: the existing `cmd_speak`
  `record_mutation` call now carries a player name and `actor_identity` instead of
  `None`, and the new refusals can only write fewer rows. It touches identity and
  moderation, so it waits for the owner's read.
