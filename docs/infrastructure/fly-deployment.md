# Deploying to Fly.io

This guide walks through standing up Enfolded on Fly.io for
the initial beta. It assumes shell access to a clone of this repository.
Every app using the committed Fly configuration, production included, starts
with controlled model dispatch required and all external routes disabled.
No provider credential is needed for that initial quiet deployment.

End state: one VM in one region, one shared canonical world, SQLite on a
persistent volume, the React frontend baked into the image, Sentry wired in,
and per-user invite keys distributed to your testers.

Same-schema rollback is [below](#same-schema-release-rollback). Incidents
(kill switches, redaction, who decides) are the
[incident response playbook](incident-response.md).

---

## 1. Prerequisites

- A [Fly.io account](https://fly.io) with billing set up (the beta fits
  in the free tier, but card-on-file is required).
- The `flyctl` CLI installed locally:
  ```bash
  curl -L https://fly.io/install.sh | sh
  fly auth login
  ```
- For a later approved live rehearsal, a reviewed controlled adapter and
  provider account/key, model, endpoint, prices, dollar amounts and retention.
  This build supports only the built-in Chat Completions transport.
  ADR-035 stays Proposed until the owner records acceptance. The gate for the
  disposable twin's first probe, and the later gate for production and for
  any session a participant joins, are both in
  [approved live controlled text](#approved-live-controlled-text).
- Leave `FAL_KEY` unset. In controlled mode images answer the authored quiet
  line with `images: false` unless the model policy enables its
  [image route](../development/model-policy.md#the-image-route), which uses the
  OpenAI-compatible base and key and never `FAL_KEY`. The drawn scene and
  built-in node art still render.
- Optionally, a Sentry DSN (`SENTRY_DSN`). Sentry is already a default
  dependency — setting the DSN is sufficient to activate it.

---

## 2. Add the deployment files

Three files in the repo root. Commit them in a single PR — they're the
deployment contract.

### `Dockerfile`

Multi-stage build: Node stage compiles the frontend, Python stage
installs the package and serves it. `NESTED_WORLDS_DATA_DIR=/data` puts the
SQLite store on the persistent volume, for the server and for operator
sessions alike (see [Operator sessions and the database](#operator-sessions-and-the-database)).

```dockerfile
# --- Stage 1: build the React frontend (served at / and /app) ---
FROM node:20-slim AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./frontend/
RUN cd frontend && npm ci
COPY frontend ./frontend
COPY static ./static
# The postbuild step copies the project license and notices into static/app.
COPY LICENSE NOTICE THIRD_PARTY_NOTICES.txt ./
RUN cd frontend && npm run build

# --- Stage 2: Python runtime ---
FROM python:3.11-slim
WORKDIR /app

# DB lives at $NESTED_WORLDS_DATA_DIR/.nested-worlds/worlds.db, on the volume.
ENV HOME=/data \
    NESTED_WORLDS_DATA_DIR=/data \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

# Install Python deps first for layer caching.
COPY pyproject.toml ./
RUN pip install -e ".[anthropic]" || true

# Copy the rest of the source.
COPY . .

# Overlay the freshly built frontend bundle.
COPY --from=frontend /build/static ./static

# Reinstall now that the package source is present so the editable
# install picks up the modules.
RUN pip install -e ".[anthropic]"

EXPOSE 8080
CMD ["python", "main.py", "serve", "--host", "0.0.0.0", "--port", "8080"]
```

### `.dockerignore`

Keeps the image small and avoids leaking local state into the build
context.

```
.git
.github
.pytest_cache
__pycache__
*.pyc
*.egg-info
.env
.venv
frontend/node_modules
docs
tests
```

### `fly.toml`

> **The committed `fly.toml` at the repo root is authoritative** — it is
> guarded by `tests/test_deploy_config.py` and may drift ahead of the
> illustrative copy below (sizing and limits in particular). When in doubt,
> read the real file.

Pin to a single region, a single machine, and mount a volume at
`/data`. `NESTED_WORLDS_TRUST_PROXY=1` tells the rate limiter to trust
Fly's edge proxy and read the real client IP from the `Fly-Client-IP`
header (Fly overwrites it, so it can't be spoofed). Do **not** rely on
the left-most `X-Forwarded-For` value — Fly *appends* the real client IP,
so the left-most entry is attacker-controlled and would let a client mint
a fresh rate-limit bucket per request. The `[http_service.concurrency]`
block bounds connections at the Fly-proxy layer; the app additionally caps
concurrent WebSockets via `NESTED_WORLDS_MAX_WS_CONNECTIONS` /
`NESTED_WORLDS_MAX_WS_PER_IP`. Plain HTTP has three further bounds, each
read at request time. `NESTED_WORLDS_HTTP_READ_TIMEOUT` (default 30
seconds) is the deadline for the request line, headers, and body.
`NESTED_WORLDS_HTTP_WRITE_TIMEOUT` (default 30 seconds) is separate: it
bounds one blocked response send, not the whole body, so a client that
keeps accepting bytes — a slow download of a scene image or a world tree —
is not cut off for taking longer than 30 seconds overall. A client that
stops reading is dropped after 30 seconds and the handler slot is freed.
Thirty seconds matches the read budget: long enough for congestion or a
brief pause, short enough that a silent reader cannot pin a thread until
restart. A finished WebSocket upgrade lifts both timers and the session
keeps the existing 60-second idle timer. `NESTED_WORLDS_MAX_HANDLER_THREADS` (default 160) caps threads
inside requests, including open WebSockets. Past that, a new connection
gets `503` with `Retry-After: 2` and `{"error":"server busy"}` instead of
waiting. 160 is above the WebSocket default (128, or 96 in the committed
`fly.toml`) and above the proxy `hard_limit` of 150, so those still shed
first. A saturated cap also answers `/health` with 503. That is deliberate:
the refusal is sent before the request is read, so exempting `/health`
would mean reading on the accept path, and a process that is refusing
every player should fail its health check. The write timeout is what
keeps a client that stopped reading from making that 503 last. A client that
takes longer than the read budget to send — a stalled link, or a very
slow upload of the 64 KB maximum body — is closed; a body that stalls
after the headers returns `408`.

`NESTED_WORLDS_CANONICAL_SEED=382` is the deliberately curated launch choice
(`docs/evaluation/2026-08-03-launch-world-census.md`), not a player input.
ADR-007 makes the first production birth permanent and shared; a heartbeat tick
or `/world` request can materialize it once the server is running. Confirm the
production volume is empty before that first start. Staging uses its own
disposable volume, so its birth is rehearsal data, never production canon.

```toml
app = "enfolded-beta"          # change to your unique app name
primary_region = "iad"              # pick the region closest to your testers

[build]
  dockerfile = "Dockerfile"

[env]
  HOME = "/data"
  NESTED_WORLDS_DATA_DIR = "/data"         # the DB directory, also for `fly ssh console` sessions (their HOME differs)
  NESTED_WORLDS_CANONICAL_SEED = "382"    # curated pre-launch; one shared world
  NESTED_WORLDS_TRUST_PROXY = "1"          # safe only behind Fly's edge
  NESTED_WORLDS_MAX_WS_CONNECTIONS = "96"  # under the proxy hard_limit; headroom on 1GB
  SENTRY_ENVIRONMENT = "beta"

[http_service]
  internal_port = 8080
  force_https = true
  auto_stop_machines = false        # keep the in-memory rate limiter / rooms alive
  min_machines_running = 1          # never suspend: persistent WS + in-memory state
  processes = ["app"]

  [http_service.concurrency]
    type = "connections"            # WS sessions are long-lived connections
    soft_limit = 120
    hard_limit = 150                # leave margin above the app's WS cap (96)

  [[http_service.checks]]
    method = "GET"
    path = "/health"                # cheap, gate-exempt, never calls the LLM
    interval = "30s"
    timeout = "5s"
    grace_period = "10s"

[mounts]
  source = "enfolded_data"
  destination = "/data"

[[vm]]
  size = "shared-cpu-1x"
  memory = "1024mb"                 # headroom for thread-per-connection + in-flight LLM
```

---

## 3. First deploy

**PR #174's first schema-33 deployment is restricted to the throwaway
`enfolded-staging` world (§3a).** Rehearse private chat/report storage, deletion
and restore there first. The production commands in this section describe later
release work; preparing this candidate does not authorize a real migration or
deployment, and a retained/cohort rollout needs its separate owner instruction.

Before running anything: **edit the committed `fly.toml`** — set a
unique `app` name and the `primary_region` closest to your testers, and
commit the change. That file is the deployment contract
(`tests/test_deploy_config.py` guards it); the commands below must match
what it says.

**Before the next deployment, the owner must choose the chat/report rollout.**
Without a community policy, this release disables new human traveler chat and
reports in **all modes, including production**. For a chat-enabled watch, the
operator configures until-deleted chat and the applicable documented report
window, contact and backup wording in the policy before tester access.
Alternatively, the owner may explicitly choose to
deploy or run the watch with chat/report collection off. This runbook chooses
neither rollout. Report windows of 90 days for the watch and 180 days for the
cohort are documented decisions only, not checked-in deployment selections. Follow
the
[community preflight](#private-traveler-chat-and-reports) for the selected state;
the default is a behavior change, not implicit approval of a chat-off watch.

> **The first invited outside player starts the permanent world**
> ([ADR-004](../decisions/ADR-004-day-one-data-policy.md) section 3; confirmed by the
> [2026-11-18 owner decisions](../roadmap/owner-decisions-2026-11-18.md), item 9).
> That is the first person other than the operator who plays, by either entry
> path in §6: a key the operator minted (`invite mint`) or a registration
> invite they redeemed (`invite create`). From then on the database is never
> wiped between cohorts — whatever your first testers do becomes history the
> project carries forward, forever.
> Rehearse on the staging twin (§3a), not here: ADR-004 puts a disposable world
> on staging, and the launch checklist bars a reset once this world's status is
> declared, even before the first invited outside player enters (the owner's
> answer of 2026-11-19, item 9). The status is declared at the watch read-out
> (item 10); a production world booted after that is not reset from its first
> boot.
> A production boot births the world at its first heartbeat tick,
> about three minutes in, or at the first `/world` request if that comes
> sooner. From that tick the cast starts pinning puzzles and writing history.
> Mint the first key in step 5 of the commands below, from a terminal, before
> the URL is shared. [Section 6](#6-mint-invite-keys) is the form of that
> command. A workflow does not mint it:
> `.github/workflows/deploy-staging.yml` mints no invite keys. Give a key or
> an invite to someone else only when you mean it.

> **Hold: the puzzle salt comes first.** Do not run the first production deploy
> below until the salt's code is on `main` and the audited production salt is
> set with the first-deploy secrets
> ([ADR-038](../decisions/ADR-038-deployment-puzzle-salt.md), B1 and B2; item 22
> of the [2026-11-18 owner decisions](../roadmap/owner-decisions-2026-11-18.md)).
> A production boot without it pins unsalted puzzles at the first tick or
> `/world` request, and they stay until their places renew. The disposable
> staging twin has its own timing (item 22).

Run these from the repo root.

```bash
# 1. Create the app (no deploy yet), matching the name you set in fly.toml.
fly apps create enfolded-beta

# 2. Provision the persistent volume in the same region as the app.
fly volumes create enfolded_data --region iad --size 1

# 3. Optional error reporting. Keep provider credentials absent and both
#    committed external kill switches at 1 for this first, all-off deploy.
fly secrets set SENTRY_DSN=https://...ingest.sentry.io/...

# REQUIRED for any public deployment: close the invite gate. There is no
# shared key — the gate is the per-user `invite_keys` table and stays OPEN
# until the first per-user key or registration invite is issued (§6);
# from then on it stays closed, even if every key is later revoked. An ungated server is an open
# proxy if external routes are later enabled. The daily
# caps are not an access gate. The first key is step 5, after this deploy,
# and it is minted from a terminal. Do not share the URL until then.

# 4. Deploy. (--first-deploy skips the pre-deploy backup — nothing to back
#    up yet. Every subsequent deploy goes through scripts/deploy.sh plain.)
scripts/deploy.sh --first-deploy

# 5. Mint the first key at once. This closes the invite gate. Never mint a
#    key in CI. '<operator>' stands in until the operator supplies the name.
#    The command uses the app name in fly.toml (enfolded-beta). It does not
#    pass -a, and it is not the staging check-key mint.
fly ssh console -C "python main.py invite mint --name '<operator>' --note 'first key, gate closed'"
```

`fly deploy` builds the Docker image remotely, ships it to the region,
attaches the volume, and rolls the machine over to the new image. First
deploy takes ~3-5 minutes.

### 3a. Staging rehearsal — before the permanent world begins

Production springs two one-way doors. The first production deploy births
the world, so the content banks freeze for it. The first invited outside
player then makes its history permanent (ADR-004 section 3), whichever invite
path they use. A reset is barred sooner once the world's status is declared
production (launch checklist R3; the owner's answer of 2026-11-19, item 9 of
the [2026-11-18 owner decisions](../roadmap/owner-decisions-2026-11-18.md)): a
production world whose status is declared before its first deploy is not reset
from that deploy. A twin declared disposable is outside this rule.
Rehearse on a
disposable twin first (ADR-005): the onboarding watch, the WS soak, and
the live-voice probe all run against a world that is thrown away, and
the deploy runbook itself gets exercised end-to-end before the run that
counts. Everything below is the production procedure with a different
app name — `scripts/deploy.sh` honors `FLY_APP`.

**Staging is declared disposable** (ADR-004, 2026-10-25 amendment). Its
world, chronicle and invite keys are rehearsal data, never production canon.
They are destroyed with the app before launch. Tell every tester that its
history is temporary (pilot protocol 2).

The first schema-33 deployment must use this throwaway `enfolded-staging` app
and its own disposable volume. Keep its private chat log with that world and
delete it when the world is disposed of, after resolving complaint holds.

**Venue for the newcomer watch (owner, 2026-11-07):** "Let's expedite the
test build, preferably in a staging environment rather than local." The
owner prefers this staging twin for the 2-3 newcomer watch. The local,
declared-disposable world in the
[facilitator kit](../evaluation/2026-11-02-newcomer-watch-kit.md) stays a
fallback only.

#### One-time setup (owner)

Run these from the repo root, in this order. Keep the controlled all-off snapshot
and provider credentials absent during setup. The invite gate stays open until
the first key is minted (§6); close it before any later approved live activation.
In this default state, places and inhabitants answer the authored quiet line
(`"ai": false`). The frozen route policy is the dispatch boundary; merely adding
a key cannot grant a route. Name screening at mint is local and needs no provider
(`server/moderation.py`, `name_refusal`). Mint the keys early to close the
gate, but send them only after step 7.

```bash
# 1. A Fly account with billing (card on file), flyctl installed, and
#    `fly auth login` (§1).

# 2. The twin: same region, its own volume. The volume name must be
#    enfolded_data because the committed fly.toml mounts that name.
fly apps create enfolded-staging
fly volumes create enfolded_data -a enfolded-staging --region iad --size 1

# 3. A deploy token for the staging app only. In GitHub, create the
#    environment "staging" (Settings > Environments > New environment), set
#    its deployment branches to main only, and add the token to it as the
#    environment secret FLY_API_TOKEN_STAGING. Do not store it as a
#    repository secret: a workflow on any branch can read those. Paste it
#    exactly as printed. Never use an organization token for the
#    organization that holds production, and never a personal token
#    (fly auth token): either can reach production.
fly tokens create deploy -a enfolded-staging

# 4. First deploy, from this terminal on an up-to-date main checkout. The
#    workflow has no first-deploy option, because a first deploy skips the
#    backup and the schema check.
#    Declare the disposable world BEFORE its first boot. Missing notice
#    settings leave /health available but keep gameplay closed. No provider
#    keys belong on this first build. Complete the notice below before
#    sending any tester URLs.
#    Before this or any later deploy, record the owner's chat/report
#    rollout choice and check the selected community policy offline.
#    After boot, complete the metadata/notice checks below before tester
#    access. Missing policy disables chat and reports on production too.
fly secrets set --stage -a enfolded-staging NESTED_WORLDS_TEST_WORLD=1 NESTED_WORLDS_DISABLE_AI=1 NESTED_WORLDS_DISABLE_IMAGES=1
FLY_APP=enfolded-staging scripts/deploy.sh --first-deploy

# 5. Close the gate at once. First mint the check key, which step 7 uses
#    and then revokes, so no tester's key is ever used for a check. Its name
#    is one word, because the remote command is split into words. It is not
#    Watchcheck, the name the facilitator kit's staging check mints (#156):
#    a revoked name stays taken. Then mint one key per tester (2-3). Each
#    output line reads "Share the URL: https://enfolded-staging.fly.dev/app?key=...".
#    If it shows <BASE> instead (the command could not read the app name),
#    replace <BASE> with https://enfolded-staging.fly.dev. Keep the tester
#    URLs; do not send them yet (step 8).
fly ssh console -a enfolded-staging -C "python main.py invite mint --name Stagingcheck"
fly ssh console -a enfolded-staging -C "python main.py invite mint --name '<Name>' --note 'disposable staging watch'"
#    A name with an apostrophe, such as O'Brien, ends the single quotes
#    early and mints nothing. Put that name in escaped double quotes:
#    fly ssh console -a enfolded-staging -C "python main.py invite mint --name \"<Name>\" --note 'disposable staging watch'"

# 6. Secrets. Each ordinary `fly secrets set` restarts the machine;
#    no tester has a URL yet. First Sentry's environment name,
#    alone, then check it. Set SENTRY_DSN, which is optional, only if the
#    check prints staging ("Sentry environment", below).
fly secrets set -a enfolded-staging SENTRY_ENVIRONMENT=staging
fly ssh console -a enfolded-staging -C "printenv SENTRY_ENVIRONMENT"
fly secrets set -a enfolded-staging SENTRY_DSN=https://...ingest.sentry.io/...
#    This build requires an immutable model policy on hosted/test worlds.
#    Keep both external kill switches at 1 until "Approved live controlled
#    text" below is complete. A provider key alone cannot activate a route.
#    This controlled slice dispatches only through the built-in Chat
#    Completions transport. It refuses any other adapter, direct probes,
#    eval wrappers and images.
#    The watch is AI-on only after the owner fills
#    config/model-policy.watch.example.json, the offline check passes, and
#    the approved file is on the machine. The checked-in example is refused
#    until those owner values are filled. ADR-035 stays Proposed until the
#    owner records acceptance. Do not remove the policy requirement.
#    Before any paid call, set a $150 spend limit on the provider account
#    itself. That limit is not a policy field: the strict parse refuses an
#    unknown key, and the server neither knows nor enforces it. If the
#    account offers only an alert, stop and record a replacement decision.
#    Call caps are separate secrets. Set each neutral name and its legacy
#    name to the same unconfirmed integer in one secrets set. The names and
#    the unconfirmed drafts are in the controlled model policy guide under
#    "Watch call caps". Leave the image caps unset.
#    This step does not set the provider credential. That value is
#    NESTED_WORLDS_OPENAI_COMPATIBLE_API_KEY, set with the policy path in
#    "Approved live controlled text". Never print it and never printenv it.

# 7. Verify GET /community matches the selected enabled/off state and
#    GET /participation serves the revised, ready test-world notice.
#    Existing testers must re-acknowledge it; do not replay a refused
#    submission automatically. Complete the temporary-world notice
#    (below), then open the check
#    identity's /app invite URL yourself and acknowledge it. Do not accept
#    on a tester's behalf. Without acknowledgement a keyed /world or /ws
#    is refused with 428; an incomplete notice refuses gameplay with 503.
#    Check it with the check key from step 5, never a tester's: /health
#    ok, the gate closed. STOP before the speak line. Both kill switches
#    are still 1, so that grep cannot pass yet. Do not revoke the check
#    key, and do not start step 8. Complete "Approved live controlled text"
#    first (the policy file, the credential, the adapter settings, then
#    the text kill switch at 0). Come back to the speak line. It must
#    print "ai": true. A failed grep is a stop, not a pass. Only then
#    revoke the check key. If this block was already run through and
#    Stagingcheck was revoked, mint Stagingcheck2 the way "Teardown before
#    launch" says, acknowledge that new key, and use it on the speak line.
#    A revoked name stays taken. A live answer writes a
#    PLAYER_SPEAK row to the staging chronicle under the check key's name,
#    and the node's transcript is keyed on that key. Under a tester's key
#    it would read as that tester speaking before they arrived.
curl https://enfolded-staging.fly.dev/health
curl -i https://enfolded-staging.fly.dev/world        # 403 without a key
curl -s -H 'X-Beta-Key: <check key>' 'https://enfolded-staging.fly.dev/world?depth=1' | python3 -c 'import json, sys; print(json.load(sys.stdin)["world"]["name"])'
curl -s -X POST https://enfolded-staging.fly.dev/speak -H 'X-Beta-Key: <check key>' -H 'Content-Type: application/json' -d '{"message":"hello","node_name":"<the place name printed above>"}' | grep -o '"ai": true'
fly ssh console -a enfolded-staging -C "python main.py invite revoke <check key>"

# 8. Only after the speak line has printed "ai": true, and only once
#    protocol 2's prerequisites below are recorded and the owner has
#    recorded ADR-035 acceptance, send each URL to its tester only:
#    never in an issue, a PR, a chat channel or a CI log.
```

#### Private traveler chat and reports

The [community retention and reporting guide](../development/community-reporting.md)
governs the separate community policy. All new human WebSocket traveler chat uses
the private operator log in hosted and local modes, production included; no configured policy means
chat and reports are disabled, with no permanent fallback. Other gameplay keeps
its existing gates. No retention or backup duration is supplied by the code.
Before the next deploy, record the owner's selected rollout: an enabled policy
with until-deleted chat, the applicable documented report window, contact and
backup wording for a chat-enabled watch, or an explicit decision to deploy/watch
with collection off. Neither rollout is selected here. Validate the exact file
selected for that release offline before
configuring the server to load it:

```sh
python main.py community-policy --check --policy /private/community-policy.json
```

The checked-in disabled file is available for an explicitly chosen off state;
it is not an enabled policy with implicit durations. After the selected policy
is loaded by deployment/restart, inspect `GET /community`: its `revision`,
`chat.enabled`, `reports.enabled`, declared retention, contact and backup notice
must match the selected release state. An off deployment must report both
capabilities disabled. A chat-enabled watch must report the intended capabilities
enabled with the supplied wording. `/health` and an offline check alone do not
establish that the running server loaded the intended policy.

Chat accepts only `{"enabled": false}` or
`{"enabled": true, "retention_mode": "until_deleted"}`. A numeric chat TTL is
invalid. Enabled reports require explicit integer `retention_days`: the owner
selected 90 days for the watch and 180 days for the cohort as documented
operating decisions only. Configure the chosen file separately for the rollout.

On an existing disposable test world, this release changes the participation
notice even when collection is off; a later community-policy wording change
changes it again. Inspect `GET /participation` for the current notice, its changed revision,
and `required: true`, `ready: true`. Existing testers must read and acknowledge
that revision themselves before continuing. Do not reuse their old acceptance
or accept on their behalf. A refused or interrupted chat/report/action is not
automatically replayed after reconsent; preserve the draft and let the tester
choose whether to submit it anew.

Existing chronicle rows are not rewritten. Legacy chat is hidden from normal
public/model history while its established aggregate art contribution remains.
Place and inhabitant exchanges and authored ambient cast conversations still
follow their recorded-history rules; the notice must not promise all speech is
private. Configure the approved retention statements before participants accept
the revised notice. Assign an operator to check both `report list` and
`report list --state acknowledged` at least twice daily. Have a second operator
in place before the cohort and record coverage before tester access. The goal
is attention within 24 hours; this runbook does not establish that staffing is
already active or add notifications.
`community-status` and `community-prune` support operator checks and cleanup.
The provisional additive schema step requires human review at merge; a quiet
model policy does not approve community retention or its backup treatment.

#### Participation notice and adult confirmation

The [controlled model policy guide](../development/model-policy.md) describes
the required configuration, offline preflight and remaining live gates. Fly ships
the requirement and both external kill switches; the checked-in policy example
has every route disabled. A backup restore must keep external calls disabled
until the day's provider spend is reconciled; restoring an older ledger does
not restore the provider's bill.

The explicit `NESTED_WORLDS_TEST_WORLD=1` setting enables the temporary-world
gate; the app name and Sentry environment do not enable it. Keep it set
throughout the watch. Any world whose invite gate has ever closed also requires
the notice, independently of whether community collection is configured or
enabled. Issuing an operator key or registration invite latches that boundary
permanently: revoking the last key or temporarily
disabling chat or reports cannot remove the notice requirement. An uninvited
local development world without `TEST_WORLD` remains outside this study gate.

Before tester access, set these operator-owned notice values on the relevant
app with `fly secrets set`. The existing `TEST_` names serve both temporary
watches and continuing studies. Collection off does not waive these values:
configure `TEST_CONTACT`, `TEST_RETENTION` and `TEST_DATA_USE` even for a chat-off
watch or invited world. Use wording appropriate to that world; do not
promise a continuing world will be removed after a newcomer watch or copy
placeholder descriptions as policy:

| Setting | Required value |
|---|---|
| `NESTED_WORLDS_TEST_CONTACT` | The research owner or facilitator and a way to contact them. |
| `NESTED_WORLDS_TEST_RETENTION` | The approved retention/deletion treatment of the world database, consent records, research records and backups. State how to request deletion or leave the study and that backup copies are removed when those backups are deleted. This setting displays a statement; it does not schedule deletion. |
| `NESTED_WORLDS_TEST_MIN_AGE` | Optional compatibility setting: `18` only. The owner-set minimum is 18; an absent value keeps 18, and any conflicting value leaves the notice not ready. |
| `NESTED_WORLDS_TEST_DATA_USE` | The approved explanation of who receives study data, which model provider is used, and why. For this AI-on watch the sentence is the owner's signed data-use note: `<OWNER: provider name>`, not used to train a model, and the classes of text that note lists. Leave provider credentials unset until the approved policy file is installed. Do not copy this placeholder into the secret. |

The canonical setting is `1`. Case-insensitive `true`, `on` and `yes` also
enable it; absent/empty, `0`, `false`, `off` and `no` turn temporary mode off.
The continuing-study condition above still applies. An unknown value keeps
participation required but not ready, so a typo cannot silently open staging.

**Watch notice text (template).** For the disposable watch on
`enfolded-staging`, the served notice is assembled from five operator values:
the three `TEST_` secrets above (`server/participation.py`) and the community
policy's `contact` and `backup_notice`
([watch policy template](../development/community-reporting.md#watch-policy-template)).
The server writes the other lines itself (`server/participation.py`,
`community_policy.disclosure()`):

- the temporary-world line;
- the shared-history line (your name, exchanges and gameplay are recorded);
- the AI-travelers line;
- the acknowledgement-copy line: the operator keeps a private copy of the
  notice and the time you acknowledged it with the study records and their
  backups, under the retention statement. This line is why the retention
  template needs a research-record deletion date;
- the chat-log and 90-day report lines, derived from the policy;
- the recorded-exchanges line: place and inhabitant exchanges, and authored
  ambient conversations, stay in shared world history;
- the 18-or-older limit.

It shows them in this order: the fixed lines, then the chat, report and
recorded-exchanges lines; "Community questions and reports:" with the policy
`contact`; "Copies in backups are removed when those backups are deleted."
followed by the `backup_notice`; the age limit; then "Questions or
concerns:", "Retention and deletion, including backups:" and "Use of data and
model providers:" with the three `TEST_` values. Each value is one line. The template
below leaves every owner value as a named placeholder. Do not copy a
placeholder into a secret, and do not set these until each one is filled.

- **Contact.** `NESTED_WORLDS_TEST_CONTACT` and the policy `contact` are both
  `<OWNER: contact address>`: the project address the owner reads daily, not a
  personal inbox
  ([O6](../roadmap/owner-decisions-2026-11-20.md#o6-notice-and-community-policy-values-item-6)).
  The test contact names the facilitator, for example
  "The facilitator, Enfolded's owner: `<OWNER: contact address>`".
- **13 December 2026 watch.** The
  [13 December owner decisions](../roadmap/owner-decisions-2026-12-13.md)
  (L3) replace the retention and data-use templates below for that watch:
  no second operator, no research copy and no promised destroy date.
- **Retention.** `NESTED_WORLDS_TEST_RETENTION`, with the destroy date from
  O6 (seven days after the actual last watch session). G3 (#189) had not
  merged by 2 December, so O8 moves the first session to the 10 and
  11 December slots: the date is 17 December 2026 if the watch ends on
  10 December, or 18 December if it ends on 11 December. O6's 15 December
  case, two testers both on 8 December, no longer applies. An open or
  acknowledged report still extends the date. Add the research record's
  deletion date from
  protocol 2's pre-recruitment record
  ([O17](../roadmap/owner-decisions-2026-11-20.md#o17-recruiting-admission-and-the-read-out)):

  > This test world, with its private chat log and reports, will be
  > destroyed on `<OWNER: twin destroy date>`. If a report is still open or
  > acknowledged then, the world and the chat lines that report cites are
  > kept until the operator closes it, and the world is destroyed after that.
  > Reports are kept for 90 days from when they are made, or until the world
  > is destroyed if that comes first; an open report, and the lines it cites,
  > are kept until it is closed. Closing a report does not restart its 90
  > days and does not delete the lines it cited. Reports are private: the
  > owner and the designated second operator can read them, and so can read
  > the chat log. Private journal notes and unpublished profile text are
  > stored where the operator can read them. They are not shown to other
  > testers or sent to the model provider, and they are deleted when the
  > world is destroyed. To delete your chat messages or leave the study at
  > any time, write to `<OWNER: contact address>`. We keep a restricted
  > research copy of the test world. It includes your name, your recorded
  > gameplay, your exchanges with places and inhabitants, Ideas you
  > submitted and any profile you published. It does not include your
  > private chat, reports, journal notes or unpublished profile text. We
  > delete that copy, the facilitator's research notes and our record of
  > your acknowledgement on `<OWNER: research record deletion date>`.
  > Backup copies are removed when those backups are deleted, as the backup
  > statement above says.

  After filling it, check that the served `GET /participation` notice
  describes both the research copy's contents and its deletion date.

- **Data use.** `NESTED_WORLDS_TEST_DATA_USE` is the owner's signed data-use
  note, as its row in the table above says. For the AI-on watch it names the
  provider, `<OWNER: provider name>`, and says that tester text is sent to it
  only to run the game and is not used to train models. This template does not
  write that sentence. O14 adds a line about error reports to Sentry
  (item 13), `<OWNER: Sentry line>`. Include it only if `SENTRY_DSN` is
  actually set on the twin; if it is unset, the notice does not mention
  Sentry. A draft for the owner to edit, accurate for the current code
  (`server/observability.py` sets `include_local_variables=False` and
  `send_default_pii=False`):

  > If the app fails, a brief error report may be sent to Sentry, an
  > error-monitoring service. Those reports are configured not to include
  > the local variables of the failing code or your IP address.
- **Backup copies.** The policy `backup_notice` is O6's adopted wording, in
  the [watch policy template](../development/community-reporting.md#watch-policy-template).
  It covers the private bucket, which keeps copies until the operator deletes
  them after the world is destroyed, with no deletion date promised; the
  host's own disk snapshots, kept for about five days; and any copy the
  operator downloaded. Neither statement gives a backup age or a deletion date
  until the bucket's
  [erasure check](backup-bucket.md#erasure-check) is recorded
  ([O6](../roadmap/owner-decisions-2026-11-20.md#o6-notice-and-community-policy-values-item-6),
  [item 12](../roadmap/owner-decisions-2026-11-18.md#2-adopted-answers)).
- **Testers and dates.** `<OWNER: tester names/dates>` goes in the restricted
  research record (protocol 2), never in a secret: every tester reads the same
  notice. The session dates are
  [O8](../roadmap/owner-decisions-2026-11-20.md#o8-people-and-dates)'s.

Filling these values changes the notice revision. Every tester, and the check
identity, acknowledges the new revision before play.

Fly's [secrets documentation](https://docs.fly.io/apps/secrets) documents
`--stage` as deferring machine updates until a later deploy. That contract was
checked on 2026-11-10 for step 4's ordering; this batch did not run a live Fly
command. Ordinary `fly secrets set` updates the running machines, so complete
notice changes may restart clients and require their new acknowledgement.

`GET /participation` is public and serves the same notice used by both
clients, registration and the guide. Verify that it reports `required: true`
and `ready: true`, and the correct `temporary` value; `/health` alone does not
establish any of these. Registration requires its own affirmative 18-or-older
confirmation before minting a key and does not count as notice consent. Every participant, including an operator-minted
invite holder, must acknowledge the current notice before gameplay or a
WebSocket connection is allowed. Acceptance is a private participant-owned
record, separate from the chronicle, and follows invite rotation and other
devices. A changed notice requires a new acknowledgement and closes sockets
that have not accepted that revision.

The shared notice supplies separate unchecked age and participation controls,
including the plain statement "I confirm I am 18 years old or older."
`POST /participation` requires
`{ "accepted": true, "age_confirmed": true, "revision": "<current revision>" }`.
Both statements are hashed and retained in the same private notice snapshot.
Self-registration and operator-issued invitations must accept that same current
revision before play. This is self-attestation, not independent age verification;
the operator controls invitations. No date of birth is collected.

The notice also covers direct Journal and Ideas entry. A changed notice can
be reviewed during play or while another dialog is open. Acceptance resumes
the existing view without replaying a refused mutation. Consent-required 428
and participation configuration/check 503 are plain operational notice
decisions, separate from authored world voices. Continuing worlds keep their
standing shared-history disclosure alongside any required study notice;
temporary copy is selected only when metadata reports `temporary: true`.

The staging watch runs AI-on only after the approved policy file is on the
machine. Until then, leave provider credentials unset and keep both kill
switches at 1. Step 6 is where those secrets are set, and step 7's `/speak`
check requires `"ai": true` only after that activation. ADR-035 stays Proposed
until the owner records acceptance. These notices do not decide production chat
permanence, replace research consent, or close the beta's terms, privacy,
reporting and provider gates.

#### Approved live controlled text

The disposable twin may run the first live probe once the owner signs one
data-use note for one account at one endpoint, fills a private copy of
`config/model-policy.watch.example.json`, `model-policy --check` passes, and
the $150 spend limit is set on the provider account. That probe is the live
evidence for accepting ADR-035 and does not wait for the acceptance record.
Production, and any session a participant joins, also wait until the owner
records that acceptance. ADR-035 stays Proposed until then. The
[endpoint-check record](../evaluation/2026-11-20-chat-completions-endpoint-check.md)
recommends a candidate; it does not sign the note or fill the file. No command
below is authorization to choose an endpoint, set prices or amounts, or open
the world to a participant.

Before activation, record the signed data-use note, the model and
resolved-model allowlist, the verified input bound, the reviewed prices, the
global and per-participant USD ceilings, ledger retention and backup treatment.
Read the reservation rows from the offline check and confirm the amounts
against them. Set the $150 spend limit on the provider account before the
first paid call. That limit is not a field in the policy file.

The approved file is a private copy. It is not the checked-in example, and it
is not baked into the image. On the operator's machine, in the environment the
process will use:

```sh
python main.py model-policy --check --policy <approved file>
```

Copy that file onto the machine, for example with sftp
(`fly ssh sftp shell -a enfolded-staging`) into `/data/model-policy.json`.
A fresh twin has no Chat Completions base URL, no explicit model id, and no
adapter options in `fly.toml`. `initialize()` checks the enabled file against
that environment even while both kill switches stay at 1. A secrets set that
names only the file path restarts at once, and that boot fails the check.
Put the reviewed routing, model, and adapter settings in the same secrets set
as the path, so the one restart sees one matching environment. Run the offline
check in that same environment first.

The base URL is the policy endpoint with `/chat/completions` removed. Set
each task's provider to `openai_compatible`; the process default is a
different adapter. Set each task's model variable to that route's `model`
id. Moderation does not inherit `NESTED_WORLDS_MODEL`. The adapter has one
reasoning effort for the process, and every enabled route's
`reasoning_effort` must match it or `initialize()` refuses the file.
Leave `NESTED_WORLDS_OPENAI_COMPATIBLE_REASONING_EFFORT` unset only when
every enabled route says null. For the recommended candidate, do not leave
that null: the model page's default effort is medium, and reasoning tokens
count against `max_completion_tokens`. Set every enabled route to `none` and
set the env to that same token, unless the owner records a different effort.
Set `NESTED_WORLDS_OPENAI_COMPATIBLE_MAX_OUTPUT_PARAM` only when
the file does not say `max_completion_tokens`. The timeout value must be no
greater than every non-moderation route's `timeout_seconds`. Moderation's
call uses 3 seconds, so that route's timeout must be at least 3. The values
below are placeholders. Do not copy them in as the owner's choices. Never
print `NESTED_WORLDS_OPENAI_COMPATIBLE_API_KEY` and never `printenv` it.

```bash
fly secrets set -a enfolded-staging \
  NESTED_WORLDS_MODEL_POLICY=/data/model-policy.json \
  NESTED_WORLDS_PROVIDER=openai_compatible \
  NESTED_WORLDS_NODE_PROVIDER=openai_compatible \
  NESTED_WORLDS_INHABITANT_PROVIDER=openai_compatible \
  NESTED_WORLDS_INTENT_PROVIDER=openai_compatible \
  NESTED_WORLDS_MODERATION_PROVIDER=openai_compatible \
  NESTED_WORLDS_NODE_MODEL='<OWNER: model id>' \
  NESTED_WORLDS_INHABITANT_MODEL='<OWNER: model id>' \
  NESTED_WORLDS_INTENT_MODEL='<OWNER: model id>' \
  NESTED_WORLDS_MODERATION_MODEL='<OWNER: model id>' \
  NESTED_WORLDS_OPENAI_COMPATIBLE_BASE_URL='<OWNER: base URL>' \
  NESTED_WORLDS_OPENAI_COMPATIBLE_API_KEY='<OWNER: staging key>' \
  NESTED_WORLDS_OPENAI_COMPATIBLE_STRUCTURED_OUTPUTS=1 \
  NESTED_WORLDS_OPENAI_COMPATIBLE_SEND_STORE_FALSE=1 \
  NESTED_WORLDS_OPENAI_COMPATIBLE_TIMEOUT_SECONDS='<OWNER: seconds>'
```

The CLI freezes its own environment and file; it does not inspect the running
server's earlier snapshot. This restart leaves both kill switches at 1. The
check-key probe below may run once the owner has signed the note and this
check passes. It does not wait for the owner to record ADR-035 acceptance.
Sending a tester URL does.

Use a staging-only account and key for rehearsal. Keep the committed
requirement and `NESTED_WORLDS_DISABLE_IMAGES=1`. A disabled moderation route
holds text needing classification; enabling voice is not permission for its
screen to call a model. A few full-context reservations can exhaust a small
allowance even on short prompts; the reservation report is how you see that
before activating.

Fly's [configuration reference](https://docs.fly.io/reference/configuration#the-env-variables-section)
says a secret overrides an `[env]` value of the same name, and its
[secrets guide](https://docs.fly.io/apps/secrets) says an ordinary set updates
and restarts Machines. Checked against those official pages on 2026-11-14;
no live Fly command was run for this documentation check. Once **all** the gates
above are satisfied and the reviewed policy/configuration is ready, apply the
explicit text override, then inspect only that nonsensitive value:

```bash
fly secrets set -a enfolded-staging NESTED_WORLDS_DISABLE_AI=0
fly ssh console -a enfolded-staging -C "printenv NESTED_WORLDS_DISABLE_AI"
fly ssh console -a enfolded-staging -C "python main.py models"
fly ssh console -a enfolded-staging -C "python main.py voice-health"
```

`printenv` must print `0`. Confirm the controlled route policy in the plain CLI
output and match it to the deployed release and restart evidence. The CLI freezes
its own environment/file; it does not inspect the running server's earlier
in-memory snapshot after a file edit. Then return to step 7's speak line
and run it while the check key is still live. Do not revoke that key first.
If it was already revoked, mint `Stagingcheck2` as
[Teardown before launch](#teardown-before-launch) says, acknowledge it, and
use that key. The grep must print `"ai": true`. A failed grep stops the
sequence. That probe is the live evidence for accepting ADR-035. It may run
before the owner records the acceptance. Sending a tester URL waits for that
record and for the passing grep. Never use `models --probe` or
`voice-health --probe` in controlled mode: direct keyless probes are refused
because they have no participant reservation. The same checks apply to any
separately authorized production activation, naming that app explicitly.

To restore the committed quiet posture, set the override to `1`, or unset it and
check again. **Unsetting it restores the committed `1`; it does not enable AI.**
Restart/redeployment reloads the frozen policy; do not edit a live file or remove
`NESTED_WORLDS_REQUIRE_MODEL_POLICY` to bypass review. `DISABLE_AI` holds hosted voice
lines (`"held":true`, not the quiet line), quiets intention, and holds hosted
Ideas and published profiles without classifying them; chat and puzzle text can still be classified, so use the moderation kill
switch as well when all classifier traffic must stop. Images remain unsupported regardless of their switch.

**Before step 8.** Protocol 2's prerequisites apply on staging as they do
anywhere ([pilot protocol](../evaluation/2026-09-12-pilot-protocol.md),
"Scope and venue"): record the facilitator or research owner, the
observation dates, the supported devices, the client, the consent wording,
and the retention and deletion date in the restricted research record
before anyone is recruited. Protocol 2 also says: "Do not send invites until
the operator confirms the correct world and its recovery status." The
[facilitator kit](../evaluation/2026-11-02-newcomer-watch-kit.md)'s "Decide
before session one" list, its facilitator script and its "What to capture,
and where" rules apply on staging too. On `main` its setup, pre-session and
after-session commands are written for a local world and do not apply here;
#156 adds staging-twin versions of them. This
runbook does not settle the consent wording.

#### Hosted WebSocket rehearsal

Use the current probe against staging after its dedicated check participants
have accepted the notice. Put one personal check key per line in a private
file outside the checkout; never put keys on the command line or in an issue.
Before world discovery or any socket, the probe checks public `/participation`
metadata and requires a ready temporary world, then checks public `/community`
capabilities. Chat-off rehearsals require `--no-chat`; a chat-mode probe refuses
disabled chat before creating a world or opening a socket. It then uses authenticated
`/world` discovery, the served canonical seed and real nodes to verify
concurrent sockets, ordered movement and chat delivery:

```bash
.venv/bin/python scripts/ws_soak.py --url https://enfolded-staging.fly.dev --clients 12 --duration 60 --no-chat --keys-file /private/staging-soak-keys.txt
```

A run from one IP also needs the staging operator to size
`NESTED_WORLDS_MAX_WS_PER_IP` for those 12 sockets (the default is 8), or to
distribute the clients across addresses. Use staging-only limits and respect
the global cap; the probe does not weaken either limit. It reports refusals
as failures and does not accept notices automatically. Remove `--no-chat` only
for a deliberately chat-enabled rehearsal under the selected collection policy.
Chat-mode probes leave authored rehearsal lines in the private operator chat log,
under that policy's retention and deletion rules. Traveler messages leave no
chat event in world history. `--no-chat` suppresses those lines but still records
joins and movement. The probe is not read-only and
does not bypass the temporary-world preflight. A deliberate rehearsal on a
permanent world requires `--permanent-world-ok`, including with `--no-chat`;
this does not override absent, malformed or incomplete notice metadata.
Repeated chat receipts are reported as extra deliveries and fail the probe,
as missing receipts do. A chat-policy shutdown during the rehearsal, a private
chat-log storage failure and a moderation hold have separate failure reasons.
For a storage failure, inspect private-log availability before retrying; no probe
line is broadcast without its private commit. Record the JSON result with the
candidate commit and the staging configuration, and revoke the check keys
after the rehearsal.

Each client reads public notice metadata at entry and after a socket closes;
when a test notice is required, it also reads that participant's acceptance.
These reads share the normal per-IP read limiter. A cohort behind one NAT
therefore shares the read allowance as well as the socket cap. Measure that
staging burst, including reconnects and notice changes, rather than treating
the per-IP socket setting as the only shared limit.

**Sentry environment.** The committed `fly.toml` sets
`SENTRY_ENVIRONMENT = "beta"` in `[env]`, and `scripts/deploy.sh` passes no
extra arguments to `fly deploy`. Step 6 sets `SENTRY_ENVIRONMENT=staging` as
a staging secret once, by hand. The workflow could instead stage a
staging-only secret (`flyctl secrets set --stage -a enfolded-staging
SENTRY_ENVIRONMENT=staging`). It does not; the one-time secret in step 6
is the documented route. Fly's current official configuration reference confirms
that a secret overrides `[env]` (verified 2026-11-14; see the activation section).
Step 6's `printenv` is the check, and it runs before any DSN is set, so
staging sends Sentry nothing until the answer is known. If it prints `beta`,
give staging its own Sentry project's DSN so its events never mix with
production's, or leave `SENTRY_DSN` unset on staging.

#### Optional product analytics on staging

PostHog is off unless both settings below are present. It is meant for the
staging twin, where watching a tester's session is worth more than counts
from eight to twelve people; `scripts/beta_metrics.py` still answers the
counting questions from the world's own history and needs none of this.

```bash
fly secrets set -a enfolded-staging \
  NESTED_WORLDS_POSTHOG_KEY=phc_... \
  NESTED_WORLDS_POSTHOG_HOST=https://us.i.posthog.com
fly logs -a enfolded-staging | grep "Product analytics"
```

The key is the PostHog project token, which is public by design (every
browser receives it), and the host is that project's ingestion host. The log
line reads `Product analytics is on (https://us.i.posthog.com)`. A missing or
malformed value logs `Product analytics is off: ...` and the server boots
normally. In the PostHog project, session replay must be switched on, or the
browser records nothing. To stop, `fly secrets unset` either setting.

What is sent, and what is not:

- **From the server:** the kind of each chronicle event a player authored
  (session started or ended, moved, spoke to a place or traveler, puzzle
  attempted, solved or failed, scale act, act committed), the place name, and
  the player's credential hash, the same value the chronicle stores as
  `actor_identity`. For a player who registered through a group link, the
  group name the operator gave that link is set on their PostHog person
  (`invite_group`) when their browser asks for the analytics settings, which
  happens only after the notice is answered. No speech, chat, answers,
  display names or invite keys. Rows written by the world's own agents are
  skipped.
- **From the browser, `/` and `/app` only:** page and click events and a
  session recording, identified by the same hash. Every input is masked; the
  traveler chat log, chat lines in the event feed and the line the player
  just sent to a place or traveler are blocked out (`ph-no-capture`);
  console output and network requests are not recorded,
  and an invite key or name in any address is removed before sending. The
  scene canvas is recorded at two small frames a second. The registration,
  journal, guide and Ideas pages load no analytics code.
- **Still visible in a recording:** everything else the player sees,
  including place names, their own display name, what places and inhabitants
  answer, and history views that quote earlier exchanges, which are already
  world history.

While it is on, the app page's security policy gains the PostHog hosts in
`connect-src` and `worker-src 'self' blob:` for the recorder's worker.
Scripts still load from this server only. Nothing is requested before the
player has answered the participation notice, and whenever the notice
reopens (a revision, for example) recording and events stop until the
player has agreed again.

The notice must say so before the settings go on. Add a line to
`NESTED_WORLDS_TEST_DATA_USE`; changing that text is a notice revision, so
each tester is asked to agree again on their next visit. A draft for the
owner to edit, accurate for the current code:

> To improve the game we record how it is used with PostHog, an analytics
> service: which actions you take, which invite group you joined through,
> and a replay of your screen while you play. Text you type and traveler
> chat are left out of the replay.

#### Redeploying staging after a merge

`.github/workflows/deploy-staging.yml` redeploys the twin from GitHub
Actions, so an agent or the owner can do it without the owner's machine.
Dispatch it from `main` with no `--ref` (`gh workflow run deploy-staging.yml`,
or Actions > "Deploy staging" > Run workflow on `main`). GitHub offers it for
dispatch once the file is on `main`. It takes no inputs. To redeploy, always
dispatch a new run. Do not re-run an old run: a re-run keeps the commit of
the run it repeats, and the workflow refuses it once `main` has moved on.

What keeps it on staging:

- The app name `enfolded-staging` is written into the workflow. It is not an
  input or a repository variable. The first step refuses any other value,
  and the deploy step names the app again when it calls `scripts/deploy.sh`.
- It deploys `main` only. The first step refuses a run dispatched from any
  other branch, a tag or a pull request ref (`refs/pull/...`). There is no
  `ref` input, and a later step refuses a checkout that is not the
  dispatched commit.
- It refuses a commit that is not `main`'s tip when the check runs. It asks
  `origin` with `git ls-remote`, which needs no credential while the
  repository is public, and refuses if `origin` cannot be read. So a re-run
  of an old run cannot put an older commit over a newer deploy.
- It reads one token, `FLY_API_TOKEN_STAGING`, in the `staging` environment
  (step 3). The backup job's secret is `BACKUP_FLY_SSH_TOKEN`, which
  `backup.yml` passes to flyctl as `FLY_API_TOKEN`. This workflow does not
  read `BACKUP_FLY_SSH_TOKEN`.
- It refuses a commit that does not descend from `f3ead74` (#152), the
  first commit whose `scripts/deploy.sh` checks the schema and whose binary
  refuses a newer chronicle. On any commit it accepts, `scripts/deploy.sh`
  runs backup first, schema check, prune, then `fly deploy`, and refuses
  over a failed backup.
- It has no first-deploy option. If a run fails at the backup and
  `deploy.sh` suggests `--first-deploy`, do not run a first deploy to get
  past it. Check `fly machines list -a enfolded-staging` from a terminal: a
  first deploy is only for an app with no machine.
- It then polls `https://enfolded-staging.fly.dev/health` for
  `{"status": "ok"}`: 30 attempts, 10 s apart, 10 s each, about 10 minutes
  at most. `/health` answers that on any release once a server is up, so
  the poll shows that staging is reachable, not which release is serving.
  `fly deploy`'s own health checks are the release gate (unverified, below).
- Last, it writes to the run summary the commit it deployed (short form)
  and the newest release Fly reports, from `flyctl releases -a
  enfolded-staging --json`: its version, status, image and creation time.
  It reads only those four fields. The answer also names the deploying
  user's email, which is never printed. Fly's image tag does not name the
  commit, so compare the version and time with the previous run. If flyctl
  fails or its answer cannot be read, the summary says "could not read the
  release" and the run still passes; check `fly releases -a
  enfolded-staging --image` from a terminal.
- It mints no invite keys and runs no `fly ssh console` command of its own.
  A key printed in a job log is a leaked credential, so step 5 stays a
  terminal step.
- One run at a time. A run dispatched while another is in progress waits
  and does not cancel the running deploy. GitHub keeps one waiting run per
  group, so a further dispatch replaces the waiting one (unverified, below).

What the file cannot stop:

- A merged change, to this file or to `scripts/deploy.sh`, that drops these
  guards or ignores `FLY_APP`. Review is the guard there, and the token's
  app scope (step 3) is what stops such a change from reaching another app.
- A copy of this workflow edited on another branch and dispatched with
  `--ref`. GitHub runs that branch's copy, which can drop every guard above.
  It can also read every repository secret. That is true of any workflow
  file on any branch, for anyone with write access, and not something this
  file adds. The `staging` environment's main-only branch rule is what keeps
  `FLY_API_TOKEN_STAGING` out of such a run. The backup job reads
  `BACKUP_FLY_SSH_TOKEN` from the `backup` environment and passes it to
  flyctl as `FLY_API_TOKEN`. That environment's main-only branch rule
  withholds the environment secret
  ([backup-bucket.md](backup-bucket.md)). If the environment secret is
  missing, `secrets.<NAME>` falls back to a repository secret of the same
  name. `BACKUP_FLY_SSH_TOKEN` does not match a repository `FLY_API_TOKEN`.
  The six `ENFOLDED_BACKUP_S3_*` names still would, so those repository
  copies, and any repository `FLY_API_TOKEN`, are deleted.

`tests/test_deploy_staging_workflow.py` checks the guards and runs the
workflow's step scripts against a stub `fly` and small git histories.

**Not verified from the session that wrote this** (it could not reach
fly.io or github.com):

- That a deploy token from `fly tokens create deploy -a enfolded-staging` is
  refused by every other app. The first residual path above rests on it.
- That such a token permits `fly ssh console`. `scripts/deploy.sh` uses it
  for the backup, the schema probe and the prune on every deploy except
  `--first-deploy`. The off-host job does not use this deploy token. Its token
  is `fly tokens create ssh -a <app>` on flyctl 0.5.1
  ([backup-bucket.md](backup-bucket.md#fly-token)).
  That token can add a WireGuard peer on the app's organization, which
  reaches every app in the org, not only the named app.
  If the deploy token does not permit a console, the backup step fails and
  `deploy.sh` refuses to deploy,
  so nothing changes on Fly. The fallback is to redeploy from the owner's
  machine (`FLY_APP=enfolded-staging scripts/deploy.sh`). Another is to move
  staging into a Fly organization of its own and store a token for that
  organization only. A token that can reach the production organization is
  never a fallback. If it does permit a console, anyone holding the token
  can read the staging provider key from the machine's environment, which
  is why step 6 uses a key made for staging alone.
- That `fly deploy -a enfolded-staging` targets staging although the
  committed `fly.toml` says `app = "enfolded-beta"`. The procedure above has
  always assumed it.
- That a deploy token can build on Fly's remote builder from a GitHub runner
  (`scripts/deploy.sh` passes neither `--remote-only` nor `--local-only`),
  and that `fly deploy` waits for the new machine's health checks before it
  reports success.
- That the pinned `setup-flyctl` action puts `flyctl` on the path. The
  workflow sets `FLY_BIN=flyctl`, as `backup.yml` calls `flyctl`.
- The actual environment of this app's running process. Secret precedence and
  the ordinary set/restart contract are confirmed by current official Fly docs
  (2026-11-14); the `printenv` checks above remain required live observations.
- That `fly apps destroy` revokes the tokens made for that app (teardown,
  below, revokes the token explicitly in case it does not).
- GitHub's side: that an environment's deployment-branch rule withholds its
  secrets from a run on another ref, that a branch's own copy of a workflow
  can read repository secrets (the second residual path), that a dispatch
  from `main` sets `GITHUB_REF` to `refs/heads/main` and checks out
  `GITHUB_SHA`, and that a concurrency group keeps one waiting run and
  cancels it for a newer one.
  If a run is refused because the checkout is not the dispatched commit,
  dispatch it again.
- That the staging deploy token may read the app's releases
  (`flyctl releases -a enfolded-staging --json`). The subcommand, its `-a`
  and `--json` flags, the newest-first order (highest version) and the field
  names `Version`, `Status`, `ImageRef` and `CreatedAt` were read on
  2026-11-10 from flyctl v0.5.1's source (`internal/command/apps/releases.go`)
  and fly-go v0.11.7's `Release` type on GitHub. Fly's documentation site
  could not be reached, and no live answer was seen. If the token cannot
  read releases, the release line says so and the run still passes.
- That `actions/checkout` with `persist-credentials: false` leaves `origin`
  pointing at this repository, and that an anonymous `git ls-remote` of it
  works from a runner. If the repository is made private, the tip step
  refuses every run until it is given a credential.

#### Provider data rule

**Owner, 2026-11-07 (packet decision 10 / S2, with L4):** "Information can
only be shared with model providers to facilitate game play. Enfolded data
must not be used to train frontier models." This binds staging and
production alike, and every model provider that receives Enfolded data:
player text, and world data too.

The two quoted sentences are the owner's rule (ADR-004, 2026-11-07
amendment). The operating steps below are how this runbook applies it. They
follow the check procedure proposed in packet decision 10 and checklist S2
and L4, which awaits the owner's acceptance; if the owner changes that
procedure, these steps follow it. Testers' text reaches a provider only after
the owner signs off that provider's L4 data use note (proposed there as the
scoped ADR-034 §5 decision), so a newcomer watch runs in per-scale silence
until then.

- Do not opt any selected provider account or organization into any training
  or data-sharing programme, a
  development partner programme included. Do not submit feedback that
  contains Enfolded data, player content included.
- Anthropic's help centre, as a web search returned it on 2026-11-07, says
  customer content sent through the API under its commercial terms is not
  used to train its models by default. The exceptions are a customer who
  opts in, for example to a development partner programme, and feedback a
  customer submits. The page itself could not be opened from the session
  that wrote this. It is a lead for a provider-specific note, not approval
  of a controlled Anthropic path; this build refuses that path. Any approved
  live gameplay probe sends world data, so review precedes activation.
- In legacy local mode, fal.ai receives Enfolded data when `FAL_KEY` is set. Image prompts carry
  no player messages, but they carry the node's level, the kind word of a
  room's or an object's name, its aspect line, up to 32 of its properties, and
  a few born properties of the places directly inside it
  (`server/imageprompt.py`, `assemble_prompt`).
  fal.ai's training and data-use terms were not checked from the session
  that wrote this. Leave `FAL_KEY` unset on staging until they are checked
  against the rule. Controlled mode never uses `FAL_KEY`: images are refused
  unless the policy's image route is enabled, and that route sends the same
  prompt to the configured OpenAI-compatible base and records the owner's
  data-use note and approval. Every node still renders its built-in art.
- Check any other destination against this rule before it receives
  Enfolded data. That includes an `openai_compatible` base URL (ADR-035,
  Proposed) and any second provider.

The controlled policy enforces the exact approved route declarations supplied
to it; it does not write L4's note or turn a policy string into scoped approval.

#### Teardown before launch

The staging chronicle must not linger as a second world that looks real.
Rehearse against it first: the quiet probe (or, only after the live gates,
the authenticated live-voice probe in §8), `scripts/ws_soak.py`,
the newcomer watch, and a restore (§7) against its volume. Never on
production. Each probe after step 7 needs a check key of its own: mint it
with step 5's check-key line under a new one-word name each time, for
example `Stagingcheck2`, then `Stagingcheck3`. A revoked name stays taken,
so step 5's line as written mints nothing once step 7 has revoked
`Stagingcheck`. Never use a tester's key, and revoke the check key after the
probe, as step 7 does.

**When.** The twin is destroyed on the destroy date in its notice (seven days
after the last watch session,
[O6](../roadmap/owner-decisions-2026-11-20.md#o6-notice-and-community-policy-values-item-6)),
and only once every report from the watch is closed
([item 5](../roadmap/owner-decisions-2026-11-18.md#2-adopted-answers)). An
open or acknowledged report holds the twin, with the chat lines it cites,
until the owner closes it; exporting a report does not keep that evidence, and
no tool moves a case elsewhere. Both queues must be empty first:

```bash
fly ssh console -a enfolded-staging -C "python main.py report list"
fly ssh console -a enfolded-staging -C "python main.py report list --state acknowledged"
```

Take what the research record needs before this point (the
[watch kit](../evaluation/2026-11-02-newcomer-watch-kit.md#after-the-watch-twin),
"After the watch, twin"). Then, in this order:

1. **Retire the twin's backup schedule** after its final snapshot
   ([O14](../roadmap/owner-decisions-2026-11-20.md#o14-observability-and-alerts-items-11-13);
   [bucket runbook](backup-bucket.md#retiring-the-twins-backup-schedule)).
   Stopping the outside dispatcher is not enough: `backup.yml` also runs on
   its own cron at :17 and :47 each hour, and with
   `ENFOLDED_BACKUP_REQUIRED=true` every later run fails. First take the
   final snapshot, so the off-host copy covers the last sessions: dispatch
   the "Off-host backup" workflow once from `main`, wait for that run to
   finish, and confirm that `python scripts/backup_health.py --app
   enfolded-staging` reports a validated snapshot stamped after the last
   session. Then:
   1. Stop the external dispatcher.
   2. Disable the "Off-host backup" workflow (Actions → Off-host backup →
      Disable workflow, or `gh workflow disable backup.yml`). Disabling does
      not cancel a run already queued or in progress: wait until the
      workflow's run list shows none, so no snapshot can still upload.
   3. Delete the `ENFOLDED_BACKUP_REQUIRED` and `ENFOLDED_BACKUP_APP`
      repository variables. Unset, `ENFOLDED_BACKUP_APP` falls back to
      `enfolded-beta`, so nothing may be left that could aim a staging token
      at production.
   4. Revoke the backup Fly token (`fly tokens list -a enfolded-staging`, then
      `fly tokens revoke` with its id) and delete the `BACKUP_FLY_SSH_TOKEN`
      secret from the `backup` environment.
   5. Pause or delete the twin's heartbeat monitor. The external uptime check
      on `/guide` (§8) alerts once the app is gone, so pause it as well.
   6. After the final twin ping, delete the `backup` environment secret
      `ENFOLDED_BACKUP_HEARTBEAT_URL`. Staging and production share it, so a
      URL left in place would have production's first backups ping the
      twin's monitor, and a deleted monitor endpoint can fail the heartbeat
      step after a good snapshot is stored. O14's five steps predate the
      secret; this is the bucket runbook's added step.
2. **Revoke the deploy token and destroy the app.**

   ```bash
   # Revoke the deploy token, in case destroying the app does not.
   # (The exact subcommand and its arguments were not verified; check
   # fly tokens --help.)
   fly tokens list -a enfolded-staging
   fly tokens revoke <token-id>

   # Destroy the app. Its volume, with the private chat log, reports and
   # the /data/backups copies, is expected to go with it (not verified from
   # this session). Fly's own volume snapshots are covered in step 5.
   fly apps destroy enfolded-staging --yes
   ```

3. Delete the `staging` environment's `FLY_API_TOKEN_STAGING` secret, or the
   whole environment. Without it the workflow stops at its token step and
   deploys nothing.
4. Revoke the staging provider key (step 6) in the provider's console, and
   archive any workspace made for staging.
5. **Remove the twin's off-host snapshots by hand**
   ([item 12](../roadmap/owner-decisions-2026-11-18.md#2-adopted-answers)).
   The workflow prunes only the app it is backing up and always keeps that
   app's newest copy, so after step 1 nothing prunes the twin's objects. They
   hold private chat and reports. Wait until the 7-day bucket lock allows a
   delete of the newest object; `<OWNER: bucket versioning and what the 7-day
   delete lock counts from>`. O7 adopts no versioning and counts the lock from
   each object's upload; neither has been tried against the bucket. Run
   these from the root of an up-to-date checkout (`backup_health.py` imports
   `scripts.backup_store`, so a shell elsewhere cannot run them), with the
   write key, the bucket and the endpoint in the environment. `<cutoff>` is a
   UTC stamp (`YYYYMMDDTHHMMSSZ`) taken after the last run in step 1 has
   finished and not in the future; `<verify-at>` is a second stamp taken when
   you verify, after the deletions. `<kept-key>` is the `key` that the first
   `backup_health.py` run prints, the twin's newest validated object (it
   reports `"status": "stale"` once the schedule has stopped, and exits
   nonzero):

   ```bash
   python scripts/backup_health.py --app enfolded-staging
   python scripts/backup_store.py delete-before --app enfolded-staging --before <cutoff> --dry-run
   python scripts/backup_store.py delete-before --app enfolded-staging --before <cutoff>
   python scripts/backup_store.py delete --app enfolded-staging --key <kept-key>
   python scripts/backup_store.py delete --app enfolded-staging --key <kept-marker>
   python scripts/backup_store.py delete-before --app enfolded-staging --before <verify-at> --dry-run
   python scripts/backup_health.py --app enfolded-staging
   ```

   `delete-before` removes every validated and quarantine object at or
   before `<cutoff>` except the newest validated one, which it always keeps;
   `delete` then removes that one by name. `delete-before` also keeps that
   snapshot's `.ready` completion marker, so the second `delete` removes it:
   `<kept-marker>` is `<kept-key>` with `.db` replaced by `.ready`. The last
   dry run, stamped at
   `<verify-at>`, lists every validated and quarantine object of the twin
   stamped up to that moment, so it must print "No matching backup objects."
   If it lists a key, delete it and repeat. The health check counts only
   validated objects; it must also report `"status": "missing"` (it exits
   nonzero). An object stamped after `<verify-at>`, which only a wrong clock
   could produce, is outside both checks: confirm in the bucket's own object
   listing that nothing remains under
   `offhost/worlds-backup-enfolded-staging-` or
   `offhost/unvalidated-worlds-backup-enfolded-staging-`. A lock still in
   force refuses a delete; wait and run it again.

   These commands delete objects by key. That is not erasure: on a bucket
   that keeps object versions, a delete by key hides an object and leaves its
   versions retrievable. Do not call this step erasure, and promise no backup
   deletion date in any notice, until the bucket's
   [erasure check](backup-bucket.md#erasure-check) is recorded (O7). O7's
   37-day lifecycle rule on `offhost/` is an operator backstop, not a
   promise. Fly's own volume snapshots, about five days, and how long they
   outlive a destroyed app, are not controlled by these commands and were not
   checked. Any copy downloaded for testing is deleted by the operator who
   made it. Once no backup that holds the twin's chat can be restored, the
   private deletion-ledger exports for the twin
   ([community guide](../development/community-reporting.md#retention-and-backups))
   have nothing left to protect and may be deleted too.

**Re-arming backups for production** is a separate owner act, in the order O14
gives ([bucket runbook](backup-bucket.md#re-arming-production-backups)). A
manual dispatch snapshots the running app over `flyctl ssh`, so no production
object can exist before the first production deploy.

- Before the first production boot:
  1. Store the production Fly SSH token and the bucket secrets in the
     protected `backup` environment.
  2. Leave `ENFOLDED_BACKUP_APP` unset, or set it to `enfolded-beta`.
  3. Confirm `ENFOLDED_BACKUP_HEARTBEAT_URL` is unset, then re-enable the
     "Off-host backup" workflow.
  4. Retarget the external dispatcher to production, and leave it paused.

  The pre-boot recovery evidence is the staging restore (§7).
- After the first production deploy, before any invitation:
  1. Run one manual dispatch from `main` and confirm that a validated
     production snapshot is stored, not a quarantined one.
  2. Only then set `ENFOLDED_BACKUP_REQUIRED=true`.
  3. Enable the external dispatcher. GitHub's own schedule alone has shown
     five-hour gaps against the one-hour bound.
  4. Confirm that successive validated production snapshots meet the
     one-hour bound with `python scripts/backup_freshness_proof.py --app
     enfolded-beta --since <UTC snapshot-start of the dispatcher's first
     validated object>`, as the bucket runbook describes. It needs at least
     two marker-confirmed snapshots and ignores the manual dispatch.
  5. Point a new heartbeat monitor at production, and only then set
     `ENFOLDED_BACKUP_HEARTBEAT_URL` to that monitor.

Fix what the rehearsal surfaces and prepare the retained/cohort rollout for
separate owner instruction before running §3 against a production app.

---

## 4. Smoke test

```bash
# Should return {"status": "ok"}; /health is exempt from the invite gate.
curl https://enfolded-beta.fly.dev/health

# With a valid invite key, the configured world works and a parallel seed is
# refused before it can be materialized (ADR-007).
curl "https://enfolded-beta.fly.dev/world?depth=2&key=nw_..."
curl -i "https://enfolded-beta.fly.dev/world?seed=43&depth=2&key=nw_..." # 400

# Open the bundled UI in a browser.
open https://enfolded-beta.fly.dev/app

# Tail logs in another terminal.
fly logs
```

Look for:
- `Sentry initialized` on startup (confirms the DSN was picked up).
- One JSON access-log line per request, with `ip_h` (hashed IP) and no
  query string.
- `world heartbeat started` and `causal pump started` (the background
  threads that keep the world alive between requests).
- No `pip install` or migration errors.
- A `403` when you request `/world` **without** a key — proof the invite
  gate is closed. (`/`, `/app`, `/guide`, and `/health` are deliberately
  ungated; data endpoints are not.)

In the first hours with real testers, also watch for
`nested_worlds.client` lines — both browser clients forward their
`window.onerror` crashes to the server log, so a broken deploy surfaces
in `fly logs` instead of only in a tester's DM. (CI's "Browser E2E
smoke" job loads both clients under the production CSP before anything
merges, so this is a second net, not the first.)

**Capacity is measured, not just reasoned:** `scripts/ws_soak.py`
(110 clients against the 96 cap) measured exactly 96 accepted, clean
503 shedding for the excess, ~4,100 broadcast deliveries/s at p99
latency 30 ms, and an 84 MB RSS peak — roughly 12x headroom under the
1 GB allocation. Re-run it against a staging deploy after any change
to the WS layer.

---

## 5. Custom domain (optional)

The app answers at `<app-name>.fly.dev` out of the box. To serve it at
your own domain (e.g. `enfolded.world`):

```bash
# Issue the certificate (Fly provisions and renews Let's Encrypt).
fly certs add enfolded.world

# Then create the DNS records it prints — typically:
#   A    @  ->  <the app's IPv4 from `fly ips list`>
#   AAAA @  ->  <the app's IPv6>
# (or a CNAME to <app-name>.fly.dev for a subdomain).

# Verify issuance:
fly certs show enfolded.world
```

`force_https = true` in `fly.toml` already covers the redirect. Invite
URLs you mint afterwards (§6) can be shared with either hostname.

---

## 6. Mint invite keys

Per-user keys give you revocable, attributable access for each tester, and
they are the whole invite gate — there is no shared key. Every key carries a
unique registered name, so a gated session is always a known, non-anonymous
player (ADR-004 §7). Gate semantics: the gate is OPEN until the first per-user
key or registration invite below is issued, so everything before this step is
publicly reachable — **mint the first key before you share the URL anywhere.**
The gate then latches: revoking every key does not reopen it. Revoking a key
also ends that player's open WebSocket. A move or chat its rate limit admits
closes it at once (status 1008), and any other frame, keepalives included,
closes it once 2 s have passed since its last check. The server does not
wait for frames: it re-checks every open socket whose last check is 5 s old,
whether or not the client sends anything. A socket that only listens, or
holds a frame open, therefore stops receiving room broadcasts within about
5 s of revocation: one 5 s sweep interval plus one database read. Its close
(status 1008) and its departure from the room follow within about 1 s more,
even if the client has stopped reading: the server waits at most 1 s to
write a close frame, then shuts the socket down without one. One exception
remains: a chat being screened by the model provider. Nothing reaches that
client meanwhile and the chat is refused afterwards, but its close and
departure wait for the screening: at most 3 s for a slot under the
provider's concurrency limit (the classify's own timeout), then one classify
attempt with no retries under that same 3 s (the slot wait does not count
against it).
An error reply, a 429 with retry-after included, ends the screening at once
and holds the chat; a provider that never answers ends it after about 3 s
(3.07 s measured against a local stub). The 3 s applies to each network
phase (connect, send, each read), not to the whole reply, so a provider that
trickles its reply can take longer: a stub that sent its body a chunk a
second took 6.0 s. A frame must still finish arriving within 10 s of its first byte or
the socket is closed (status 1002). Any keyless
socket opened before the first key or invite closes the same way.
`fly ssh console` opens a shell inside the running machine.

#### Operator sessions and the database

A `fly ssh console` session does not share the server's `HOME`. On the
staging twin on 2026-12-13 the server ran with `HOME=/data` and a session
had `HOME=/root`. The database path used to follow `HOME`, so every
`python main.py …` command run in a session opened a second, empty database
at `/root/.nested-worlds/worlds.db` and reported success against it: a
minted key the server never saw, and the same would have held for `invite
revoke`, `report list`, `chat-log delete-tester`, `redact` and the `backup`
that `scripts/deploy.sh` and the backup workflow run.

The path now follows `NESTED_WORLDS_DATA_DIR`, set to `/data` in the image
and in `fly.toml`, so the commands in this runbook reach the live database as
written. Confirm it once after the first deploy of an image that has the fix:

```bash
fly ssh console -a <app> -C "python -c 'import persistence; print(persistence._DB_PATH)'"
```

It must print `/data/.nested-worlds/worlds.db`. On an image built before the
fix the variable is not read. There, prefix the command instead:
`fly ssh console -a <app> -C "env HOME=/data python main.py …"`. A backup
taken on such an image without the prefix is a copy of the session's empty
database, not of the chronicle. For that reason the two automated backups,
in `scripts/deploy.sh` and `.github/workflows/backup.yml`, name both
`HOME=/data` and `NESTED_WORLDS_DATA_DIR=/data` on their own command line:
the pre-deploy backup runs on the image being replaced, and a rollback can
put an older image back. The value must be an absolute path; a relative one
is refused at start.

Three ways to invite. Every one gives each person their own key and name:

```bash
# (a) Operator-named: you pick the name, hand out a ready-to-play URL.
fly ssh console -C "python main.py invite mint --name Alice --note 'design partner'"

# (b) Self-service: you hand out a registration link; the INVITEE picks
#     their own unique name at /register (told "taken — choose another"
#     if it collides), and redemption mints their play key.
fly ssh console -C "python main.py invite create --note 'for the art channel'"

# (c) Group link: one registration link for a named group. It admits up to
#     --max people and stops after 30 days (--days changes that). Each
#     person still picks their own name and gets their own key.
fly ssh console -C "python main.py invite create --group 'Marketing team' --max 10"
```

Mint output includes a ready-to-share URL of the form
`https://enfolded-beta.fly.dev/app?key=nw_<hex>&name=Alice`; create output
includes `https://<host>/register?invite=nwr_<hex>`. On Fly the command
prints the app's `fly.dev` address; where it cannot read the app name it
prints `<BASE>` for you to replace. Without `--group`, send one per person:
that token is single-use, so a leaked link mints at most one account (and an
unredeemed leak is revocable, below).

A group link is meant to be sent to several people, so a forwarded copy
admits whoever opens it, up to its limit, and each of them spends from the
same model budget. Set `--max` to the number of people you mean to invite.
`invite tokens` shows each link's use ("3 of 10 used, until 2027-01-21"),
`invite list` shows the group each player joined through, and
`invite cancel` closes a link to new registrations without touching the
accounts it already made; revoke those one at a time if you need to. A
full or expired link answers "this invite is not valid", as an unknown one
does. With product analytics on, the group name is sent to PostHog (below),
so name a group for what it is, not for a person.
Registration also enters `/app`, the owner-approved pilot default recorded
in ADR-005's 2026-11-04 revision. Journal and return links use that client;
the World map remains available at `/`. This choice does not complete the
cohort device checks or authorize deployment.

To audit:

```bash
fly ssh console -C "python main.py invite list"
fly ssh console -C "python main.py invite revoke nw_<key>"
fly ssh console -C "python main.py invite tokens --all"
fly ssh console -C "python main.py invite cancel nwr_<token>"
```

### Suspending or banning a player

Suspend or ban when a player should lose access but could come back.
Revoke when access ends for good.

| Action | Command | Ends | Name and key |
|---|---|---|---|
| Suspend | `sanction suspend <name> --hours N` or `--days N` (1 hour to 365 days, whole hours or days) | At its expiry, or `sanction lift` | Kept. The same key works again afterwards. |
| Ban | `sanction ban <name>` | Only by `sanction lift` | Kept. The same key works again once lifted. |
| Revoke | `invite revoke <key>` | Never. There is no un-revoke. | Burned. Minting refuses the name, and a fresh invite creates a new participant with an empty journal and profile. |

```bash
# A reason is required for every suspend, ban and lift.
fly ssh console -C "python main.py sanction suspend Alice --hours 24 --reason 'spam in chat, second warning'"
fly ssh console -C "python main.py sanction ban Alice --reason 'threats to another player'"

# Or keep the reason off every command line: open a shell on the machine,
# pass --reason -, type the reason, then press Enter and Ctrl-D.
fly ssh console
cd /app && python main.py sanction ban Alice --reason -

# Active sanctions, with their ids and reasons. --all adds lifted and expired ones.
fly ssh console -C "python main.py sanction list"
fly ssh console -C "python main.py sanction list --all"

# End one early, by id from the list.
fly ssh console -C "python main.py sanction lift 3 --reason 'appeal accepted'"
```

`<name>` is the registered name in any case or Unicode form, compared as
registration compares names (`persistence.name_key`: trimmed, then
Unicode's compatibility caseless match, which is NFD, case fold, NFKD, case
fold again, then every invisible default-ignorable character removed (a
zero-width space, a soft hyphen, a variation selector), recomposed as NFKC,
and trimmed again), or the participant id. A database written before that
comparison can hold two names with one key (`Élodie` and `élodie`, or `Ada`
and `Ada` followed by a zero-width space); `python main.py invite duplicates`
lists them (§7). Such a name is refused as ambiguous, listing each spelling
and its participant id where one exists, and nothing is recorded: name the
participant id instead. The sanction attaches to the participant, not to the key,
so rotating the key does not escape it. No restart is needed. The player's
next HTTP request is refused. An open WebSocket closes the same way as a
revoked key's (see the invite-gate paragraph above): at once on a move or chat
its rate limit admits. Otherwise it stops receiving the world within about
5 s, including a client that sends nothing or trickles a frame, and is closed
and leaves the room within about 1 s more, except while a chat is being
screened by the model provider (the exception above).
When the suspension expires or the sanction is lifted,
the same key resolves to the same participant again. Journal, profile, home
and saved position are untouched throughout.

What the player sees: the same `403 {"error": "forbidden"}` as a revoked key.
Ideas authenticates through its own failure limiter first and answers its
usual 403 "Open your current personal game invite to participate in Ideas."
An admitted key must still acknowledge the current study notice before Ideas
can read or change content. No reason, kind or
end time is shown. Telling the player what was decided and why, and any
appeal, is checklist G8, a held owner decision. Neither client yet tells the
player their invite stopped working.

What other players see: the player leaves the room as from any other
departure. While the sanction lasts, their published profile reads as
unavailable at `/profile` (`400 {"error": "That profile is unavailable."}`),
exactly as a revoked player's does. It is visible again once the sanction is
lifted or expires. The owner's 2026-11-03 direction settled this (ADR-004,
sanction-records amendment).

What is recorded: one `sanctions` row per suspension or ban and one
`sanction_lifts` row per lift (migration 0029). No application command
edits or deletes them, so `sanction list --all` is the complete history.
Nothing is written to the chronicle. The disconnect writes the same
`PLAYER_LEAVE` row as any other departure, and nothing marks it as a
sanction. Overlapping sanctions each have to end: lifting a ban leaves an
active suspension in force. The application's logs carry the sanction id
and kind only, never the reason, the name or a credential.

A reason is one line with at least one visible character: tabs, newlines,
other control characters, and a reason made only of spaces or zero-width
characters are refused. `sanction list` and the other `sanction` output
print any non-printable character in a name or reason as an escape such as
`\x1b`, so a stored control sequence never reaches your terminal.

**A reason on the command line is recorded outside the database.**
`fly ssh console -C "... --reason '...'"` is a command line on your machine,
so the reason goes into your local shell history, and while the command runs
it is in the process arguments of `flyctl` on your machine and of `python`
on the app machine. `--reason -` on `suspend`, `ban` and `lift` reads the
reason from standard input instead; one trailing newline is dropped. Run it
from an interactive `fly ssh console` shell, as above, so the reason is
typed into the program and not into any shell. If you do type a reason on
the command line, keep it out of your history: in bash, set
`HISTCONTROL=ignorespace` (or `ignoreboth`) and start the command with a
space (zsh: `setopt HIST_IGNORE_SPACE`). Otherwise delete the entry
afterwards (bash: `history -d <number>`) and check that your history file,
such as `~/.bash_history`, no longer holds it.

**Sanction reasons are private operator data, and they enter every
backup.** They are never shown to players, but they sit in the live database
and therefore in every machine-local `/data/backups/*.db` copy, every
off-host object, and any downloaded `./worlds-backup.db` (§7). Unlike
chronicle text, `redact` does not reach them. Write reasons you would be
content to see restored from a backup. Keep them short and factual, with no
contact details and no other player's private data. The player-facing
privacy notice (checklist L3) must name this record: that sanction decisions
and their reasons are kept, privately, for as long as backups are. Backup
retention is 30 days, recorded on 2026-11-20 (O7). The player notice does
not state that date until the erasure check in
[backup-bucket.md](backup-bucket.md#erasure-check) is recorded.

**Erasing a sanction reason (break-glass).** No application command edits
or deletes a sanction. If a reason must be erased, for example on an erasure
request, this manual procedure is the one ADR-004 accepts for beta (the
2026-11-03 sanction-records amendment, under §1's narrow break-glass). It
replaces the reason with `[erased]`, as `redact` does for chronicle words,
and keeps the row, so the decision stays recorded and an active sanction
stays in force. Deleting the row instead would end the sanction.

1. Stop all application and heartbeat writers while keeping maintenance
   access, as in step 1 of "Restoring from a backup" (§7).
2. Find the sanction's id with `sanction list --all`, then run this from an
   interactive `fly ssh console` shell, with that id in place of `3`. It
   tombstones the sanction's reason and its lift's reason, if any. `VACUUM`
   rewrites the file so no free page keeps the old text, and the checkpoint
   empties the write-ahead log. The checkpoint cannot finish while another
   connection is still open, and the old text then stays in the database
   file. The snippet prints `busy` in that case: stop whatever still has the
   database open and run the snippet again.

   ```bash
   cd /app && python - <<'EOF'
   import sqlite3
   db = sqlite3.connect("/data/.nested-worlds/worlds.db")
   with db:
       db.execute("UPDATE sanctions SET reason = '[erased]' WHERE id = ?", (3,))
       db.execute("UPDATE sanction_lifts SET reason = '[erased]' WHERE sanction_id = ?", (3,))
   db.execute("VACUUM")
   busy = db.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()[0]
   db.close()
   print("busy: another connection is open; the old text is still on disk" if busy else "erased")
   EOF
   ```

3. Start the writers again, and check `sanction list --all` shows `[erased]`.
4. Remove the older copies that still hold the reason, in the order given for
   redacted text ([backup-bucket.md](backup-bucket.md), "Retention and
   deletion"): dispatch `backup.yml`, confirm `backup_health.py` reports a
   snapshot taken after the erasure, then `scripts/backup_store.py
   delete-before` with `--after` set to when the reason was written (the
   sanction's `created_at` when its reason must go; the lift's `lifted_at`
   only when the lift's reason alone must go), as a UTC stamp such
   as `20261001T000000Z`, and `--before` set to the last snapshot that can
   still hold it, dry run first. Delete the
   machine-local `/data/backups/*.db` copies and any downloaded
   `./worlds-backup.db` made since then. Fly's volume snapshots also hold it
   until they expire (5 days, §7). A reason typed on a command line is also
   in that shell's history (above).

---

## 7. Backups

The SQLite store sits on the volume at `/data/.nested-worlds/worlds.db`.
The continuity policy (`docs/roadmap/phase-2-scale.md`) makes this file
the world's permanent chronicle — it is never wiped between cohorts —
so the volume is the only live copy of everything every player and
agent has ever done. Three layers:

**Volume snapshots (automatic).** Fly takes daily snapshots of every
volume by default and retains them for **5 days only**. List with
`fly volumes snapshots list <volume-id>`. Treat these as a convenience,
not the archive.

**Before every deploy (required).** Per the continuity policy, an
online backup is the first step of every deploy, so a bad migration is
a restore, not a lost epoch. `scripts/deploy.sh` encodes this — it
refuses to deploy if the backup fails, and prunes old machine-local
backups. The manual equivalent:

```bash
fly ssh console -C "python main.py backup --to /data/backups/worlds-$(date -u +%Y%m%d).db"
```

Also before every deploy, check that no two registered names are one name
under the comparison registration uses (ADR-004 §7, `persistence.name_key`):

```bash
fly ssh console -C "python main.py invite duplicates"
```

It only reads. With every name its own, it prints `No two registered names
share a name key, and none shares one with a reserved world name.` and exits
0. Otherwise it exits 1 and lists each group, revoked names included: each
spelling through the CLI's escaping and again exactly as Python's `ascii()`
(so a composed and a decomposed `Élodie`, or a name with a zero-width space,
read differently), its key's digest prefix, when it was created, and whether
it is revoked. A registered name that is one of the world's own agent names
under the key (`Scout` followed by a zero-width space, which registration
accepted until 2026-11-04) is listed as a group headed by that agent's name.
Registration cannot create a group, so one means rows written before the
comparison, or a restored backup holding them. Both players keep working
under their own spellings, and nothing renames a stored name, but the
sanction CLI refuses the shared name (name the participant id) and other
players may not tell the two apart. Stop and take the list to the owner
before deploying. Nothing removes or renames a registered row, and revoked
names stay listed, so a group the owner has already decided on stays in the
output and the exit status stays 1: compare the list with the one the owner
saw, and stop only for a group that is new. `scripts/deploy.sh` does not run
this check; run it by hand before the script. A machine still running a
build without the command answers `invalid choice: 'duplicates'`; run the
check right after deploying the first build that has it.

A group headed by a cast member's name is handled by the server as well. A
name can be registered before the cast takes it: `Cartographer` was free
until the cast member `Cartographer-9` was renamed (ADR-041 D5). The player
keeps the name, the credential and the history. While any registered row,
revoked or not, holds a cast member's name, that cast member is kept out of
the world: the heartbeat does not walk it, and `POST /agent/voice` answers
for it with the quiet line of an agent that is not there. The server says so
once at startup, as a warning from `nested_worlds.heartbeat` that names the
cast member and the registered spelling. There are two ways to end it, both
the owner's: leave the cast member out, or give it another name in a release.
Nothing changes the player's row.

**Off-host copies (every 30 minutes; freshness must be checked).** ADR-005 targets
at most one hour of lost history. A schedule alone does not establish that bound:
[GitHub documents delayed and dropped scheduled jobs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule).
The workflow takes an online backup, downloads a self-contained SQLite file,
checks integrity and required tables, and stores it in a private S3-compatible
bucket. Cloudflare R2 is that store, and retention is 30 days, both recorded
on 2026-11-20 (O7). The workflow writes 30. There is no retention variable.
Setup, the token, the bucket lock, the lifecycle, and the rehearsal list are
in [backup-bucket.md](backup-bucket.md).

GitHub's artifact list is available to anyone with read access to the
repository ([artifact API](https://docs.github.com/en/rest/actions/artifacts#list-artifacts-for-a-repository)).
This repository is public, so the database is not uploaded as an Actions
artifact, including when validation fails or the bucket is not configured.
A failed check keeps the run failed and stores the file as
`offhost/unvalidated-worlds-backup-<app>-<UTC snapshot-start>.db` for operator
salvage. A healthy object is
`offhost/worlds-backup-<app>-<UTC snapshot-start>.db`. Quarantine names never
count as healthy backups. A successful upload is not yet a restore rehearsal.

The bucket is private: no public `r2.dev` URL and no custom domain. The job
runs in the `backup` environment. It reads `BACKUP_FLY_SSH_TOKEN` from that
environment and passes it to flyctl as `FLY_API_TOKEN`. For the twin that
token is `fly tokens create ssh -a enfolded-staging --expiry 720h` on flyctl
0.5.1. It is not a deploy token and not an organization token. It can SSH
to that app. It can also add a WireGuard peer on the app's Fly
organization, and that peer reaches the private addresses of every app in
the org, not only the app named with `-a`. A missing environment secret
falls back to a repository secret of the same name. This token's name does
not match a repository `FLY_API_TOKEN`. Confirm it as
[backup-bucket.md](backup-bucket.md#fly-token) says: paste the printed line
into `BACKUP_FLY_SSH_TOKEN` with no added quotes, set `FLY_CONFIG_DIR` to an
empty directory, read the token with `read -rs` so it is not on a command
line, decode it with `fly tokens debug`, and run the SSH commands with
`-a`. Remove any WireGuard peer that check added. Do not test it with
`fly deploy` from this checkout. The committed `fly.toml` selects
`enfolded-beta`. The first manual dispatch from `main` is the proof that
the stored secret works on a runner with no saved flyctl state. How far a
peer can reach was not tried. If the twin and production share an
organization, the owner puts the twin in its own organization or records
that this reach is accepted before storing the token.

The S3 access key, secret, bucket, endpoint, and the
read-only list pair are environment secrets the same way. The endpoint
contains the account id, and a bucket stored as a variable would appear in
the public job log. The repository variables are only `ENFOLDED_BACKUP_APP`,
`ENFOLDED_BACKUP_S3_REGION`, and `ENFOLDED_BACKUP_REQUIRED`. Until the token
and the bucket settings are set, the scheduled run is an inactive no-op and
uploads nothing. The job log does not print the object key.

Before a separately authorized launch, configure the `backup` environment as
in the bucket runbook, then:

- Variable `ENFOLDED_BACKUP_APP`: the exact app name. Unset, the workflow uses
  `enfolded-beta`. Set `enfolded-staging` while the watch twin is the app
  being backed up. Leave it unset, or set `enfolded-beta`, only in the
  production re-arm order in the bucket runbook. Deleting this variable while
  a staging token is still stored aims the job at `enfolded-beta`.
- Variable `ENFOLDED_BACKUP_S3_REGION`: `auto`.
- Variable `ENFOLDED_BACKUP_REQUIRED`: exactly `true` only after a manual
  dispatch has stored a validated object. For production, that dispatch is
  after the first production deploy (O14). Missing credentials or bucket
  settings then fail the workflow. Before activation, a missing value with
  the variable unset or exactly `false` produces an explicit inactive warning
  and no recovery claim. Any other value fails configuration; a typo cannot
  silently turn enforcement off.
- Retention is 30 days. The workflow deletes this app's backup objects whose
  snapshot-start is at least that many days old, and it never deletes the
  newest validated object. Prune runs only after the store step succeeded. A
  bucket lock of 7 days on prefix `offhost/` blocks an earlier delete. A
  lifecycle rule on that prefix expires objects at 37 days. It does not keep
  the newest copy, and once the schedule has stopped it removes the last copy
  after 37 days. It is an operator backstop, not a date promised to players
  until the erasure check in the bucket runbook is recorded.

Manually dispatch `backup.yml` and confirm the object, not just the job badge.
Staging keys cannot satisfy the production check. Run this read-only check
with AWS CLI v2, the bucket, the endpoint, and either the write key or the
optional read key from the runbook. An R2 Object Read token can download every
backup; it is not a list-only key, and prune and `delete-before` list with it
when both read variables are set. The check itself only lists. It does not use
the GitHub API:

```bash
python scripts/backup_health.py --app enfolded-beta
```

It lists `offhost/` in the bucket and keeps the newest validated, nonempty
object for that app. Exit 0 when that object's snapshot-start is no more than
60 minutes old; 1 for missing or stale; 2 when the listing cannot be read.
It does not download data, validate contents, or restore anything. Quarantine
keys, other apps, empty objects, and future stamps are not counted. Age is the
stamp in the name, so a slow upload cannot freshen an old snapshot.

Run this check independently after workflow completion. A workflow cannot certify
its own successful conclusion while still running, and cannot detect its own
scheduler stopping. The backup job itself fails on invalid configuration,
validation, or upload failure. Arrange the independent check and operator notification
before launch; this batch provides the command, not an external monitor.
The `:17` and `:47` schedule leaves 30 minutes of nominal slack within the unchanged
one-hour freshness limit; it does not guarantee timely scheduling. If measured
cadence cannot meet that loss window, fix the transport/cadence or explicitly
revisit ADR-005. Record several subsequent objects before calling automation proven.

Download the selected object with `python scripts/backup_store.py get` (see the
runbook), retain its snapshot time, app, release SHA and file checksum, and
rehearse the restore below on an isolated instance. Treat downloaded data as
private operator data, never a public fixture.

### Same-schema release rollback

Use this when the running release and the previous release ship the same
schema and the new release is the problem. It is not a restore. History
stays. Target under 10 minutes once the app exists; that live staging drill
has not been run (checklist F4, which waits on F1).

```bash
# 1. Previous successful release, not the one running now.
fly releases -a enfolded-beta --image

# 2. Backup, schema check, then redeploy that image. Quote the ref.
scripts/deploy.sh --rollback 'registry.fly.io/enfolded-beta:deployment-…'

# 3. The process must be listening, and the logs must not show a schema refusal.
curl https://enfolded-beta.fly.dev/health
fly logs -a enfolded-beta
```

What the script does, in order:

1. `python main.py backup --to /data/backups/worlds-<UTC stamp>.db` on the
   machine. If that fails, it stops. Nothing is deployed.
2. Reads `MAX(schema_version)` from the live chronicle over
   `fly ssh console -C`. Hallpass shell-splits that command and execs the
   words; it does not run a shell. The probe starts with `env` and quotes
   the whole `python3 -c` argument, so the Python source stays one
   argument.
   It reads the highest migration file inside the image with
   `fly console -a <app> --image <ref> --skip-dns-registration -C ...`.
   `fly console` starts an ephemeral machine whose init is `/bin/sleep inf`
   (flyctl `ToConsoleMachineConfig`: restart `no`, auto-destroy, DNS
   registration skipped), SSHes in, and copies that command's stdout.
   `fly machine run` is not used: it prints launch metadata and does not
   stream guest stdout. No `--volume` and no `--port`, so the probe does
   not mount the chronicle and does not join the proxy. After the command,
   flyctl stops the machine and waits up to 15 seconds for it to be destroyed.
3. Deploys only when those two numbers are equal:
   `fly deploy -a enfolded-beta --image <ref>` (`--image` / `-i` is flyctl's
   "Docker image to deploy"). A newer or older image is refused. The backup
   from step 1 is kept. Machine-local backups are pruned to the newest five
   only after the check passes, and a failed prune does not block the deploy.
4. Prints the `/health` and `fly logs` checks.

`--first-deploy` cannot be combined with `--rollback`. The image ref must
be `registry.fly.io/<this app>:<tag>` or
`registry.fly.io/<this app>@sha256:<64 hex>`. Any other registry, app, or
a ref that looks like a flag or contains whitespace or shell
metacharacters is rejected before `fly` is called.

`FLY_APP` selects the app (default `enfolded-beta`). `FLY_BIN` selects the
flyctl binary (default `fly`).

A normal `scripts/deploy.sh` also refuses when this checkout's migrations
are older than the live chronicle, so deploying an old tree does not boot
an incompatible image. A newer checkout may migrate forward. That is a
deploy, not a rollback. `--rollback` of a newer image is refused because
the image would migrate on boot.

The process itself repeats the guard before it migrates. Startup reads
`schema_version` read-only and exits 1 when the chronicle is newer than
`known_schema_version()` (the highest migration shipped in that binary).
It then checks `NESTED_WORLDS_CANONICAL_SEED` and the model configuration.
`persistence.init_db` runs only after those checks, still before the port
opens. It repeats the refusal from a read-only open before it opens the
file writable, so a newer chronicle keeps its bytes and journal mode.
The migration guard inside `init_db` still refuses if the file changes
after that read. A release that ships the next migration and a bad seed or model id
exits with the chronicle unmigrated, so `--rollback` to the previous
release can still boot. The log line starts `chronicle schema_version`.

**When to stop.** If the script says the image schema is older than the
chronicle, do not look for a flag that skips the check. Go to
[Restoring from a backup](#restoring-from-a-backup). Restoring abandons
history written after that backup. There is no in-place downgrade.

For example, personal blocking's `0030_participant_blocks` advances the live
database to schema 30. After it runs, retain a fallback image that also ships
0030, or fix forward on schema 30; a schema-29 image is refused. A matched
pre-0030 restore discards every later world and player record, not just block
preferences, and is a disaster restore rather than a routine release rollback.

**Upgrading to schema 36 (`0035_participant_history`,
`0036_participant_former_names`).** `main` ships 36 migrations since #235. A
database at schema 34 takes both steps on the first boot of a schema-36
image, inside `persistence.init_db` and before the port opens.

- *What they do.* 0035 builds three partial indexes over the existing
  `world_mutations` rows (recorded speech to places, recorded speech to
  travelers, and puzzle credit, each by owner). 0036 creates one empty table
  that reserves a participant's former names. Neither rewrites or deletes a
  row, and neither adds a chronicle write path.
- *Time and disk.* Each of the three `CREATE INDEX` statements scans the
  whole `world_mutations` table from the start, so the build reads it once
  per index (three scans in total; how much of that is physical disk reading
  depends on caching). The partial predicates only reduce the entries
  written. Each build writes new pages for its matching rows, so the first boot is
  slower and the database file and its WAL grow. Neither has been measured on
  a hosted volume. Before a kept world upgrades, check free space on the
  volume (`fly ssh console -a <app> -C "df -h /data"`) and expect `/health`
  to answer later than on an ordinary deploy. 0036 costs nothing to apply.
- *Checked restore point first.* `scripts/deploy.sh` takes a backup, checks
  the schema, prunes old backups and deploys in one run. It does not pause
  after the backup and does not validate it, so for a kept world take and
  check a separate snapshot before starting it, and stop if the check fails:

  ```bash
  # 1. A pre-upgrade snapshot under its own name, on the volume.
  fly ssh console -a <app> -C "python main.py backup --to /data/backups/pre-schema36.db"

  # 2. A private copy off the machine. In the sftp shell:
  #    get /data/backups/pre-schema36.db ./pre-schema36.db
  fly ssh sftp shell -a <app>

  # 3. Validate the copy. A non-zero exit means stop: do not deploy.
  python scripts/validate_backup.py ./pre-schema36.db
  ```

  Keep that copy off the machine until the upgrade is accepted. The deploy's
  prune keeps only the newest machine-local backups, so the file on the
  volume is not a durable restore point. The copy is the way back to schema
  34 even if the migration fails part-way. Validation checks integrity and
  shape; it is not a restore rehearsal.
- *One writer.* Let the deploy stop the old machine before the new one
  opens the database, and run no operator command (`fly ssh console … python
  main.py …`) against the database while the first boot migrates.
- *Afterwards.* Every binary that opens the database must ship 0036: the
  server image, any fallback image you keep, and any checkout used for
  operator commands. A schema-34 or schema-35 image is refused at startup
  and changes nothing.
- *Rollback.* [Same-schema rollback](#same-schema-release-rollback) works
  only between images that both ship 0036. There is no in-place downgrade.
  Going back to a pre-0035 image means restoring the pre-upgrade backup,
  which abandons everything written after it.

The owner approved 0036 when merging #235. That approval is not a record
that any hosted database was upgraded. The Deploy staging workflow finished
green from `f744fbd` on 2026-12-21
([run](https://github.com/mark-weeks/hello-nested-worlds-adventure/actions/runs/50727732034)),
which shows a schema-36 image booted and answered `/health` on the
disposable twin. The applied `schema_version`, the build time and the disk
growth there were not read. Production does not exist yet, so nothing has
been upgraded there.

**Budget caps are not copied by the script.** Both images read and write
`anthropic` and `fal_ai`, including the `:u:<hash>` per-user keys, so a
spent counter stays spent. An older binary does not read
`NESTED_WORLDS_VOICE_*` or `NESTED_WORLDS_IMAGE_*`. If those are the only
caps set, rollback uses the older defaults (voice 500 and 150, image 200
and 60) and can admit calls this binary already refused. Same-schema
equality does not preserve the limits. Before the older image boots, write
every effective cap onto the legacy variable that image reads:

| Effective cap | Legacy variable the older binary reads | Older default |
|---|---|---|
| Voice, global | `NESTED_WORLDS_ANTHROPIC_DAILY_CALLS` | 500 |
| Voice, per user | `NESTED_WORLDS_ANTHROPIC_DAILY_CALLS_PER_USER` | 150 |
| Image, global | `NESTED_WORLDS_FAL_DAILY_CALLS` | 200 |
| Image, per user | `NESTED_WORLDS_FAL_DAILY_CALLS_PER_USER` | 60 |

The effective value is the integer this binary enforces. One name set, or
both equal, uses that integer. Both set to different non-negative integers
uses the lower one. `0` is a valid refusal and must be copied as `0`. A
non-integer or a negative value makes this binary refuse startup and treat
the cap as 0. The older binary does not see a bad neutral value. A
non-integer legacy value falls through to the older default, and a negative
legacy value is clamped to 0. Set an explicit non-negative integer on each
of the four legacy variables before rolling back. A legacy-only deployment
already agrees. A neutral-only cap, or a higher leftover legacy value, does
not.

`fly secrets set` takes one or more `NAME=VALUE` pairs
(`fly secrets set [flags] NAME=VALUE ...`). `--stage` saves them and skips
the machine update. `fly secrets unset` takes names, not `NAME=VALUE`
(`fly secrets unset [flags] NAME ...`), and its `--stage` flag also skips
the update. `fly secrets deploy` then redeploys the current release with
the staged secrets and does not rebuild the image. There is no command
that sets and unsets in one invocation. Stage the four legacy values, then
deploy, and only then roll the image back:

```bash
fly secrets set -a enfolded-beta \
  NESTED_WORLDS_ANTHROPIC_DAILY_CALLS=<voice global> \
  NESTED_WORLDS_ANTHROPIC_DAILY_CALLS_PER_USER=<voice per user> \
  NESTED_WORLDS_FAL_DAILY_CALLS=<image global> \
  NESTED_WORLDS_FAL_DAILY_CALLS_PER_USER=<image per user> \
  --stage
fly secrets deploy -a enfolded-beta
scripts/deploy.sh --rollback 'registry.fly.io/enfolded-beta:deployment-…'
```

The neutral names are optional to remove. The older binary ignores them.
To drop them in the same restart, stage the unset before `fly secrets
deploy`. An unset without `--stage` updates the machines immediately:

```bash
fly secrets unset -a enfolded-beta \
  NESTED_WORLDS_VOICE_DAILY_CALLS \
  NESTED_WORLDS_VOICE_DAILY_CALLS_PER_USER \
  NESTED_WORLDS_IMAGE_DAILY_CALLS \
  NESTED_WORLDS_IMAGE_DAILY_CALLS_PER_USER \
  --stage
```

**If the machine will not stay up.** A schema mismatch that was deployed
by hand exits before listen, `fly ssh` fails, and `scripts/deploy.sh` cannot
take its backup. Redeploy the last image that matched the live schema:

```bash
fly deploy -a enfolded-beta --image 'registry.fly.io/enfolded-beta:deployment-…'
```

Use the ref from `fly releases --image` for the release that was healthy.
When `/health` is ok again, decide whether a restore is still required.
Do not restore until a binary that understands the current file is running,
unless you are replacing the database file by the restore procedure below
from a shell on that recovered machine.

### Restoring from a backup

For M1 queue upgrades, pending-work inspection, and the prohibition on mixed
old/new workers, also follow [delayed-work recovery](delivery-recovery.md).

The policy's promise is "a bad migration is a restore, not a lost
epoch" — this is the restore. It overwrites the live database with the
backup; everything recorded since that backup is lost, so read the
event counts it prints.

Private chat deletion must survive an older backup. After every completed
deletion, run `chat-log export-deletions PATH` against the ready current store
and keep that atomic `0600` JSON export in private durable storage outside the
database snapshot and app volume. It contains only actually deleted evidence
references and UTC timestamps, not messages or identities. Copy the latest
external record into the maintenance environment before recovery; never trust
an older ledger in the backup as the latest record.

Every backup containing the `private_chat_messages` table requires an explicit
`--deletions PATH` record on restore, even if the current database exists or the
private-chat table is empty. The restore also carries the current deletion
ledger forward; it cannot substitute for the required file.

For routine recovery with the intact current database, export its latest ledger,
preserve an independent durable copy, and pass that export to restore. For a
lost or recreated database, retrieve the latest independently preserved operator
record instead. A replacement volume that has already run `init_db` is still
lost-store recovery: do not overwrite the preserved record with its fresh empty
export. An explicit empty record is usable only after the operator verifies
that no outstanding deletions need to be applied for this restore. A fresh or
locally empty ledger does not establish that fact.

A pre-33 backup with no private-chat table can restore without the file, while
current ledger records are still carried forward. Restoring that older backup or
initializing a replacement database does not waive `--deletions` for a later
private-chat backup. An omitted required file or a missing/corrupt supplied
export aborts before overwriting the live database. Keep service closed until
the record is resolved.

```bash
# The first schema-33 rehearsal is restricted to throwaway enfolded-staging.
ENFOLDED_RESTORE_APP=enfolded-staging

# 1. Stop the server and all application/heartbeat/private-log writers while
#    retaining maintenance access. Choose the applicable recovery path below.

# 2a. Routine recovery, intact current database only: export its latest ledger
#     before overwriting it. Transfer this file to private durable storage
#     outside the database snapshot and app volume as well.
fly ssh console -a "$ENFOLDED_RESTORE_APP" -C "python main.py chat-log export-deletions /tmp/chat-deletions.json"

# 2b. Lost/recreated database: SKIP 2a, even if init_db has already initialized
#     a replacement volume. Retrieve the latest independently preserved operator
#     record and copy it to /tmp/chat-deletions.json. Never replace that record
#     with an export from a fresh empty database or the older backup.

# 3. Restore uses SQLite backup in reverse; --yes skips confirmation.
#    --deletions is mandatory for every backup containing private_chat_messages,
#    regardless of the current database. A machine-local copy is worlds-YYYYMMDD.db.
fly ssh console -a "$ENFOLDED_RESTORE_APP" -C "python main.py restore --from /data/backups/worlds-YYYYMMDD.db --deletions /tmp/chat-deletions.json --yes"

#    An off-host object is downloaded as ./worlds-backup.db and uploaded to
#    the same name. Use that path, not the dated deploy-backup name:
fly ssh console -a "$ENFOLDED_RESTORE_APP" -C "python main.py restore --from /data/backups/worlds-backup.db --deletions /tmp/chat-deletions.json --yes"

# 4. The restore command already merges/replays deletion records. If instead
#    a maintenance recovery replaced the database outside main.py restore,
#    replay the external record before any writer starts:
fly ssh console -a "$ENFOLDED_RESTORE_APP" -C "python main.py chat-log replay-deletions /tmp/chat-deletions.json"

# 5. Complete deletion replay and the other restore reconciliation, then restart
#    so in-memory state (rooms, puzzle sessions, rate buckets) matches the file.
fly machine restart <machine-id> -a "$ENFOLDED_RESTORE_APP"
```

Replay validates the whole export before atomically merging and deleting its
references. Executed-deletion proof overrides an older backup's stale open-case
state so that restoring cannot resurrect a deleted line. Held rows were never
recorded as deleted and keep their complaint hold; later messages have different
references and are unaffected. Restart or admit traffic only after replay and
the remaining restore reconciliation are complete.

If the backup only exists off-host, download it with `scripts/backup_store.py get`
to `./worlds-backup.db`, run `scripts/validate_backup.py ./worlds-backup.db`,
then upload that same file: `fly ssh sftp shell`, then
`put ./worlds-backup.db /data/backups/worlds-backup.db`. Restore from
`/data/backups/worlds-backup.db`.
Earlier local rehearsals covered backup → mutate → restore. They do not prove
that this deployment's off-host object can be recovered. On isolated staging,
verify born rows/hinge and historical deltas, rotated identities and private-note
access, pinned puzzles, saved positions, pending inputs and completed fences.
Start a compatible build, confirm pending effects complete once, retry the original
request IDs, and check that no other account can read private notes. Record the
object checksum and elapsed recovery time. Never rehearse by rolling back the
continuing participant world.

### Redaction — the sanctioned exception to append-only

The chronicle is permanent, but permanence needs an escape hatch for
abuse (a slur cut into a room, doxxing in chat, a poisoned puzzle
guess). Policy: redaction is **content-level, never row-level** — the
event, its node, its type, its timestamp, and its durable
`actor_identity` all survive; only the human-authored words are
tombstoned to `[redacted]`. Mechanical fields (puzzle names, correct
flags, verbs) are preserved, so co-op counters and renewal epochs are
untouched. Deleting whole rows is NOT an option; if you think you need
that, you actually need `restore` (§7) plus a conversation.

```bash
# 1. Find the offending rows (read-only substring search).
fly ssh console -C "python main.py redact --find 'the offending text'"

# 2. Tombstone by id. --scrub-name also nulls the display name (for
#    names that are themselves the abuse) and hides its stored copies
#    (data.identity, and actor_identity where it is a name) from /history
#    and /chronicle; actor_identity is kept so accountability survives the
#    cleanup. A row scrubbed before that change still shows them: run
#    --scrub-name on it again. --reason stores a short note.
fly ssh console -C "python main.py redact --id 12345 --scrub-name --reason 'ToS' --yes"
```

No restart is needed — history is read per request. If the abusive text
also fed a cached node image, delete that node's `node_images` row (the
image regenerates on next request). Off-host backups made before the
redaction still contain the original text, and so do the machine-local
`/data/backups/*.db` copies and any downloaded `./worlds-backup.db`. Redact
the live text first, dispatch `backup.yml` and wait for it, then confirm
`backup_health.py` reports a snapshot taken after the redaction. Only then
run `scripts/backup_store.py delete` for one key, or `delete-before` with
`--after` and `--before` for the window that can still contain the text.
`--dry-run` prints that window and deletes nothing. A future cutoff is
refused. `delete` of one named key can remove the newest validated object.
`delete-before` and the retention prune cannot: both keep the newest
nonempty validated object. Retention is 30 days (O7). The lifecycle rule on
`offhost/` is 37 days and deletes the last copy once the schedule has been
stopped that long; it does not keep the newest object. Expiry is not a
substitute for deleting a copy you were asked to remove. A 7-day bucket lock
can refuse that deletion until the lock age has passed
([backup-bucket.md](backup-bucket.md)).

Redaction removes words from the chronicle. It does not keep their author
out: suspend or ban them for that (§6, "Suspending or banning a player").
Sanction reasons are not chronicle rows, and `redact` does not reach them.

---

## 8. Launch window

This checklist is the launch-day distillation of the pre-mortem hardening
batch (see the "Pre-mortem hardening" entry in `docs/CHANGELOG.md`, PR #57)
and the launch-readiness findings in
`docs/evaluation/2026-07-04-deep-evaluation.md`. Work through it top to
bottom on the day.

**Current experience rehearsal (2026-10-03):** Record the selected commit,
bundled client, database schema, target app, canonical seed, client default,
browser/device list, operator, and time in the readiness record. Local fixtures,
hosted staging, and participant evidence are separate entries.

Before any upgrade, stop all writers and verify a complete backup. On disposable
staging, exercise invite gating/rotation, private notes, pinned puzzles, saved
position, direct Act submission, independently overlapping delayed v3 attempts,
lost acknowledgements and retries, reconnect, process death with pending work,
and recovery from the downloaded backup. Use a compatible application build;
older binaries must not interpret newer accepted work. Retain legacy v1/v2
receipts and pending outcomes without opening new scripted choices.

Do not run `python main.py situation` as onboarding. The scripted controller is
retired; follow the [current pilot protocol](../evaluation/2026-09-12-pilot-protocol.md)
for exploration and return. A production restore discards intervening history
and remains an exceptional disaster operation. An ordinary release rollback
on the same schema is [same-schema release rollback](#same-schema-release-rollback),
not this restore.

**T-1 week:**

- [ ] Private bucket, token, and variables configured ([backup-bucket.md](backup-bucket.md));
      `ENFOLDED_BACKUP_REQUIRED=true`. A manual dispatch stores a validated
      app-specific object. Over the rehearsal that follows, the newest validated
      object in the bucket is never more than 60 minutes old by its
      snapshot-start: each object is in the bucket within 60 minutes of the
      snapshot-start of the one before it. Read this from the store's own
      listing, not from the Actions badge or a `backup_health.py` pass, which
      shows only the newest object at that moment. The
      [cadence record](../evaluation/2026-11-11-backup-schedule-cadence.md)
      gives the reasoning, the five-hour cadence measured on GitHub's schedule
      alone, and a proposed seven-day rehearsal; its length and what triggers
      the runs are open owner decisions. The job does not publish a GitHub
      artifact.
- [ ] Isolated restore rehearsed from a downloaded object of the intended app;
      before first production, use its staging twin, then verify production backup
      immediately after first deploy and before inviting participants.
- [ ] Independent bucket-freshness monitoring and failure notification exercised.
      A green no-op and an uptime ping cannot satisfy this gate.
- [ ] `SENTRY_DSN` set; `fly logs` shows `Sentry initialized` on boot.
- [ ] External uptime ping pointed at `/guide` (ungated, exercises the
      full serving path). Any free checker works.
- [ ] Complete the controlled live gates before any live cohort; all-off
      production may boot but does not satisfy live-quality gates. Approve the
      policy's dollar amounts and full-context admission behavior separately
      from the call-count sizing below.
- [ ] Size the day-one budgets deliberately: launch day is the highest-
      traffic day the app will ever see. Estimate
      `cohort size x expected exchanges x cost per exchange` and set
      `NESTED_WORLDS_VOICE_DAILY_CALLS` (and `NESTED_WORLDS_IMAGE_DAILY_CALLS`;
      the legacy `NESTED_WORLDS_ANTHROPIC_DAILY_CALLS` and
      `NESTED_WORLDS_FAL_DAILY_CALLS` names are still accepted, and a day
      already spent under `anthropic` or `fal_ai` stays on those keys, so
      it still counts). On an existing machine, set each legacy variable
      to the same integer in that `fly secrets set`. A leftover lower
      legacy value clamps the raise. `fly secrets unset` is a separate
      command.
      Set them with headroom above the estimate — the `_PER_USER` caps already bound any
      single account; the global cap is the one that can mute the whole
      cohort at the worst moment.
- [ ] Watch 2-3 people who have never seen the app complete onboarding
      (screen share is fine) — **on the staging rehearsal app (§3a),
      never on production**: their first fumbling sessions must not
      become permanent world history. Fix what confuses them, tear the
      staging app down, then deploy production.

**Launch day:**

- [ ] **Deploy freeze** — one machine means every deploy drops all live
      sessions. Nothing ships during the window short of a fire.
- [ ] **Model-state and gameplay checks** — the default hosted configuration
      is all-off, production included. On disposable staging, use the acknowledged
      check key to discover the place and verify authored/quiet voice first:
      `curl -s -H 'X-Beta-Key: <check key>' 'https://<app>/world?depth=1' | python3 -c 'import json, sys; print(json.load(sys.stdin)["world"]["name"])'`
      Then send that name:
      `curl -s -X POST https://<app>/speak -H 'X-Beta-Key: <check key>' -H 'Content-Type: application/json' -d '{"message":"hello","node_name":"<a place name from /world>"}' | grep -o '"ai": false'`
      Record all-off results as all-off evidence, not a live-model pass.
      Live quality gates remain blocked until
      [approved live controlled text](#approved-live-controlled-text) is complete.
      Only then, on that disposable staging machine, run the authenticated
      live-voice probe. It reads the volume ledger, so it has to run there.
      The check key file stays off that volume, at `/tmp/check-key`. Do not
      pass the key to `fly ssh console -C`: that puts it on the local command
      line and in shell history. The probe has no `--key` argument. It reads
      `--key-file` or `ENFOLDED_LIVE_ROUTE_KEY`, and only one of those. A
      rejected `--key` does not echo the value. Write the file after the
      machine is already in the state for that case, run the case, then remove
      the file. `fly secrets set` restarts the machine and clears `/tmp`, so a
      file written before that restart is gone. Success needs the kill switch
      off. The kill-switch hold and identity need it on. From an interactive
      `fly ssh console -a enfolded-staging` shell, write the key to
      `/tmp/check-key` and leave the shell. Or `put` a local file that is not
      committed, with `fly ssh sftp shell -a enfolded-staging`, to
      `/tmp/check-key`, then delete the local file. Name the disposable app.
      From this repository, omitting `-a` selects `enfolded-beta` through
      `fly.toml`, for console and for sftp. If the disposable app has another
      name, pass that name to `-a` on every case:
      `fly ssh console -a enfolded-staging -C "python scripts/live_route_probe.py --url http://127.0.0.1:8080 --key-file /tmp/check-key --db /data/.nested-worlds/worlds.db --case success"`
      and the same command with `--case hold`, `--case quiet` and `--case identity`.
      The kill-switch drill is the hold command plus `--reservations none`.
      After each case:
      `fly ssh console -a enfolded-staging -C "rm -f /tmp/check-key"`.
      The probe refuses any world that is not declared temporary, before it
      discovers a place. It does not acknowledge the notice. Before these
      commands, open the check key's invite URL and acknowledge the current
      notice, as
      [§3a](#3a-staging-rehearsal--before-the-permanent-world-begins) step 7
      says. The probe stops when that acknowledgement is missing. Run it only
      as the operator who holds that key.
      Prepare each case on the server before the command. Success needs the
      approved routes, with allowances unspent, and the ordinary greeting
      "Hello from a traveler." classified as allowed. That line has no number.
      Hold is an unclassified shared line, the AI kill switch, a
      spent dollar ceiling, or a spent classify or model-action cap. The
      kill-switch drill adds `--reservations none` and fails if any reservation
      is written. The other preparations use `--case hold` without it, so a
      settled or still-reserved moderation charge can pass. Quiet is
      only the voice cap spent, with classification still succeeding. Identity
      is the kill switch left on.
      Success is each endpoint's own contract. `/speak` and `/agent/voice`
      return HTTP 200 and `ai: true`: the shared line leaves one settled
      moderation reservation and one settled voice reservation. An Act
      free-text intention returns `accepted: true` and a receipt, with no
      `ai` field, and one settled intent reservation. The intention asks the
      membranes to slip out of phase. That sentence is not a local verb name,
      so the interpreter has to choose the action, and the root can enact it.
      Each success run uses a
      new Act request id, so a second run settles its own intention. Every
      row is `settled`, never `uncertain`, `anomaly` or `reserved`; accounted
      microUSD is at most the reserved amount; the usage carries the prompt,
      completion and cached-token counts; and the resolved model is one of
      that task's approved `resolved_models`. An `uncertain` row fails
      ADR-035 requirement 4. The ledger read is limited to the check key's
      participant. Before an empty reservation delta can pass, the probe reads
      the breadth stored in `--db`, writes a different breadth on the check
      key's saved node, and requires that same file to change. It then restores
      the breadth. A backup that still holds the credential, including one that
      already contains the breadth the server currently has, is not an empty
      ledger.
      Hold also requires `--db`. Speak and agent voice return
      HTTP 200 with the shared hold line, `held: true` and `ai: false`; Ideas
      and a published profile return 422 with their hold lines. A completed
      moderation charge must be `settled` under the same usage and model
      checks. An `uncertain` or `anomaly` charge fails. A spent cap or dollar
      ceiling may leave no reservation, and an unreachable classifier may
      leave `reserved` moderation rows. No voice reservation is written.
      Beside the probe, still check Act clarification (`accepted: false`,
      `clarification: true`, `ai: true`), refusal (`accepted: false`,
      `declined: true`, `ai: true`), and one explicit version-3 `steps`
      commit (`accepted: true` and a receipt). The four probe cases accept
      one free-text intention and do not cover those three, which checklist
      M4 still requires. Quiet failure: HTTP 200, `ai: false`
      and the quiet line, `held` absent or false, one settled moderation
      reservation and no voice reservation. With the kill switch on,
      `--case identity` still returns the authored honesty answer, HTTP 200
      and `ai: false`. Use an ordinary place greeting for the all-off curl.
      The probe sends "Hello from a traveler.", so classification is part of
      the live pass. Never add `--probe` to a controlled CLI command; it is
      refused rather than bypassing participant reservations. Keep credentials
      and private text out of evidence. Mint a fresh check key for each
      rehearsal under a new one-word name, following
      [§3a](#3a-staging-rehearsal--before-the-permanent-world-begins) step 5.
      A revoked name stays taken. Never use a tester's key, and revoke the
      check key afterwards as step 7 does. Optional audio is separate.
- [ ] Watch spend and control state as the cohort arrives. Run the plain
      `fly ssh console -C "python main.py models"` and
      `fly ssh console -C "python main.py voice-health"` commands. In controlled
      mode they report the frozen policy, route states and accounting stop state;
      the legacy `anthropic` default must not read as a configured hosted route.
      Policy state belongs to that CLI process, not an IPC query of the running
      server; compare it with the release and restart evidence.
      An all-off policy is an intentional quiet deployment, not evidence that
      live voice has passed. Do not use `--probe` here. After approved activation,
      ordinary keyed gameplay is the reserved live path.
- [ ] Read voice and moderation outcome counts separately from dollars.
      `cost_budget` retains daily call counts and outcome counters for both modes;
      buckets starting `voice_outcome:` or `moderation_outcome:` are not spend.
      The controlled ledger holds reserved/settled microUSD and incident stops.
      A normal daily cap refusal differs from an accounting stop: the latter
      requires reconciliation and does not reset by changing policy or waiting
      for midnight. Keep external routes off during that incident and after a
      backup restore until the day's external spend is reconciled. This batch
      supplies no automatic refund or unlatch.
- [ ] Watch the voice, not only `/health` or the `/guide` ping. Plain
      `voice-health` reads configuration, the controlled stop and the recorded
      voice/shared-text outcomes without a provider call. Provider, screen,
      busy and accounting failures need operator attention. Locally clean chat
      and puzzle text is not a classifier call; on this hosted app every
      shared Speak, agent-voice, Ideas and published-profile line is one.
      Content declines are policy, not outages.
      A per-day counted failure remains visible for its UTC day (or its
      `--days` window), and a persistent controlled stop survives that window.
      The existing once-per-UTC-day notification rule for counted failures
      remains; inspect new ERROR/Sentry events and the full status output for
      later failures rather than treating one alert as recovery. Where this
      check runs and who it notifies remain the P5 monitoring decision.
      Counter writes dropped under contention are logged, so counts can be a
      lower bound. The existing revisit triggers for shared-text screening
      remain: more than 3 of the first 14 scheduled days alert on screen failures
      alone, `undecided` reaches 1% of classifier screens in a day, or a key is
      traced to 5 or more `undecided` in one day. An undecided reply can reflect
      model drift or submitted text that derails its verdict; it is not evidence
      of a content-policy violation by itself. In legacy local mode only, the older SDK timing and direct
      probe behavior is described in
      [agent runtime](../development/agent-runtime.md#current-implementation-and-its-limits).
      Those retries and probes are not a hosted controlled activation path.
- [ ] Mint **one key per person** (`python main.py invite mint --name ...`).
      This is the only way in — there is no shared key (it was removed
      because one credential merges transcript identities, budget buckets,
      and attribution, and lets players collapse to one identity or play
      anonymously). Each key's name is unique; a name already taken is
      rejected at mint. Say so in the invite message.
- [ ] Onboard the cohort in the same window, not a trickle — encounters,
      co-op puzzles, and live cascades only exist when people overlap.
      Keep the initial curiosity observation unprompted. After recording it, an
      optional exploration prompt may help; record assistance and reminders under
      protocol 2. Do not force a scripted route or another traveler's action.

**T+1 day and weekly:**

- [ ] Read the world's own numbers — visitors, RETURNING visitors
      (acted on two or more UTC days), acting visitors, conversations,
      Act commits, solves — straight from the chronicle:
      `python scripts/beta_metrics.py --days 1` (works on the machine or
      against any off-host backup with `--db`). Leave the facilitator out
      with `--exclude-identity NAME`; read an archived watch by UTC date
      with `--since`/`--until`. The return rate is the
      success metric for a contemplative world; decide response
      thresholds before you look.

---

## 9. Day-2 operations

| Task | Command |
|---|---|
| Tail logs | `fly logs` |
| Open a shell in the running machine | `fly ssh console` |
| Redeploy after a code change | `git push` (CI runs), then `scripts/deploy.sh` (backs up first, per §7) |
| Roll back to the previous image, same schema | `fly releases --image`, then `scripts/deploy.sh --rollback <image>` ([§7](#same-schema-release-rollback)) |
| Incident: kill switch, revoke, redact | [incident-response.md](incident-response.md) |
| See current machine status | `fly status` |
| Restart the machine | `fly machine restart <id>` |
| Inspect the volume | `fly volumes list` |
| Restore from a backup | Stop server/private-log writers; for an intact store export its latest ledger, or for a lost/recreated store retrieve the independently preserved record without replacing it with a fresh empty export. `python main.py restore --from <file> --deletions <latest-export>` requires the file for every backup containing private_chat_messages; only a backup without that table can omit it. Replay if the file was replaced outside that command; complete reconciliation, then restart (§7) |
| Adjust a runtime cap | Set the neutral name and the legacy name to the same integer in one `fly secrets set` (it accepts multiple `NAME=VALUE` pairs and restarts once). Example: `fly secrets set NESTED_WORLDS_VOICE_DAILY_CALLS=1000 NESTED_WORLDS_ANTHROPIC_DAILY_CALLS=1000`. Do the same for the image pair and for both `_PER_USER` pairs. A leftover lower legacy value is a warning, not a crash, and requests enforce that lower integer. Removing the legacy name is a separate `fly secrets unset NAME`. To apply the set and the unset in one restart, pass `--stage` on each and then run `fly secrets deploy`. There is no command that sets and unsets together. |
| Bound slow HTTP reads, response writes, or handler threads | `fly secrets set NESTED_WORLDS_HTTP_READ_TIMEOUT=30 NESTED_WORLDS_HTTP_WRITE_TIMEOUT=30 NESTED_WORLDS_MAX_HANDLER_THREADS=160` |
| Kill switch AI without redeploy | `fly secrets set NESTED_WORLDS_DISABLE_AI=1` |
| Slow/speed causal ripple travel | `fly secrets set NESTED_WORLDS_HOP_DELAY=30` |
| Pause staged-cascade drain (hops queue durably) | `fly secrets set NESTED_WORLDS_CAUSAL_PUMP=0` |

A `fly secrets set` triggers an automatic rolling redeploy. The single
machine means there is roughly 10-30 seconds of downtime per change, and
**every deploy drops live WebSocket sessions** (browsers auto-reconnect) —
acceptable for a beta. In-flight causal cascades are safe to deploy over:
staged hops live in the durable `causal_queue` table, so a ripple pauses
during the rollover and resumes when the pump thread comes back up. On
SIGTERM the server drains, stops accepting new connections, and
checkpoints the SQLite WAL back into the main file, so a redeploy never
leaves a large `-wal` sidecar to replay on next boot. The `cost_budget`
and `invite_keys` tables live on the volume, so they survive restarts
and redeploys.

---

## 10. When to graduate

The phase-2 scale plan in `docs/roadmap/phase-2-scale.md` names the
triggers for moving past this single-VM setup. The relevant ones for
Fly:

- **The selected provider's request-rate headroom shrinks** → inspect
  controlled policy state and the provider's own limits first. Call caps and
  provider-specific slot limits remain additional bounds, not dollar allowances
  or permission to change the frozen policy. A controlled policy change requires
  review and restart; keep routes off while changing an approved configuration.
  Legacy local provider tuning is in the runtime guidance. Do not remove the
  hosted requirement or enable Anthropic to evade the controlled refusal.
- **`/image` requests dominate egress** → this applies to legacy local or a
  policy with the image route enabled; without that route the controlled build
  refuses generated images before cache access. Do not treat a CDN as approval of an image destination.
- **SQLite write contention shows up in latency p99** → execute ADR-003
  (Postgres switchover). Fly + Neon Postgres is a one-day migration;
  the volume drops away.
- **You need a second region** → scale to two machines, but only after
  the rooms registry and rate limiter move to Redis (also in the
  roadmap). Until then, stay single-region.

---

## Cost expectation

A `shared-cpu-1x` / 1 GB machine plus a 1 GB volume runs roughly
$2-5/month at the 20-user beta scale. Model usage is separate. This build starts
with hosted external routes off;
after any approved live activation, controlled reservations bound admitted
dollars under the declared provider contract. Daily call caps remain additional
limits, not dollar forecasts. No provider, price, allowance or retention is
selected by this cost illustration.
