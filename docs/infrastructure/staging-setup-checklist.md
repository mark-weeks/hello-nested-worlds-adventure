# Fly staging twin: owner setup checklist

*Prepared 2026-12-05 against `main` at `3bf5600`. This is an ordering aid
for the owner, not a new procedure. It sequences steps that are already
written in [the Fly runbook](fly-deployment.md):
[§3a](fly-deployment.md#3a-staging-rehearsal--before-the-permanent-world-begins),
["Participation notice and adult confirmation"](fly-deployment.md#participation-notice-and-adult-confirmation),
["Approved live controlled text"](fly-deployment.md#approved-live-controlled-text)
and [§8](fly-deployment.md#8-launch-window). It also follows owner decisions
[O2](../roadmap/owner-decisions-2026-11-20.md#o2-fly-staging-twin-and-check-key),
[O8](../roadmap/owner-decisions-2026-11-20.md#o8-people-and-dates),
[O12](../roadmap/owner-decisions-2026-11-20.md#o12-deploy-time-steps-on-the-twin)
and [O13](../roadmap/owner-decisions-2026-11-20.md#o13-operator-rehearsals).
Where this list and the runbook differ, the runbook governs. No Fly, GitHub
environment or provider state was checked when this was written. The staging
deploy workflow had never run, and the backup job's secrets were unset.
Hosted state is otherwise unverified.*

**Target:** watch sessions on Thursday 10 and Friday 11 December 2026. They
moved from 8 December because G3 had not merged by 2 December (O8). Working
backwards:

| By | Phase |
|---|---|
| Sun 6 Dec | A–B: account, app, token, first all-off deploy, check key |
| Mon 7 Dec | C: notice and community policy live; #193 merged and redeployed |
| Tue 8 Dec | D: AI on, `ai: true` confirmed |
| Wed 9 Dec | E: rehearsals; tester keys minted |

Phases A and B need no pull request to merge first.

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

## B. First deploy, all-off (O2 steps 4–5)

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
- [ ] Optional: Sentry.
  1. Run `fly secrets set -a enfolded-staging SENTRY_ENVIRONMENT=staging`.
  2. Check that `printenv SENTRY_ENVIRONMENT` on the machine prints `staging`.
  3. Only then set `SENTRY_DSN`.
- [ ] Tell Claude Code the deployed commit, so it can open the F2 evidence record.

## C. Notice and community policy (O6, O12 steps 1–6)

**Needs:** #193 (C2) merged. It carries the notice template and the watch
community-policy template. After merging it, redeploy through the
**Deploy staging** workflow (Actions → Deploy staging → Run workflow, on `main`).

Your values (each one a single line; never copy a placeholder into a secret):
- [ ] **Contact address:** the project address you read daily.
- [ ] **Twin destroy date:** 17 Dec (seven days after a 10 Dec last session),
  or 18 Dec if the 11 Dec spare day is used.
- [ ] **Research-record deletion date.**
- [ ] **Data-use sentence:** from your signed data-use note. It names the
  provider and says tester text is not used for training. Add the Sentry line
  only if you enabled Sentry.

Steps:
- [ ] Fill the community policy from the watch template in
  [the community reporting guide](../development/community-reporting.md).
  The template arrives with #193 (C2).
  Then check it offline:
  ```bash
  python main.py community-policy --check --policy <file>
  ```
- [ ] Put it on the volume: `fly ssh sftp shell -a enfolded-staging`, then
  `put` it to `/data/community-policy.json`.
- [ ] Set the notice and policy secrets in one command, so there is one restart:
  ```bash
  fly secrets set -a enfolded-staging NESTED_WORLDS_COMMUNITY_POLICY=/data/community-policy.json NESTED_WORLDS_TEST_CONTACT='<contact>' NESTED_WORLDS_TEST_RETENTION='<retention statement>' NESTED_WORLDS_TEST_DATA_USE='<data-use sentence>'
  ```
- [ ] Check that `GET /community` shows the expected revision, with chat and
  reports enabled, 90-day reports, your contact and the backup notice.
- [ ] Check that `GET /participation` shows `required: true` and `ready: true`.
- [ ] Open the check key's `/app?key=…` URL yourself and acknowledge the notice.

## D. Turn AI on (O3, O12 steps 1–8)

**Needs, before any paid call:**
- [ ] The data-use note for the provider, signed.
- [ ] A **$150 spend limit set on the provider account itself.** If the
  provider offers only an alert, stop and record a replacement decision.
- [ ] A staging-only provider key.
- [ ] `config/model-policy.watch.example.json`, filled as a private copy:
  prices, USD ceilings, model ids and resolved-model allowlist, and
  `reasoning_effort` set to `none`. Then check it offline:
  ```bash
  python main.py model-policy --check --policy <file>
  ```
  Read the reservation report it prints and confirm the amounts.

Steps:
- [ ] `put` the policy file to `/data/model-policy.json`.
- [ ] One `fly secrets set` with:
  - the policy path;
  - all four `*_PROVIDER=openai_compatible`;
  - all four `*_MODEL` ids;
  - the base URL, API key, `STRUCTURED_OUTPUTS=1`, `SEND_STORE_FALSE=1`,
    the timeout and the reasoning effort;
  - the watch call caps, each with its legacy twin
    (["Watch call caps"](../development/model-policy.md#watch-call-caps)).

  Use the runbook's block ("Approved live controlled text") as the template.
  Kill switches stay at 1 for this restart. Never `printenv` the key.
- [ ] Set `NESTED_WORLDS_DISABLE_AI=0`. Keep `NESTED_WORLDS_REQUIRE_MODEL_POLICY=1`
  and `NESTED_WORLDS_DISABLE_IMAGES=1`.
- [ ] On the machine, check that `printenv NESTED_WORLDS_DISABLE_AI` prints `0`,
  and that `python main.py models` shows the controlled routes.
- [ ] Run the speak check with the check key. It must print `"ai": true`.
  A failed grep is a stop, not a pass. Send it to the place name that
  `GET /world` returns, not the label the panel shows: `/speak` answers a
  panel label with 404.
- [ ] Revoke the check key. If you need another later, use a new name such
  as `Stagingcheck2`; a revoked name stays taken.

## E. Rehearsals and testers (O13, O8, O17)

**Needs:** #189 (G3) merged, for the live probes.

- [ ] Mint one rehearsal key, plus three for the capacity check, from your
  terminal. Put the three in a private file outside the checkout. Acknowledge
  the notice with each one.
- [ ] G3 probes: `--case success`, `hold`, `quiet`, `identity`. Use the runbook
  §8 command. Put the one-word rehearsal key, not the revoked check key, in
  the key file the command reads (`/tmp/check-key` on the machine). Remove
  that file afterwards.
- [ ] Capacity check:
  ```bash
  .venv/bin/python scripts/ws_soak.py --url https://enfolded-staging.fly.dev --clients 3 --keys-file <file>
  ```
- [ ] Drills:
  - block and unblock;
  - sanction suspend and lift;
  - `python main.py redact`;
  - the urgent escalation with your second operator;
  - the report queue checks: `report list` and `report list --state acknowledged`;
  - `fly machine stop` and restart;
  - `python scripts/beta_metrics.py --days 1`;
  - confirm the 18+ question appears.
- [ ] Revoke all rehearsal keys.
- [ ] Record ADR-035 acceptance. It is needed before any tester URL is sent.
- [ ] Second operator named. Testers confirmed.
- [ ] Mint one key per tester. Send each URL privately to its tester only:
  never in an issue, a PR, a chat channel or a CI log.

## Not needed for the watch, but due before the cohort

- **Off-host backups.** Create the `backup` environment (main-only) and its
  secrets: the Fly SSH token and the six R2 values. Delete any repository
  copies of those secrets.
- **Hosted restore rehearsal (P4)** and **timed rollback (F4)**. Both run on this twin.
