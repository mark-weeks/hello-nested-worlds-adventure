# Discovery/return interfaces

*The name, speech-history and contribution contracts below were checked against `main` at #236 (`f744fbd`) on 2026-12-21. Shared constellation progress on `/puzzle` is described in the [Player's Guide](../../static/guide.html) and implemented in `server/world_mechanics.py`.*

**Current browser contract (2026-10-03):** New work uses Act and v3
`/interventions/commit`, described in [ADR-028](../decisions/ADR-028-scale-native-autonomy.md).
The situation routes below document legacy continuity: `/situation/choose` refuses
new choices while retaining existing receipts. They are not a new-player route or
a pilot setup procedure. Research uses [protocol 2](../evaluation/2026-09-12-pilot-protocol.md).

These routes use the existing canonical-seed guard and `X-Beta-Key` invite
credential. A private-data or situation-write route always requires a current
personal invite, even in local mode with the general game gate open. The server
owns participant identity; callers never choose it through a request body.
Private responses carry `Cache-Control: no-store`.

Both profile writes accept a preset avatar ID. The original IDs are `lantern`
(the default), `leaf`, `star` and `river`. The additional IDs are `moth`, `fox`,
`whale`, `owl`, `compass`, `key`, `lyre`, `prism`, `pilot`, `scribe`, `scout` and
`weaver`. Each ID resolves to public artwork at `/app/avatars/<id>.svg`.
An unpublished profile keeps the player's choice private. Another invited
player sees the default until the owner publishes the profile.

| Request | Contract |
|---|---|
| `GET /me` | Participant `{id,name}` and the caller's full profile. |
| `GET /profile?participant=<id>` | Published profile fields for another participant; owner sees their own draft and home. No journal content. |
| `POST /profile/save` | `{bio,goals,avatar,published}` accepts a preset avatar ID, bio and goals of up to 500 characters each, and a boolean publication choice. Published text passes existing moderation. A definitive hold is HTTP 422 `{"error","held":true}` (same shape as an Ideas hold). A block stays HTTP 400. |
| `POST /profile/avatar` | `{avatar}` accepts a preset avatar ID. Changes the avatar alone and leaves bio, goals, visibility and home as stored, so it runs no moderation screen. Used by the account menu. |
| `POST /profile/home` | `{node}`; choose a previously visited canonical node, or empty string to clear. Private bookmark only. |
| `GET /journal/data` | Owner, profile, at most 100 notes and at most eight relevant recorded material changes. Recency is not falsely labeled “since you left.” Its `achievements` hold the participant's own direct solves and first lightings in this world, across linked credentials, with the newest eight receipts (`persistence/participants.py::achievements`). The Journal shows them under **My contributions** (`/journal#contributions`). A receipt whose owner is ambiguous is left out; names, ambient solves, incoming ripples and mirrored twins earn nothing. |
| `GET /speech/history?node_name=<name>` or `?agent_name=<name>` | The caller's own recorded Speak turns with exactly one place or one traveler, newest 20 (`server/speech_api.py`, `persistence/speech.py`). Read by participant across key rotation, so the caller owns the history; ambiguous owners, redacted turns and live traveler chat are excluded. Each turn carries `ai`, false for an authored identity answer. A reply that was never recorded (a quiet line, a hold, a decline) is not in this read; the client keeps recent unrecorded authored replies in page memory only until reload. This is a personal view: it changes nothing about what shared world history records or publishes. |
| `POST /journal/note` | `{id,node,text}`; stable note ID of 8–80 characters, text up to 2,000 characters; empty text deletes that owner's note. A different owner cannot replace/delete it. |
| `GET /situation` | Public definition/state plus this participant's choices/discoveries. Null if no situation was installed. |
| `POST /situation/discover` | `{node}`; requires the caller's saved position there. Returns the authored clue and records operational discovery, not a chronicle visit. |
| `POST /situation/choose` | `{branch,request_id}`; preserve/release, after both required clues. One changeable preference per participant. |
| `POST /situation/follow-up` | `{request_id}`; after the outcome and Fold/chain discoveries. One reference-marker event per participant. |
| `GET /puzzle/evidence?node_name=<name>&epoch=<epoch>` | Escaped HTML showing public conditions pinned with that question. An unopened past epoch is unavailable; future epochs cannot be created through this parameter. |

**Changing a traveler name.** The owner's `GET /profile` includes
`can_rename: true` and `name_limit: 4` beside `profile`.
`POST /profile/name` takes `{name, expected_name}`
and returns `{participant: {id, name}}`. Supply the name loaded by the editor as
`expected_name`. A stale editor or a taken name gets HTTP 409. A stale editor
must read the current name before saving again. A taken name can be edited
and retried immediately. The endpoint requires a live invitation, applies
the write rate limit and runs the local registration screen even when the
profile is unpublished. Reserved world names get HTTP 403, as at registration.
A name is visible independently of publication.
Saving it leaves the draft, avatar, publication choice and home untouched.

The comparison uses the registration rule in
[ADR-004 §7](../decisions/ADR-004-day-one-data-policy.md#7-unique-player-names-no-anonymous-play-implemented).
The four distinct names include the current one. Capitalization changes,
equivalent Unicode spellings and returning to an earlier name use no extra
slot. A fifth distinct name gets HTTP 409 and leaves the current name intact.
Other players cannot claim an earlier name by
registering or renaming, even after revocation or replacement of the original
credential. Recorded messages and events keep their original attribution.
Mint, rename and credential replacement prevent a display name from matching
its own active speech identity, which would hide new turns as keyless speech.
For live connections the session's entry in `welcome.players` gives its
current name. A `player_renamed` frame carries the new name and the same
viewer-specific participant handle as the roster. The server honors blocks.

Migration 0036 adds an empty `participant_former_names` table. It reserves
up to three earlier names for the stable participant. Returning to an earlier
name swaps that reservation with the current name in one transaction. No credentials
or past events are copied into that table. The operator can use a former
name for sanctions, private chat deletion and metrics exclusions.
An archive from before the change only knows the name held at that time.
Follow the [launch rehearsal](../infrastructure/fly-deployment.md#8-launch-window)
with a verified backup and all writers stopped. After upgrade, keep all
writers on a schema-36-compatible release that enforces former-name claims.
The schema guard rejects older builds. Do not bypass it, since those
builds have no former-name check.

Normal `/puzzle` responses now include `epoch`. `/puzzle/attempt` accepts
`puzzle_name`; a mismatch or a renewal racing acceptance returns 409 without
consuming an attempt. Old clients omitting the name still answer the current
question. Answer definitions stay server-side; public evidence is limited to
node/ancestor properties that players can otherwise examine.

`POST /act` accepts an optional `request_id` for authenticated callers. IDs have
8–80 characters from `[A-Za-z0-9_-]`, scoped to participant, world and operation.
The normalized material intent is fingerprinted. Same ID/same intent returns
the committed response; same ID/different intent returns 409. Receipt and effect
commit or roll back together. A network timeout is ambiguous: retry the **same**
ID. A deliberate later act needs a new ID. Legacy no-ID requests remain distinct
acts. The browser client persists IDs until an authoritative response, with an in-memory
fallback when browser storage is unavailable; that fallback cannot survive reload.

`POST /interventions/commit` follows the same receipt rules (ADR-028) with one
addition: every reply is the committed receipt for its ID, including a
clarification, a refusal, and a quiet reply given while the interpreter was
unavailable (`ai: false`, `accepted: false`). A same-ID retry returns that reply
without another model call, so a negative answer can never race a later
acceptance of the same request. Retry the same ID only after a lost reply; after
any non-accepted reply, a later try is a new ID. The browser client mints a new
ID after every non-accepted reply for this reason; an agent client must do the same.

Situation choices/follow-ups require IDs. Notifications are best effort after
commit; reloading `/situation` and the current node recovers authoritative state.
Neither a missed notification nor rereading a receipt replays effects.

Operator commands:

- `python main.py invite rotate <key-or-unique-digest-prefix>` replaces one live
  credential, emits a new secret once and retains the participant, name, saved
  position, notes and explicit conversation aliases. It does not merge accounts,
  rewrite historical actor hashes or promise account-level budget accounting.
- `python main.py situation --seed 382` installs the authored instance once. This
  appends an opening event. It is intentionally absent from startup and deploy
  automation. Use a disposable DB for development, not the operator's normal DB.

The first-use puzzle store cannot recover definitions from releases predating
its installation. Preserve interpreters for stored versions during upgrades.
ADRs 024/025 and the deployment runbook define the compatibility boundary.
