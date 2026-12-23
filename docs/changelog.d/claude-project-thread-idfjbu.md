Section: Added
Status: README invite-gate rows and runbook invite section: single-use registration links gain a group form (`invite create --group`), to reflect wherever the status documents count invite mechanisms
Status: migration count 36 to 37 in README.md, docs/infrastructure/stack.md and docs/architecture/overview.md (0037 added)

- **One registration link can now admit a whole group** (`persistence/migrations/0037_group_registration_invites.sql`,
  `persistence/__init__.py`, `main.py`, `server/analytics_api.py`, `server/product_analytics.py`,
  `tests/test_group_invites.py`). At the owner's request (2026-12-22): sending one single-use
  link per tester had become a chore. `invite create --group '<name>' --max <people>`
  makes a link that admits that many registrations and stops after 30 days (`--days`
  changes it; the limit is always stated, so no link is unlimited). Each person still
  chooses a unique name and gets a per-user key, so identity, journals and per-player
  analytics are unchanged. The count and the mint share one `BEGIN IMMEDIATE`
  transaction: 8 simultaneous registrations against a 3-place link admit exactly 3.
  A taken name uses no place. A full or expired link answers the same 403
  "this invite is not valid" as an unknown one, and the registration page is unchanged.
  `invite tokens` shows use and expiry, `invite list` shows each player's group, and
  `invite cancel` closes a link without touching accounts it made. Plain
  `invite create` is still single-use with no expiry. Invites spent before the
  migration read as spent with no backfill (`redeemed_at` remains the spent mark). The player's group lives in a
  table of its own, because two upgrade tests hold `invite_keys` rows to their exact
  shape.
  With product analytics on, the group name is set on the player's PostHog person
  (`invite_group`, a `$set` event) when the browser asks for the analytics settings,
  which the server refuses until the participation notice is answered; nothing is
  sent at registration. This widens the closed list of what leaves the server by one
  operator-written label; the runbook's notice draft gains a clause for it.
  The invite commands print `https://<app>.fly.dev` when `FLY_APP_NAME` is set and
  `<BASE>` otherwise. Not verified: whether a `fly ssh console -C` session carries
  `FLY_APP_NAME`, and the `$set` event against live PostHog (checked against
  PostHog's ingestion documentation only).
  Codex's executing review of `113efcf` found two defects, both fixed here: the
  persistence call stored a group link with no expiry when the caller omitted one,
  and `invite tokens` then failed on the null date (it now refuses to store one, and
  the listing tolerates such a row); and an expired link still appeared in the default
  list and could be cancelled, which replaced its expired status (listing and both
  cancel paths now use the same liveness rule as registration).
  **Verified:** Ruff passed. The full Python run gave 4,989 passed, 4 skipped and 3 failed:
  two schema-upgrade tests compare every `invite_keys` row across an upgrade, and the
  first draft added a column to that table. The group record moved to its own table
  (`invite_key_groups`, which key rotation carries along), and those 3 plus the 11
  affected files were re-run: 380 passed. The full Python suite was not repeated after
  that change. Vitest (464 passed), bundle freshness and installed-wheel smoke passed.
  After the review fixes, 9 affected files were re-run: 421 passed.
  Playwright not run locally. 34 new tests cover the limit, expiry, cancel, rotation, the
  concurrent last place, `POST /register`, the commands and the PostHog event.
  **Irreversibility check:** migration added — `0037` is additive only (four columns
  with defaults on `registration_tokens`, and a new `invite_key_groups` table, all
  operational tables outside the chronicle); no golden re-pin, no new `world_mutations`
  write path, no world-meta pin, no era bank. It changes who can register (an
  authentication surface), so the merge waits for the owner's read; the owner asked
  for this build in the project thread on 2026-12-22.
