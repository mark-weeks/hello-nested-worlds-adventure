# Fly staging twin: owner setup checklist

*Prepared 2026-12-05; cut to a solo, lean watch on 2026-12-13 under the
[13 December owner decisions](../roadmap/owner-decisions-2026-12-13.md)
(L1 to L7), which amend the
[20 November record](../roadmap/owner-decisions-2026-11-20.md) for the watch.
This is an ordering aid for the owner. The commands come from
[the Fly runbook](fly-deployment.md):
[§3a](fly-deployment.md#3a-staging-rehearsal--before-the-permanent-world-begins),
["Participation notice and adult confirmation"](fly-deployment.md#participation-notice-and-adult-confirmation)
and ["Approved live controlled text"](fly-deployment.md#approved-live-controlled-text).
Where a command here and the runbook differ, the runbook governs. Where scope
differs, the 13 December decisions govern for the watch.*

The watch is two or three invited adults on a disposable world, run by the
owner alone. The owner sets session dates once phase E is done (L6).

| Phase | State |
|---|---|
| A. Account, app and token | Done 2026-12-13 |
| B. First deploy, all-off, check key, Sentry | Done 2026-12-13 on `b2bc6ad` |
| C. Off-host backups and alerts | Deferred until before the cohort (L2, L5) |
| D. Notice and community policy | Done 2026-12-13 |
| E. Turn AI on | Done 2026-12-13 (controlled policy, `"ai": true` on `/speak`) |
| F. Final checks and tester keys | Checks done 2026-12-13; tester keys wait for the owner |

---

## A. Account, app and token — done

Fly account with a card, `flyctl`, the `enfolded-staging` app in the owner's
personal organization, the 1 GB `enfolded_data` volume in `iad`, and the
app-scoped deploy token stored as the `staging` environment secret
`FLY_API_TOKEN_STAGING` (environment limited to `main`).

## B. First deploy, all-off — done

`NESTED_WORLDS_TEST_WORLD=1` with AI and images off, first deploy from
`b2bc6ad`, the `Stagingcheck` key minted (the invite gate is closed),
`/health` ok and `/world` 403, and Sentry on with
`SENTRY_ENVIRONMENT=staging`.

Later deploys go through the **Deploy staging** workflow (Actions → Deploy
staging → Run workflow, on `main`).

When setting a secret, paste the value at a prompt and never edit it into a
pasted command: a pasted line runs at once, placeholder and all. A malformed
`SENTRY_DSN` stops the server at boot; `fly secrets unset` it and
`fly machine start` to recover.

## C. Off-host backups and alerts — deferred

Not part of the watch (L2). The twin's recovery is Fly's own volume
snapshots, about five days. The R2 bucket exists and stays empty. The full
procedure is the [backup bucket guide](backup-bucket.md) and
[backup dispatch](backup-dispatch.md); it is due before the first cohort
invitation (L5).

## D. Notice and community policy

Your one value (never copy a placeholder into a secret):
- [ ] **Contact address:** an address you read. Your own is fine.

The retention and data-use statements are fixed text in L3. They promise no
destroy date and name no single provider.

Steps:
- [ ] Fill the community policy from the
  [watch policy template](../development/community-reporting.md#watch-policy-template),
  using L2's `backup_notice` sentence in place of the template's. Keep the
  file outside the checkout, confirm no `<OWNER` text remains, then check it
  offline:
  ```bash
  python main.py community-policy --check --policy <file>
  ```
- [ ] Put it on the volume: `fly ssh sftp shell -a enfolded-staging`, then
  `put` it to `/data/community-policy.json`.
- [ ] Set the notice and policy secrets in one command, so there is one
  restart. Each value is a single line. `NESTED_WORLDS_TEST_RETENTION` and
  `NESTED_WORLDS_TEST_DATA_USE` are L3's two statements, with the contact
  address filled in. Wrap each value in double
  quotes, and make sure the text has no `$`, backtick, `"` or `\`.
  ```bash
  fly secrets set -a enfolded-staging NESTED_WORLDS_COMMUNITY_POLICY=/data/community-policy.json NESTED_WORLDS_TEST_CONTACT="<contact>" NESTED_WORLDS_TEST_RETENTION="<retention statement>" NESTED_WORLDS_TEST_DATA_USE="<data-use and Sentry lines>"
  ```
- [ ] Check that `GET /community` shows chat and reports enabled, 90-day
  reports, your contact and the backup sentence.
- [ ] Check that `GET /participation` shows `required: true` and
  `ready: true`, with the full contact, retention and data-use text.
- [ ] Open the check key's `/app?key=…` URL yourself and acknowledge the notice.
- [ ] While AI is still off: read a place name from `GET /world?depth=1` with
  the check key, send a greeting to it on `/speak`, and confirm the reply
  carries `"ai": false`.

## E. Turn AI on (O3, O5, O12)

**Needs, before any paid call:**
- [ ] A **$150 spend limit set on the provider account itself.** If the
  provider offers only an alert, use prepaid credit capped at that amount.
- [ ] A staging-only provider key.
- [ ] `config/model-policy.watch.example.json`, filled as a private copy:
  prices, USD ceilings, model ids and resolved-model allowlist, and
  `reasoning_effort` set to `none`. Then check it offline, in a local shell
  that has the same provider, model, base URL, adapter-option and timeout
  variables you will set on the machine in the next step (the key itself is
  not needed). The check compares the enabled routes with the process's
  environment, so a valid file alone fails on a fresh workstation; see the
  runbook's [approved live controlled text](fly-deployment.md#approved-live-controlled-text).
  ```bash
  python main.py model-policy --check --policy <file>
  ```
  Read the reservation report it prints and confirm the amounts.

Steps:
- [ ] `put` the policy file to `/data/model-policy.json`.
- [ ] One `fly secrets set` with:
  - the policy path;
  - all five providers set to `openai_compatible`: `NESTED_WORLDS_PROVIDER`,
    and the node, inhabitant, intent and moderation `*_PROVIDER` variables;
  - all four `*_MODEL` ids;
  - the base URL, API key, `STRUCTURED_OUTPUTS=1`, `SEND_STORE_FALSE=1`,
    the timeout and the reasoning effort.

  Use the runbook's block ("Approved live controlled text") as the template.
  Kill switches stay at 1 for this restart. Never `printenv` the key.
- [ ] O5's call caps, all `NESTED_WORLDS_`-prefixed. Set them in one
  `fly secrets set` before any tester is admitted. Only the voice pairs have a
  legacy twin; set both names to the same value
  (["Watch call caps"](../development/model-policy.md#watch-call-caps)).

  | Secret | Value |
  |---|---|
  | `VOICE_DAILY_CALLS` and `ANTHROPIC_DAILY_CALLS` | 1000 |
  | `VOICE_DAILY_CALLS_PER_USER` and `ANTHROPIC_DAILY_CALLS_PER_USER` | 150 |
  | `MODERATION_DAILY_CALLS` | 2000 |
  | `MODERATION_DAILY_CALLS_PER_USER` | **120** |
  | `MODEL_ACTIONS_PER_USER` | 200 |

  Left unset, the per-user moderation cap is 60. Since C1, every shared Speak,
  Ideas and profile line is a classify call, so a long session would reach it.
- [ ] Set `NESTED_WORLDS_DISABLE_AI=0`. Keep `NESTED_WORLDS_REQUIRE_MODEL_POLICY=1`
  and `NESTED_WORLDS_DISABLE_IMAGES=1`.
- [ ] Check on the machine:
  - `printenv NESTED_WORLDS_DISABLE_AI` prints `0`;
  - `python main.py models` shows the controlled routes;
  - `python main.py voice-health` passes.
- [ ] Run the speak check with the check key. It must print `"ai": true`.
  A failed grep is a stop, not a pass. Send it to the place name that
  `GET /world` returns, not the label the panel shows: `/speak` answers a
  panel label with 404.
- [ ] Look at `GET /community` and `GET /participation` once more: chat and
  reports enabled, `required: true` and `ready: true`.
- [ ] Revoke the check key. If you need another later, use a new name such
  as `Stagingcheck2`; a revoked name stays taken.

## F. Final checks and tester keys

- [ ] Mint one rehearsal key and acknowledge the notice with it.
- [ ] Play the core loop once on the device your testers will use: arrive,
  move, Speak, Puzzle, Act, then reload the page.
- [ ] Kill-switch check: set `NESTED_WORLDS_DISABLE_AI=1`, confirm a `/speak`
  reply carries `"ai": false`, then set it back to `0` and confirm
  `"ai": true`.
- [ ] Know the three operator commands before anyone plays, each run as
  `fly ssh console -a enfolded-staging -C "python main.py …"`. Images built
  from #205 or later carry the data-directory fix, and the Deploy staging
  workflow has deployed such images since 13 December, so the plain command
  reaches the served database. On an older image, write `env HOME=/data
  python main.py …` instead, or the command acts on an empty database
  ([why](fly-deployment.md#operator-sessions-and-the-database)):
  - `report list` and `report list --state acknowledged`: the two unresolved
    report queues. The first alone hides acknowledged cases. Check both after
    each session.
  - `chat-log delete-tester <registered-name>`: a tester's request to delete
    their chat messages. `redact` does not reach the private chat log.
  - `redact` (runbook §7): a line in shared world history.
- [ ] Revoke the rehearsal key.
- [ ] Testers confirmed: adults you invite, in your own country. The app asks
  each one to confirm they are 18 or older.
- [ ] Mint one key per tester. Send each URL privately to its tester only:
  never in an issue, a PR, a chat channel or a CI log.

A latched spend stop during a session ends the AI-on part of that session.
Do not attempt a clear on the twin (L5).

## After a deploy that adds a migration

A deploy from `main` at #235 or later moves the twin's database to schema 36
on its first boot (`0035_participant_history`, `0036_participant_former_names`).
The runbook's
[schema-36 upgrade note](fly-deployment.md#same-schema-release-rollback)
says what that costs and why an older image can no longer be rolled back to.
On the disposable twin the Deploy staging workflow's own backup and `/health`
steps are the check; nothing further is asked of the watch.

## When testing ends

- [ ] Destroy the twin by hand when you decide testing is over. First run
  both report queue commands from phase F and close anything they show. Then
  `fly apps destroy enfolded-staging`. Nothing does this on a schedule.
  Afterwards revoke the deploy token and delete the `FLY_API_TOKEN_STAGING`
  secret.

## Due before the cohort, not the watch

The deferred list is L5 of the
[13 December decisions](../roadmap/owner-decisions-2026-12-13.md): off-host
backups and their alerts, the erasure check, the remaining live probes and
drills, the accounting-stop rehearsal, the hosted restore rehearsal (P4) and
the timed rollback (F4).
