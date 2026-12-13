Section: Fixed

- **`python main.py speak` into the hosted world records a named, checked actor**
  (`main.py`, `persistence/__init__.py`, `persistence/history.py`, `README.md`,
  `docs/infrastructure/fly-deployment.md`, `tests/test_cli_speak_identity.py` (new),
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
  multi-world mode may stay nameless; a name given there gets `play`'s local checks.
  Codex's cross-agent review found three ways a recorded name could still go wrong, all
  reproduced by executing the branch and all fixed here. (1) A CLI name lives in the
  same fields as a credential identity (`sha256(key)[:16]`), so a 16-hex name could be a
  real player's, and their next `/speak` read the CLI words as their own turn; the
  shared check now refuses that shape on the hosted world, for `play` too. (2) `redact
  --scrub-name` nulled `player_name` but left the name in `data.identity` (both
  `/history` forms) and in `/chronicle`'s `actor`; this predates the PR for `play` and
  keyless `/speak` rows. Redaction now marks the row `name_scrubbed`, and the public
  readers hide both copies while `actor_identity` and the stored data stay for
  accountability; a row scrubbed earlier is fixed by running `--scrub-name` on it again
  (runbook updated). (3) A player could register the name during the voice call; `speak`
  now repeats the registered-name lookup inside the `persistence.transaction()` that
  writes the row, and refuses with nothing recorded. One consequence of the shared
  check: with moderation disabled, `name_refusal` refuses every name on the hosted world
  (an unreadable seed setting counts as hosted), so `speak` there stops at the name
  instead of printing the hold line; it still writes nothing. PR #197's unreadable-seed
  test leg expects that refusal, and the hold path for an accepted name is covered by a
  forced busy verdict. The hosted every-line CLI tests pass a name; they first used the
  fixture's registered player name, which `speak` correctly refused. The README's
  `speak` example ran on the default (hosted) seed and now passes `--name`.
  **Verified:** the new tests drive `speak` and `redact` through `main.build_parser()`:
  a named hosted line records player, `actor_identity` and `data.identity`; no name and
  a blank name are refused with no voice call and no row; five names (reserved agent,
  registered name in another case, revoked name, zero-width-space name, a name
  `name_refusal` declines) and a 16-hex name in either case are refused by `speak` with
  messages identical to `cmd_play`'s; a name registered during the voice call is refused
  with no row; after `--scrub-name`, `/history` (node and world) and `/chronicle` over a
  live server no longer contain the name while the stored row keeps it; a busy verdict
  holds a named line; local and non-hosted seeds still record nameless rows. The four
  review-fix tests fail without the fixes and pass with them. The affected suites pass,
  including redaction, chronicle, history narration and the runbook readers. The full
  `./scripts/check.sh` result is recorded in the pull request description.
  **Irreversibility check:** none — no migration, no golden re-pin, no world-meta or
  era-bank change, and no new `world_mutations` write path: the existing `cmd_speak`
  `record_mutation` call now carries a player name and `actor_identity` instead of
  `None` and runs inside a transaction, and the new refusals can only write fewer rows.
  `redact_mutation` adds a `name_scrubbed` mark to the data it already rewrites, inside
  the sanctioned redaction mechanism; nothing stored is removed. It touches identity,
  moderation and redaction, so it waits for the owner's read.
