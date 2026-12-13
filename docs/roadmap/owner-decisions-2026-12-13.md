# Owner decisions — 13 December 2026: a solo, lean watch

*Recorded 2026-12-13 against `main` at `b2bc6ad` (#202) for the owner, Mark
Weeks. That day the owner worked through the
[staging setup checklist](../infrastructure/staging-setup-checklist.md) with
Claude Code and completed its phases A and B. Part-way through phase C he
wrote:*

> Is all of this truly necessary? It really feels like we are going way
> overboard with guardrails around age, data retention, etc.

*and, after approving a cut list:*

> There is no designated second operator. This is a solo project. Stop adding
> so many governance layers and guardrails and cut to a reasonable scope. Make
> the necessary changes.

**Provenance.** The instruction was given in a Claude Code working session,
which cannot be checked from the repository. The owner's merge of the pull
request that adds this page is the verifiable act. The wording below was
written by the agent from that instruction. Anything unwanted should be struck
before merging.

**Scope.** These decisions cover the newcomer watch on the disposable
`enfolded-staging` twin. They amend the
[20 November record](owner-decisions-2026-11-20.md) where the two differ. They
change nothing for the cohort or for a kept world: the deferred items in L5
are due before the first cohort invitation. Where the runbook's watch
templates, the newcomer watch kit or protocol 2's pre-recruitment record say
otherwise (a second operator, a research copy, a destroy date), this page
governs for the watch, and the watch is exempt from that pre-recruitment
record. This page performs no act, changes no working rule and no ADR status
line, and edits no status document.

## Decisions

### L1. Enfolded is a solo project; the owner is the only operator

There is no second operator, and none is required for the watch. The owner
reads the report queue, holds the kill switches and is the contact. This
replaces the second-operator parts of O8, O13 (the escalation drill), O14
(the alert copy) and O17 (the invitation condition).

### L2. The watch twin runs without off-host backups

Chat and Report stay on. The twin's recovery is the host's own disk snapshots,
about five days. The admission table's Watch column asks for no off-host
backup (row 8), and O7's own words allow the twin "without chat and Report,
or without off-host backup".

The community policy's `backup_notice` for the watch reads:

> No off-host backup copies of this test world are kept. The host keeps its
> own snapshots of the world's disk for about five days, and the operator
> deletes any copy downloaded for testing.

This replaces O6's `backup_notice` wording and O7's bucket, token and secret
steps for the twin. The R2 bucket created on 13 December
(`offhost/` locked for 7 days, a 37-day lifecycle rule) stays, empty, for the
deferred work. The watch teardown's validated-snapshot step does not apply.

### L3. A short retention statement: no promised destroy date, no research copy

Destroying the twin is a deliberate act by the owner. Nothing destroys it on a
schedule, and the notice promises no date. `NESTED_WORLDS_TEST_RETENTION` for
the watch reads, with the contact address filled in:

> This is a temporary test world. The owner will destroy it, with its chat log
> and reports, when testing ends; no date is promised. Reports are kept for
> up to 90 days, or until the world is destroyed if that comes first. A chat
> line cited by an open or acknowledged report is kept until that report is
> closed. Only the owner can read reports, the chat log, journal notes and
> unpublished profile text. To delete
> your chat messages or leave the test at any time, write to
> `<OWNER: contact address>`. Backup copies are removed when those backups are
> deleted, as the backup statement above says.

No restricted research copy of the world is kept apart from the twin, so no
research-record deletion date and no protocol-2 pre-recruitment record are
needed for the watch. This replaces O6's destroy date, the runbook's longer
retention template for the watch, and the pre-recruitment condition in O17.

`NESTED_WORLDS_TEST_DATA_USE` names no single provider and makes no promise
about model training, which differs between providers and plans:

> What you type to places and inhabitants is sent to an AI provider to
> generate their replies and to screen shared text. Enfolded may use providers
> such as Anthropic, OpenAI or Google. If the app fails, a brief error report
> may be sent to Sentry, an error-monitoring service. Those reports are
> configured not to include the local variables of the failing code or your IP
> address.

This replaces O3's signed data-use note as the source of the sentence. The
contact may be the owner's own address.

### L4. What the watch still requires

1. The closed invite gate and one key per tester, sent privately.
2. The served notice: contact, the L3 retention and data-use statements, and
   the built-in 18+ question. Testers are adults the owner invites, in the owner's own country
   (O6).
3. Before any paid call: a spend limit of $150 set on the provider account
   itself, a staging-only key, the filled model policy checked offline, and
   O5's call caps.
4. One live check that a place answers with `"ai": true`, and one that the
   kill switch turns it off.
5. The owner plays the core loop once on the device the testers will use.
6. The owner destroys the twin by hand when testing ends, after closing any
   open or acknowledged report.

The owner's own judgment that these are done is the admission decision for the
watch. No separate evidence record per admission row is kept. A recorded
ADR-035 acceptance is not a condition of the watch.

### L5. Deferred until before the first cohort invitation

- Off-host backups end to end: the `backup` environment, tokens, secrets, the
  first validated snapshot, `ENFOLDED_BACKUP_REQUIRED`, the dispatcher and the
  heartbeat (O7, O14).
- The uptime and voice-health alerts (O14). Sentry is on now.
- The bucket's erasure check (O7).
- G3's remaining live cases, the capacity soak, the single-grader rubric run
  and the block, sanction, redaction and restart drills (O13).
- The accounting-stop clear rehearsal and ADR-039's acceptance (O9). Until
  then a latched spend stop ends the AI-on session; no clear is attempted on
  the twin.
- The hosted restore rehearsal (P4) and the timed rollback (F4).

### L6. Dates

The sessions of 8, 10 and 11 December and the read-out of 14 December in O8
did not happen. The owner sets new session dates when the twin is ready. The
read-out follows the last session. The world-status declaration for the cohort
waits for the deferred restore rehearsal, not for seven days of twin
snapshots.

### L7. Direction to agents

Proposals for this project assume one owner-operator. An agent does not add a
review layer, a sign-off, an evidence record or a rehearsal to a plan unless
it names the concrete harm the step prevents at the project's current scale.
This is guidance for work the owner asks for. It changes no rule in
`AGENTS.md`; a change there needs its own working-rules pull request.
