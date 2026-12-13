Section: Fixed

- **Overlapping redactions keep a name scrub, and `speak` shows no reply it did not
  record** (`persistence/__init__.py`, `main.py`, `tests/test_redaction.py`,
  `tests/test_cli_speak_identity.py`). Two Low findings from the reviews of PR #200,
  split out at the owner's request. (1) `redact_mutation` read a row and wrote it back
  in a deferred transaction, so two operators redacting the same row at once could each
  read the old JSON, and the later write dropped the earlier one's changes. PR #200's
  `name_scrubbed` mark made that matter: a lost mark shows the scrubbed name in
  `/history` and `/chronicle` again (Codex reproduced it). The read now happens under
  `_begin_write` (`BEGIN IMMEDIATE`), so the second redaction reads the first one's
  result. (2) When `speak`'s re-check after the voice call refused the name, the reply
  had already been printed, as if the exchange were recorded. The reply is now printed
  only after the row is written; a refused name prints only the refusal. Stacked on
  PR #200.
  **Verified:** a new test holds the write lock on a second connection, starts a
  text-only redaction, lets a `--scrub-name` change commit while it waits, and checks the
  mark survives; it fails without the lock. The late-registration `speak` test now also
  checks the reply is not printed (fails without the reorder), and a new test checks a
  recorded reply still is. Ten affected suites passed (804 tests). The full
  `./scripts/check.sh` result is recorded in the pull request description.
  **Irreversibility check:** none — no migration, no golden re-pin, no world-meta or
  era-bank change and no new `world_mutations` write path: the existing redaction update
  now takes its lock before reading, and `speak` changes only when it prints. It
  touches redaction, so it waits for the owner's read.
