# Fly staging twin: owner setup checklist

*Prepared 2026-12-05 against `main` at `ecf44c4`; updated 2026-12-06 for
#189 (G3), merged as `3452dbe`. This is an ordering aid
for the owner, not a new procedure. It puts in order steps that are already
written in [the Fly runbook](fly-deployment.md):
[§3a](fly-deployment.md#3a-staging-rehearsal--before-the-permanent-world-begins),
["Participation notice and adult confirmation"](fly-deployment.md#participation-notice-and-adult-confirmation),
["Approved live controlled text"](fly-deployment.md#approved-live-controlled-text)
and [§8](fly-deployment.md#8-launch-window). It also draws on
[the backup bucket guide](backup-bucket.md) and on owner decisions
[O2](../roadmap/owner-decisions-2026-11-20.md#o2-fly-staging-twin-and-check-key),
[O5](../roadmap/owner-decisions-2026-11-20.md#o5-call-and-cap-integers-item-29),
[O7](../roadmap/owner-decisions-2026-11-20.md#o7-backup-bucket-lifecycle-and-the-delete-lock-items-11-12),
[O8](../roadmap/owner-decisions-2026-11-20.md#o8-people-and-dates),
[O12](../roadmap/owner-decisions-2026-11-20.md#o12-deploy-time-steps-on-the-twin),
[O13](../roadmap/owner-decisions-2026-11-20.md#o13-operator-rehearsals),
[O14](../roadmap/owner-decisions-2026-11-20.md#o14-observability-and-alerts-items-11-13)
and [O17](../roadmap/owner-decisions-2026-11-20.md#o17-recruiting-admission-and-the-read-out).
Where this list and the runbook differ, the runbook governs. No Fly, GitHub
environment or provider state was checked when this was written. The staging
deploy workflow had never run, and the backup job's secrets were unset.
Hosted state is otherwise unverified.*

**Target:** watch sessions on Thursday 10 and Friday 11 December 2026. They
moved from 8 December because G3 had not merged by 2 December (O8). Working
backwards:

| By | Phase |
|---|---|
| Sun 6 Dec | A–B: account, app, token, first all-off deploy, check key, Sentry |
| Mon 7 Dec | C: off-host backups, dispatcher, heartbeat and alerts running |
| Mon 7 Dec | D: notice and community policy live |
| Tue 8 Dec | E: AI on, caps set, `ai: true` confirmed |
| Wed 9 Dec | F: rehearsals, admission evidence, then tester keys |

Phases A and B need no pull request to merge first. Phase F needs #189 (G3),
merged as `3452dbe`, deployed: redeploy so the machine has
`scripts/live_route_probe.py`. F is a full day of work, so start any of its
drills that don't need the probe as soon as E is done. Phase C should start by 7 December: the
14 December read-out's world-status default needs a downloaded backup restored
and seven days of validated snapshots (O17).

---

## A. Account, app and token (O2 steps 1–3)

- [ ] Fly account with a card on file. Install `flyctl`, then `fly auth login`.
- [ ] Create the app and its volume. The volume name must be `enfolded_data`.
  ```bash
  fly apps create enfolded-staging
  ```
  ```bash
  fly volumes create enfolded_data -a enfolded-staging --region iad --size 1
  ```
- [ ] Create the deploy token for this app only.
  ```bash
  fly tokens create deploy -a enfolded-staging
  ```
- [ ] GitHub: Settings → Environments → New environment `staging`. Limit its
  deployment branches to `main` only, then add the token as the environment
  secret `FLY_API_TOKEN_STAGING`.
  - **Never** store it as a repository secret.
  - **Never** use an org token or `fly auth token` instead.

## B. First deploy, all-off (O2 steps 4–5, O14)

Run from your terminal, on an up-to-date `main` checkout.

- [ ] Declare the world disposable, with AI and images off:
  ```bash
  fly secrets set --stage -a enfolded-staging NESTED_WORLDS_TEST_WORLD=1 NESTED_WORLDS_DISABLE_AI=1 NESTED_WORLDS_DISABLE_IMAGES=1
  ```
- [ ] Do the first deploy:
  ```bash
  FLY_APP=enfolded-staging scripts/deploy.sh --first-deploy
  ```
- [ ] Mint the check key at once. This permanently closes the invite gate.
  ```bash
  fly ssh console -a enfolded-staging -C "python main.py invite mint --name Stagingcheck"
  ```
  - Keep the printed key private.
  - Don't mint tester keys yet.
- [ ] Smoke test:
  ```bash
  curl https://enfolded-staging.fly.dev/health
  ```
  ```bash
  curl -i https://enfolded-staging.fly.dev/world
  ```
  Expect `ok` from the first and a 403 from the second.
- [ ] Sentry, which O14 adopts for the twin. Skipping it needs a recorded
  decision, and the notice then leaves out the Sentry line.
  1. Run `fly secrets set -a enfolded-staging SENTRY_ENVIRONMENT=staging`.
  2. Check that `printenv SENTRY_ENVIRONMENT` on the machine prints `staging`.
  3. Only then set `SENTRY_DSN`.

## C. Off-host backups and alerts (O7, O14, G4)

O7 lets the twin run without off-host backup only while chat and Report are
off. This watch runs with them on. #193's notice tells testers that backups are
kept in a private bucket, and its teardown needs a validated twin snapshot.
O17 holds invitations until you confirm the world's recovery status. So this
phase comes before any tester key. Follow the
[backup bucket rehearsal checklist](backup-bucket.md#rehearsal-checklist).
The key points:

- [ ] The R2 bucket, its Object Read & Write token, the 7-day lock and the
  37-day lifecycle rule on `offhost/` ([O7](../roadmap/owner-decisions-2026-11-20.md#o7-backup-bucket-lifecycle-and-the-delete-lock-items-11-12)).
- [ ] Repository variables first: `ENFOLDED_BACKUP_APP=enfolded-staging` and
  `ENFOLDED_BACKUP_S3_REGION=auto`. The backup workflow already runs on a
  schedule, and with the app variable unset it targets `enfolded-beta`. Set it
  before the last secret below, so no scheduled run between the two steps
  aims at production.
- [ ] The GitHub `backup` environment: deployment branches `main` only, and
  administrator bypass off.
- [ ] Its environment secrets:
  - `BACKUP_FLY_SSH_TOKEN`;
  - `ENFOLDED_BACKUP_S3_ACCESS_KEY_ID` and `ENFOLDED_BACKUP_S3_SECRET_ACCESS_KEY`;
  - `ENFOLDED_BACKUP_S3_BUCKET` and `ENFOLDED_BACKUP_S3_ENDPOINT`;
  - the read-only pair, `ENFOLDED_BACKUP_S3_LIST_ACCESS_KEY_ID` and
    `ENFOLDED_BACKUP_S3_LIST_SECRET_ACCESS_KEY`. The code allows leaving both
    unset, but O7 chooses this pair for the twin's health check, and the
    workstation check below uses it. Install both; one alone fails the gate.

  Then delete any repository copies of those names and of `FLY_API_TOKEN`.
- [ ] The backup Fly token is an SSH token, not a deploy token:
  ```bash
  fly tokens create ssh -a enfolded-staging --expiry 720h
  ```
  It can add a WireGuard peer that reaches every app in the Fly organization.
  Decide whether that reach is acceptable ([Fly token](backup-bucket.md#fly-token)).
- [ ] One manual dispatch of "Off-host backup" from `main` stores a validated
  snapshot. Check it from your terminal. First export
  `ENFOLDED_BACKUP_S3_BUCKET`, `ENFOLDED_BACKUP_S3_ENDPOINT`,
  `ENFOLDED_BACKUP_S3_REGION` and the read pair (`ENFOLDED_BACKUP_S3_LIST_*`;
  see [the backup bucket guide](backup-bucket.md)); the AWS CLI must be
  installed. Then run:
  ```bash
  python scripts/backup_health.py --app enfolded-staging
  ```
  It must exit 0. Exit 2 means status unavailable (credentials, CLI or bucket
  access), not a missing backup; exit 1 means no fresh validated snapshot.
  Only then set `ENFOLDED_BACKUP_REQUIRED=true`.
- [ ] The dispatcher and the heartbeat monitor, on two separate hosts
  ([backup dispatch](backup-dispatch.md)). Set the heartbeat URL as the
  environment secret `ENFOLDED_BACKUP_HEARTBEAT_URL`.
- [ ] The `/guide` uptime check and the voice-health alert, sent to the project
  address with the second operator copied (O14).

## D. Notice and community policy (O6, O12 steps 1–6)

**Needs:** #193 (C2), merged on 2026-12-05 as `ecf44c4`. It carries the notice
template and the watch community-policy template. Redeploy through the
**Deploy staging** workflow (Actions → Deploy staging → Run workflow, on `main`).

Your values (never copy a placeholder into a secret):
- [ ] **Contact address:** the project address you read daily.
- [ ] **Twin destroy date:** seven days after the last session. With sessions
  on 10 and 11 December that is **18 December**. It is 17 December only if no
  session runs on the 11th. An open or acknowledged report extends it.
- [ ] **Research-record deletion date.**
- [ ] **Data-use sentence:** from your signed data-use note. It names the
  provider and says tester text is not used for training.
- [ ] **Sentry line:** required, since Sentry is on (O14). #193's template
  has a draft.

Steps:
- [ ] Fill the community policy from the
  [watch policy template](../development/community-reporting.md#watch-policy-template),
  merged with #193 (C2).
  Then check it offline:
  ```bash
  python main.py community-policy --check --policy <file>
  ```
- [ ] Put it on the volume: `fly ssh sftp shell -a enfolded-staging`, then
  `put` it to `/data/community-policy.json`.
- [ ] Set the notice and policy secrets in one command, so there is one restart.
  Each value must be a single line: join the wrapped template lines. #193's
  text contains apostrophes ("the facilitator's research notes"), which end
  a single-quoted value. So wrap each value in double quotes, and make sure the
  text has no `$`, backtick, `"` or `\`.
  ```bash
  fly secrets set -a enfolded-staging NESTED_WORLDS_COMMUNITY_POLICY=/data/community-policy.json NESTED_WORLDS_TEST_CONTACT="<contact>" NESTED_WORLDS_TEST_RETENTION="<retention statement>" NESTED_WORLDS_TEST_DATA_USE="<data-use and Sentry lines>"
  ```
- [ ] Check that `GET /community` shows the expected revision, with chat and
  reports enabled, 90-day reports, your contact and the backup notice.
- [ ] Check that `GET /participation` shows `required: true` and `ready: true`,
  and that it serves the full contact, retention and data-use text, untruncated.
- [ ] Open the check key's `/app?key=…` URL yourself and acknowledge the notice.
- [ ] The all-off control, while AI is still off (runbook §8): read a place name
  from `GET /world?depth=1` with the check key, send an ordinary greeting to it
  on `/speak`, and confirm the reply carries `"ai": false`. Record it as all-off
  evidence, with the date and deployed commit. It is not a live-model pass;
  phase E records the `"ai": true` result after it.

## E. Turn AI on (O3, O5, O12 steps 1–8)

**Needs, before any paid call:**
- [ ] The data-use note for the provider, signed.
- [ ] A **$150 spend limit set on the provider account itself.** If the
  provider offers only an alert, stop and record a replacement decision.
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
- [ ] Recheck the served notice on this final configuration (O12 steps 5–6).
  The restart above loaded the live model policy, so repeat phase D's checks:
  `GET /community` shows the approved community-policy revision, chat and
  reports enabled, the retention, your contact and the backup notice;
  `GET /participation` shows the expected participation-notice revision,
  `required: true` and `ready: true`. Compare each endpoint with its own
  phase D result: the two revisions are different digests and need not match.
- [ ] Revoke the check key. If you need another later, use a new name such
  as `Stagingcheck2`; a revoked name stays taken.
- [ ] Tell Claude Code the deployed commit, so it can open the F2 evidence
  record (selected-commit evidence and the installed-wheel smoke).

## F. Rehearsals, admission and testers (O13, O8, O17)

**Needs:** #189 (G3), merged as `3452dbe`. Redeploy through **Deploy staging** so the
machine has `scripts/live_route_probe.py`, and tell Claude Code the new
deployed commit for the F2 record.

Commands that act on the world run on the machine, as
`fly ssh console -a enfolded-staging -C "python …"`. Three things run from your
workstation instead: `ws_soak.py`, the rubric run, and the Machine stop and
start drill (the image has no `flyctl`, and a stopped Machine has no shell).

- [ ] Name the second operator before the drills. The escalation drill needs
  them, and O8 and O17 want them named before any recruiting.
- [ ] Mint one one-word rehearsal key, plus three for the capacity check, from
  your terminal. Put the three in a private file outside the checkout.
  Acknowledge the notice with each one.
- [ ] G3 probes, using the runbook §8 command, with the one-word rehearsal key,
  not the revoked check key. For each case, in this order:
  1. Apply that case's server state with `fly secrets set` and wait for the
     restart to finish.
  2. Write the key to `/tmp/check-key` on the machine. The restart clears
     `/tmp`, so a file written before step 1 is gone.
  3. Run the case.
  4. Remove the file: `fly ssh console -a enfolded-staging -C "rm -f /tmp/check-key"`.

  Run the cases in this order:
  1. **success:** kill switch off, routes approved, allowances unspent.
  2. **kill-switch hold**, straight after success: change only the kill switch
     to on, with every cap and ceiling still having headroom, and run the hold
     command plus `--reservations none`. A spent cap or ceiling produces the
     same hold with zero reservations even while AI is on, so this case
     certifies the switch only when nothing else is spent. Plain `--case hold`
     accepts some billed moderation calls, so it cannot certify the switch
     either.
  3. **identity:** the kill switch still on.
  4. **hold:** kill switch off again, then a spent classify or model-action cap,
     or a spent dollar ceiling.
  5. **quiet:** only the voice cap spent.

  Restore O5's values and `NESTED_WORLDS_DISABLE_AI=0` afterwards.
- [ ] The single-grader rubric run, on your workstation and not against the
  twin ([model-policy guide](../development/model-policy.md#single-grader-live-rubric-run)).
- [ ] Capacity check:
  ```bash
  .venv/bin/python scripts/ws_soak.py --url https://enfolded-staging.fly.dev --clients 3 --keys-file <file>
  ```
- [ ] Drills, on the machine where they are commands:
  - block and unblock;
  - sanction suspend and lift;
  - `python main.py redact`;
  - the urgent escalation with your second operator;
  - the report queue checks, `python main.py report list` and
    `python main.py report list --state acknowledged`;
  - Machine stop and start, from your workstation: find the Machine id with
    `fly machine list -a enfolded-staging`, run
    `fly machine stop <id> -a enfolded-staging --wait-timeout 60s` (without
    `--wait-timeout` the command returns before the Machine has stopped), then
    `fly machine start <id> -a enfolded-staging`, and wait until
    `curl https://enfolded-staging.fly.dev/health` answers `ok`;
  - `python scripts/beta_metrics.py --days 1`;
  - confirm the 18+ question appears.
- [ ] O9's accounting-stop rehearsal, on a **separate throwaway Fly app**, not
  this twin ([rehearsal](../development/model-policy.md#rehearsal), steps in
  [Clearing the stop](../development/model-policy.md#clearing-the-stop)). It
  covers a settled reservation, a stop the application produces (not a
  hand-inserted latch row), the four evidence items, the hand-SQL clear, the
  restart, and one controlled call that settles after it. Record whether that
  call settled. G3's kill-switch and spent-cap cases do not test this path.
  Until the rehearsal has passed, a latch during the watch ends the AI-on
  session; never attempt a first clear during a participant session
  ([watch kit](../evaluation/2026-11-02-newcomer-watch-kit.md#before-the-first-session-operator)).
- [ ] Revoke all rehearsal keys. Log every rehearsal with its date in the
  private record.
- [ ] O17's admission gate. Before any playable tester key, every Watch-column
  entry requirement, 1 to 8, in the
  [admission table](../roadmap/beta-launch-checklist.md#admission-gate) has dated
  evidence against the deployed commit, or a written not-applicable decision
  that names the selected scope. This checklist covers only part of that table:
  requirement 3, for example, also needs the arrival, navigation,
  Speak/Puzzle/Act, consequence and reconnect smoke on each admitted device, with
  keyboard, reduced-motion, sound and fallback checks. O17 names these among
  the evidence:
  - C1, C2, G1, G4, X2 and L5 merged and deployed;
  - O12's checks and the F2 record;
  - O5's caps set;
  - G3's probes passed;
  - every O13 rehearsal logged;
  - protocol 2's pre-recruitment record written;
  - the world's recovery status confirmed (phase C).
- [ ] Record ADR-035 acceptance. It is needed before any tester URL is sent.
- [ ] Testers confirmed, each one eligible under O6: 18 or older **and in your
  own country**. The app asks only for age, so check the country privately
  when lining each tester up, before any invitation
  ([inviting testers](../evaluation/2026-11-02-newcomer-watch-kit.md#inviting-testers)).
- [ ] Mint one key per tester. Send each URL privately to its tester only:
  never in an issue, a PR, a chat channel or a CI log.

## Due before the cohort, not the watch

- **Hosted restore rehearsal (P4)** and **timed rollback (F4)**. Both run on
  this twin. P4 is also what the read-out's world-status default needs.
