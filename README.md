# Enfolded: Nested World Adventure

**One shared, persistent world, nested eleven scales deep, that human players and AI travelers change together.**

You arrive in a world that was already moving. A galaxy holds planetary
systems, a region holds rooms, an object holds molecules, and every one of
those places has a name, a condition, a voice and a question of its own. What
you do at one scale travels to the scales around it, and it is still there
when you, or anyone else, comes back.

*The title "Enfolded" derives from David Bohm's [implicate order](https://en.wikipedia.org/wiki/Implicate_and_explicate_order) — the idea that every part of the universe enfolds the whole, and what we perceive as separate objects are unfolded projections of a deeper connected reality. This game is a playable version of that idea.*

Enfolded is in closed beta. Invited players are exploring a temporary test
world, and progress there may be reset. The
[Enfolded page](https://mark-weeks.github.io/) has the trailer and a tour.
Play needs a personal invitation, and there is no public sign-up. The
permanent world at [enfolded.world](https://enfolded.world) is not yet
deployed. [Where things stand](#where-things-stand) has the details.

## A first visit

Your invitation opens the living scene at one place in the middle of the
world. There is no fixed starting point and no compulsory route. This is one
way a first ten minutes can go, in a room.

1. **Look around.** The place shows its scale, its name and a description
   that opens with how it stands now. Passages lead to the place that
   encloses it and the places inside it. The World map shows the same place
   in the whole hierarchy, and you can switch between map and scene without
   losing your position.
2. **Change something.** Open **Act** and choose **Illuminate**. Nothing is
   selected for you, and the action commits as an attempt: the game records
   what you tried, not a promised result.
3. **See what happened.** **Recent actions** lists your attempt, anything
   still pending and the outcome observed. Read the room's description
   again: a material change shows there first. In a room an action takes
   effect at once. At the four largest scales the first change lands minutes
   later (by default about 2 minutes in a planetary system and 30 at the
   multiverse), and another traveler may have changed the conditions before
   it does. An attempt can also leave no new change, and the record says so.
4. **Answer the room's question.** Open **Puzzle**. Every place asks one
   question that is worked out, not looked up, and you can read it without
   spending an attempt. Everyone standing there shares one pool of attempts,
   and one correct answer counts for all.
5. **Find your part in something larger.** A region is a constellation of
   its rooms, and a galaxy of its planetary systems. Expand **Rooms and
   credit** under the puzzle to see which questions are answered, by whom,
   and which remain. Your own solves are listed under **My contributions**
   in your Journal (`/journal#contributions`).
6. **Ask.** Open **Speak** and ask the place what it remembers, or choose an
   AI traveler who is in reach.

The [Player's Guide](static/guide.html), served in the game at `/guide`, has
the full instructions: every scale's actions, chains, sealed rooms, the
words on screen and how to block or report.

### What you can change

- **The places themselves.** Each scale has four actions of its own, 44 in
  all, and each changes real properties of the place: a room is inscribed,
  illuminated, shaded or ventilated; an object is mended, engraved,
  fractured or polished. You can chain up to four actions in order, or
  describe an intention in your own words where interpretation is enabled.
  An intention that matches nothing offered at that place is declined, with
  your draft kept for another try.
- **The places around them.** A solved puzzle or a strong action travels
  outward through the enclosing scales, ring by ring, and meets whatever
  conditions it finds there.
- **The record.** Actions, solves and recorded exchanges with places and AI
  travelers join the world's shared history, which later arrivals read and
  build on. **Replay History** shows how a place reached its present state;
  it is drawn and sounded by today's renderer, so it is a reconstruction of
  past conditions, not a recording.

### What you can earn

- **Open passages.** Answering a sealed room's lock opens it for everyone,
  until the question renews.
- **Named credit.** Each question shows who solved it. When the last member
  of a set is solved, the constellation lights, and the player who answered
  that last question at the first recorded lighting keeps the first finish.
  Renewal can lower a set's current count and lets a question be earned
  again; it never mints a second first finish.
- **A private record.** **My contributions** counts your solves and first
  finishes in this world.

Badges, items, guilds and leaderboards are not in the game. They are
[proposals awaiting a decision](docs/evaluation/2026-12-20-round-6.md#recommended-next-experiments).

### How you return

Your invitation is also your way back: it returns you to the place you last
stood, on any device. Your **Journal** keeps private notes, a home bookmark,
recent changes at places you have saved or investigated, and your
contributions.
**Identity** holds your traveler name and one of 16 avatars. You can change
your name, within four distinct names in total, and earlier entries keep the
name you used at the time.

### Before you speak

- **Speak** is a recorded exchange with a place or an AI traveler. Replies
  may be AI-generated and are labeled. You can revisit up to 20 recorded
  exchanges with each place or traveler. What you say there joins shared
  world history, so it is not confidential.
- **Travelers & chat** is live group chat with the other people present.
  There are no private messages between players.
- **Privacy & recording**, under your avatar, states how each is kept.
- The staging world is temporary. It, and the progress in it, can be reset
  or removed.

The rest of this page is for contributors and operators.

---

## Where things stand

*Updated 2026-12-30 against `main` at #244 (`fe25f67`). "Merged" below means
on `main` and covered by its automated tests. Deployed to the staging twin,
checked in play there, and accepted by human testers are separate claims,
made only where stated.*

- **The closed beta has started.** The owner records that the 8–12 person
  cohort started on 23 December 2026, on the staging twin below. Players join
  by personal invitation; there is no public sign-up, and the test world's
  progress may be reset. What the cohort has found is not yet written up
  here.
- **Production is not deployed.** enfolded.world has never run and its
  chronicle is empty. No production release has been cut. The newest tag is
  the QA prerelease [`v0.1.2-qa.1`](https://github.com/mark-weeks/hello-nested-worlds-adventure/releases/tag/v0.1.2-qa.1), published on 30 December 2026
  from `fe25f67`, the build the closed beta runs.
- **The cohort plays on a disposable staging twin.** The owner set up the Fly
  app `enfolded-staging` on 13 December 2026 by the
  [staging setup checklist](docs/infrastructure/staging-setup-checklist.md):
  invite gate closed, participation notice served, and AI replies on under a
  [model policy](docs/development/model-policy.md) with dollar limits. The
  Deploy staging workflow last finished on 23 December 2026 (20:25 UTC) from
  `fe25f67` (#244), then the head of `main`, with its backup, schema check and
  `/health` steps green
  ([run](https://github.com/mark-weeks/hello-nested-worlds-adventure/actions/runs/51430057146)).
  That shows the build is serving. The job's schema check logged schema 37
  on the twin before the deploy step; it was not read again afterwards.
- **AI agents play-tested it first.** Claude, Codex and Grok Bot played the
  twin in successive rounds from 13 to 20 December. Their findings drove
  #206–#211 and then #213–#244: one React client with a whole-world map (the
  original explorer was retired on 15 December), puzzles that are worked out,
  a score that reacts to each place, an account menu with sound controls,
  recoverable Speak conversations, shared constellation progress with
  personal credit shown at every scale, editable unique names, 16 avatars and
  group invitation links. These were small agent samples. Voice quality has
  prompt tests but no recorded listening evidence.
- **Next:** the cohort's first-session observations and seven-day return, and
  the fixes they call for. Off-host backups, alerting and the hosted restore
  rehearsal, which the
  [13 December decisions](docs/roadmap/owner-decisions-2026-12-13.md) deferred
  until before the first cohort invitation, are not recorded as done.

The [roadmap index](docs/roadmap/README.md) says which plans and decisions
govern now, the [beta launch checklist](docs/roadmap/beta-launch-checklist.md)
holds the entry requirements, and the [changelog](docs/CHANGELOG.md) has the
measured record of every batch.

---

## Next milestone: observed play and return

The next step is a small invited study of curiosity, comprehensible consequences,
and a meaningful return to the same world. The journal/profile and action systems
are implemented; their value to new players is not established by automated tests.
Rankings, optional spoken input/playback, crafting, guilds, Hyperleap, and expanded
agent cognition remain outside this beta-readiness batch. The
[delivery plan](docs/roadmap/discovery-and-return.md) retains their separate decisions.
See the [action contract](docs/decisions/ADR-028-scale-native-autonomy.md),
[current pilot protocol](docs/evaluation/2026-09-12-pilot-protocol.md),
[beta readiness record](docs/evaluation/2026-10-03-beta-readiness.md) and
[client decision](docs/decisions/ADR-005-launch-operations.md#3-browser-entry-and-the-original-explorer).
Human pilot evidence, hosted recovery, and live-model quality remain launch gates.

Existing scripted situations and earlier accepted work remain readable and
recoverable; new scripted choices are retired and opening a situation is not
beta onboarding. Personal invites and credential rotation preserve participant
ownership.

---

## Concept

Enfolded is an environment where the boundary between player, agent, and world is deliberately blurred.

The multiverse is always running. You enter and find it already in motion — other humans and AI agents traversing different scales, each leaving traces the world carries forward. You may never encounter another player directly, but you will feel the consequences of their presence through cross-scale causality: a destabilized atom cascading into a volatile region, a solved puzzle stabilizing a galaxy, an agent's curiosity reshaping a planet's danger over time.

Every node in the hierarchy is a perspective, not just a data structure. The Vault speaks from its history. The Mire remembers who passed through. Nodes respond in character through a model-backed voice layer — their voice seeded by accumulated properties and interaction history. Talking to a node is a way of learning what it *is*. Places and AI travelers stay in character, and both say plainly that they are AI when asked sincerely.

Interaction is multi-modal: natural language for depth, visual navigation for movement, and, in the terminal session, ambient observation for those who want to watch the world evolve without directing it. The visual layer is a piece of generative art that responds to world state — causal events visible as ripples, other presences as signatures in the field.

---

## Architecture

### The Hierarchy

Eleven nested scales, each with its own aesthetic register and causal weight:

```
Multiverse → Universe → Galaxy → Planetary System → Planet → Region → Room → Object → Molecule → Atom → SubatomicParticle
```

### Core Systems

**World Model** (`multiverse/`)
The persistent spatial hierarchy. Nodes carry level-specific properties, accumulated interaction history, and causal state. The generator births a world once per seed; from then on the stored row is the node's identity (ADR-006) and everything after that is live: chronicled deltas, the wrap passage, scale-native actions, the first authored situation.

**Node Consciousness** (`consciousness/`)
The model-backed voice layer. Each node has a persona derived from its properties and history. Nodes respond in character to direct interaction, reference past visitors, and hold perspective on their place in the hierarchy. The same layer interprets a player's typed intention into bounded steps and never predicts outcomes. The line between animated world and inhabiting agent is intentionally porous.

**Causality Engine** (`causality/`)
A propagation system that carries effects up and down the hierarchy with dampening and delay. Actions register as causal events; the engine resolves their consequences across scales over time, through durable queues whose accepted work survives interrupted delivery. Players and agents shape each other's experiences without necessarily meeting.

**Agents** (`agents/`)
A named cast of twelve deterministic FSM travelers with distinct personas, goals, and relationships to specific nodes and scales — their traversal and in-character banter run without model calls, and the configured voice model responds only when they are addressed directly (`/agent/voice`). Agents traverse the world, interact with nodes and each other, accumulate memory, keep one recorded commitment, and can be engaged in conversation. Some destabilize; some tend. Their behavior is driven by goals and shaped by world state.

**Persistence** (`persistence/`)
World state lives in a database. The multiverse exists between sessions. Interaction history, causal state, agent memory, participant ownership, stored puzzle content, delivery queues, community ideas, recorded speech ownership and reserved former names persist across 37 additive migrations. Multiple participants can be present simultaneously.

**Server** (`server/`)
Real-time API layer. WebSocket-based synchronization for multi-participant presence and player chat, broadcasting causal events to all connected clients. REST endpoints for world state, observation, puzzles, node speech, scale-native actions, the journal, the situation and the Ideas board. Serves the one React client at `/`, `/app` and `/map`, and the account pages `/identity`, `/journal` and `/privacy`.

**Interface** (`interface/`)
The terminal interaction layer. Spatial navigation, conversational `speak`, ambient observation, and embedded puzzles in a single REPL.

**Frontend** (`frontend/`, `static/`)
Vite builds the React client in `frontend/` into `static/app/`. Its world map uses D3 and its living scene uses a 2D canvas. Both views share the interaction panel and live multiplayer session. The map zooms out to the whole world. The client uses the shared static modules for navigation, senses, score and receipts. When no painted background is available the scene draws each scale's own form from the place's properties. AI-generated scene backgrounds are optional and off by default: on a hosted world they need the model policy's `images` route, which stores each picture beside the database; a local world without a policy can still use fal.ai (`fal-ai/fast-sdxl`).

**Puzzles** (`puzzles/`)
Embedded challenges that interact with the causal system. Solving a puzzle isn't just a local event — its resolution propagates. Puzzles are voiced by their containing nodes, ask the player to reason (deduction, strategy, hidden-method carvings, word and number play, and three small boards), and keep the question a node first served until it is renewed.

The [architecture overview](docs/architecture/overview.md) names every module.

---

## Interaction Modes

| Mode | Description |
|------|-------------|
| Conversational | Natural language exchange with nodes and agents |
| Spatial | Visual navigation through the hierarchy |
| Causal | Observing and triggering cross-scale effects |
| Active | Committing a scale-native action, then discovering what it set in motion |
| Ambient | Passive presence — watching the world evolve |

---

## What Makes This Different

Most games separate human players from AI. Most simulations exclude humans or treat them as inputs. Most interactive fiction is single-player and deterministic.

This is a **shared consciousness space** — always inhabited, always causal, where the distinction between player, agent, and world is part of the experience rather than a technical boundary to manage.

Human-to-human, human-to-agent, agent-to-human, agent-to-agent: all four interaction patterns occur naturally within the same environment, governed by the same world model and causal rules.

---

## Current State

*Matrix verified against code on 2026-10-03 (`main` at #109). On 2026-12-14 the names, migration count, image route, frontend and test rows were brought up to `main` at #211. On 2026-12-21 the puzzle figures, migration count, server routes and pages, discovery-and-return, frontend, entry and test rows were brought up to `main` at #236 (`f744fbd`); the other rows were not re-read. Merged on `main`; production is not deployed.*

| System | Status |
|--------|--------|
| World model (`multiverse/`) | Functional — named locations, variable branching, rich per-level properties across 11 scales. **One shared canonical launch world (ADR-007):** the hosted server serves curated seed 382 to every human and agent; arbitrary client seeds are rejected before they can birth a parallel persistent history. At birth every node is a pure function of (seed, path), then its stored row is authoritative; a depth-6 view is exactly the top of the same depth-11 materialized world. **Every node identity is readable and unique:** generator v3 gives every place a three-word name that is unique within the world, with its path served as a separate address ([ADR-041](docs/decisions/ADR-041-natural-unique-names.md)), every node has a synthesized `aspect`, and property fingerprints do not repeat across the 4,208-node launch world (guarded by tests and the executable launch census). Causal events durably change node substance via `multiverse/effects.py`, persisted as a property overlay and chronicled as deltas. **The hierarchy closes into a traversal-layer loop (ADR-008):** descending below any SubatomicParticle surfaces at the Multiverse root; ascending beyond the root lands at the world's one hinge particle — selected once by a seed-pure rule constrained to a fully unsealed lineage, pinned write-once in `world_meta`, and never re-selected by code. Containment stays a tree; causality does not wrap. A world that changes *shape* (renames, reparenting, births) is the Proposed ADR-029, not shipped |
| Agent traversal (`agents/`) | Functional — a named roster of twelve (`agents/roster.py`: *Tessera, Halden, Mirrorbird…*) over four persona archetypes (*tender · destabilizer · scholar · wanderer*), FSM traversal, self-preservation, interaction logging, causal event emission, persistent memory across runs (keyed by node NAME; the visit budget counts fresh ground), agent-to-agent encounters whose banter rotates deterministically before it repeats (`agents/banter.py`). **Agents obey the puzzle rules**: they attempt the node's actual engine puzzle at its current epoch with difficulty-weighted odds and can fail — no free solves, and an agent solve never counts as human progress. **M4 attention (ADR-022):** known places are separated from relevant revisits, work per heartbeat tick is bounded, and useful memory is retained, so inhabitants stay responsive after exploration saturates. One inhabitant keeps a recorded commitment in the first situation. Danger alerts propagate upward with dampening |
| Puzzle engine (`puzzles/`) | Functional — node-voiced generators for all 11 levels (`puzzles/generators.py`) deal **classics and originals that are worked out, not looked up**: tumbler codes with graded feedback, truth-and-lies witnesses, arrival orderings, measuring vessels, last-stone games, letter sums, riddles and scale rhymes, the Resonant Word (per-letter echoes), carvings whose method is implied rather than stated, the Single Thread, the Waking, and three boards (lamps, a sliding frame, turning channels) answered as a list of moves (`puzzles/classics.py`, `puzzles/originals.py`, `puzzles/boards.py`; `puzzles/judge.py` decides every answer). A sealed room asks a tumbler code of its own, so two sealed rooms never share a question. The lookup families (Keeper Witness, Ancestral Compass, lineage, bond, enfold) and the alphabet-shift cipher are retired; a retired question a place had already opened and nobody solved is succeeded by a new one without rewriting its stored row. Traversal is non-linear (drop in anywhere, move up or down), so **difficulty is a per-node property spread across the full 1–4 range at every scale — not a depth curve**. **The Causal Augury (ADR-010) teaches the world's dynamics**: 396 hash-elected nodes (9.41%, stable across renewal epochs) at Region and deeper serve prediction puzzles whose answers are the causal engine's own forecast (`causality/forecast.py`, pinned equivalent to the live bus) — count a rising cry's reach, name the scale where it dies, find where Fractal skies ring undimmed. The executable ecology gate (`scripts/puzzle_quality.py`) prevents the generic decode families from retaking the world: in seed 382 it finds 19 families and no retired one, decode families at 6.84%, no family above 9.41% (the Causal Augury, 396 places), prompts 99.38% unique and answers 53.33% unique (`python scripts/puzzle_quality.py --seed 382`, run 2026-12-21 at `f744fbd`). The gate measures variety, not whether players find the questions interesting. Puzzle definitions can store graduated hints. The server may return one after a miss, but the browser and CLI hide authored hints. Both still show the Resonant Word’s per-letter feedback. The server keeps answers out of the prompt, hints and current node properties. **First-use content is durable (ADR-024):** the definition and original observational evidence a node first serves are stored, `/puzzle` carries an `epoch`, `/puzzle/evidence` shows the pinned evidence, and an answer to a superseded question is refused (409) without consuming an attempt. Identity remains deterministic across full-tree and direct stored-node resolution, so co-op and renewal epochs agree. Static pools remain a fallback for unknown levels. |
| Causality engine (`causality/`) | Functional — bidirectional event propagation (up + down) from any origin with configurable per-hop dampening under each Universe's law profile (`causality/laws.py`); events broadcast to all WebSocket clients carrying their REAL propagated strength (hop distance included, ancestors measured truthfully); persisted `ripple_score` accumulates atomically (concurrent participants compound, not overwrite); strong events change node properties via `multiverse/effects.py` and the change survives rebuilds (`causality/wiring.py` is the one standard wiring every world-changing surface uses; the `GET /agent` simulation and the live `/observe` walk are deliberately unwired). **Consequences travel at world speed** (`causality/staging.py`): only the origin's immediate ring fires inside the triggering request — farther rings are staged in a durable queue (`causal_queue`) and drained by a pump thread, one ring per hop delay (default 12s, `NESTED_WORLDS_HOP_DELAY`), each arrival broadcast live as it lands. **Accepted work survives interrupted delivery (M1, ADR-019):** claim and application are fenced atomically (`causality/delivery.py`); process death, duplicate delivery, concurrent workers and restart recovery are tested, and every queue is inspectable with `python main.py work-report`. **Delayed choices compose (M2, ADR-020):** contribution, shared one-time and explicit no-op policies with saturation made explicit; `multiverse/delayed_v2.py` is the frozen interpreter for accepted work |
| Persistence (`persistence/`) | Functional — SQLite store (WAL, 37 additive migrations) for world identity, agent runs, puzzle results and stored first-use puzzle content, agent memory, node interaction history, world mutations, chronicled deltas, staged causal hops and the other delivery queues, participant ownership with journal notes/profile/home (ADR-024), request-ID receipts, the first situation (ADR-025), community ideas and promotions (ADR-026), expressive interventions (migration 0027), cost budgets, the scene-image cache, partial indexes that let a participant's recorded speech and credit be read by owner (migration 0035), a participant's reserved former names (migration 0036) and group registration invites (migration 0037). **The database is a continuous chronicle, not per-cohort scratch**: each new player (human or agent) builds on the traces of everyone before them — migrations are additive-only and the DB is never wiped between cohorts (policy in `docs/roadmap/phase-2-scale.md`). **State at any recorded moment is reconstructible (ADR-009/011):** born properties plus version-ordered stored deltas, with causal pressure and interaction wear folded through the same exact node-local cursor; effects code is never replayed. The chronicle is append-only: redaction (`python main.py redact`), double-gated pruning and disaster restore (`python main.py restore`) are the only sanctioned maintenance paths |
| Server (`server/`) | Functional — REST (`/health` `/worlds` `/world` `/node` `/agent` `/observe` `/puzzle` `/puzzle/evidence` `/history` `/chronicle` `/wayback` `/image` `/speak` `/puzzle/attempt` `/act` `/agent/voice` `/position` `/client-error` `/speech/history`, plus the sub-APIs `/interventions` `/interventions/commit`, `/me` `/profile` `/profile/save` `/profile/avatar` `/profile/name` `/profile/home` `/blocks` `/journal/data` `/journal/note`, `/participation`, `/community` `/reports`, `/analytics/config`, `/situation` `/situation/discover` `/situation/choose` `/situation/follow-up`, and `/ideas/{list,detail,search,submit,vote,withdraw}`), pages at `/` `/app` `/map` `/guide` `/register` `/identity` `/journal` `/privacy` `/ideas`, WebSocket multiplayer at `/ws`, co-op puzzle sessions, security headers + CSP, body/frame size caps. **Canonical-world boundary:** `NESTED_WORLDS_CANONICAL_SEED` governs every HTTP, SSE, WebSocket, position, and heartbeat path; missing seed selects it, a mismatch is rejected before lookup/birth, and stale alternate-world positions cannot redirect a player. **Node identity is server-derived**: `/speak`, `/image`, `/agent/voice`, `/wayback`, `/node` and every write route resolve the named node against that world (404 for forged names). **Player-reachable agent walks store nothing:** `GET /agent` (a simulation as Scout) and `/observe` (a live walk as Observer, streamed to its watcher, one walk at a time) write no chronicle row, ripple, overlay, agent run, memory or puzzle pin, and `/observe` broadcasts presence only; no browser client has used `/observe` since the original explorer was retired (#218), and the endpoint remains. **Authenticated acts carry retry IDs:** a replay returns the original committed receipt and a changed intent under the same ID is refused (ADR-024/028). WebSockets retain strict RFC 6455 framing and non-blocking per-player writer queues; agents remain addressable through persisted memory and node-scoped history |
| World heartbeat (`server/heartbeat.py`) | Functional — the canonical world runs unattended: a daemon loop (default every 180s, `NESTED_WORLDS_HEARTBEAT*` env) sends the roster on paced traversals that persist history/ripple/effects and broadcast live to the shared room, bounded by M4 attention, and a pump thread drains the four durable queues (staged causal hops, matured cosmic verbs, situation consequences, expressive work). It cannot fall back to an old alternate seed when the hosted boundary is active. FSM-driven — zero API spend |
| Discovery and return (`persistence/participants.py`, `persistence/situations.py`, `multiverse/situation.py`) | Functional in bounded form (ADR-024/025, #100–#101), with the scripted choice retired (#109) — participants own private notes, a home bookmark and a return recap (`/journal`), and an optionally published bio, goals and one of 16 avatars (`/identity`), separately from credentials, so `python main.py invite rotate` replaces a key without losing them; notes never enter prompts. **Since Round 6 (#229–#236):** a player can change their traveler name (`POST /profile/name`), unique against every current and former name, within four distinct names in total, with former names reserved for reuse and earlier chat and world entries keeping the name used then; `GET /speech/history` returns up to 20 recorded exchanges with one place or traveler to the participant who made them, across key rotation and without redacted turns; and `/journal#contributions` counts the participant's own solves and first lightings in this world, with no credit from names, ambient solves or incoming ripples ([discovery and return](docs/development/discovery-return.md)). The one authored situation (`python main.py situation --seed 382`, operator-only, never automatic) stays installable and readable: its clues and follow-up still resolve, but `/situation/choose` refuses new choices while retaining every existing receipt, and opening a situation is not beta onboarding. New play goes through Act. The M7 study follows pilot protocol 2 (`docs/evaluation/2026-09-12-pilot-protocol.md`, `scripts/pilot_report.py`), which keeps research measurement outside world canon. **Human pilot evidence (M7) is still pending** |
| Community Ideas (`persistence/ideas.py`, `server/ideas_api.py`, `server/idea_promotion.py`) | Functional (ADR-026, #102–#104) — invited players open `/ideas` from the account menu to submit, search and support ideas without a GitHub account; one support vote per member with undo; drafts survive failures; operators moderate (`python main.py ideas …`) and publish reviewed briefs to GitHub explicitly, with read-only recovery of an interrupted publication. No world, puzzle, chronicle or agent writes. Running on the staging twin, where **Share an idea**, reached from the account menu, is the testers' feedback route |
| CLI (`main.py`) | Functional — `world`, `agent`, `puzzles`, `play`, `serve`, `models`, `speak`, `history`, `backup`, `restore`, `redact`, read-only `work-report` (all delayed-work queues), `situation` (installs the authored situation once), `invite {mint,list,revoke,rotate,create,tokens,cancel}` and `ideas {list,show,decide,prepare,preview,publish,reconcile,record-link}`; `--seed` remains accepted for operator curation, deterministic evaluation, and isolated local development. To act in the hosted world's history, operators use its configured canonical seed. Player-facing browser clients cannot choose or create worlds |
| Node consciousness (`consciousness/`) | Functional — model-backed node voices with per-scale registers (`LEVEL_VOICES`) AND deep per-scale lore (`LEVEL_LORE`: diction, how each scale senses its neighbors, pressure behavior, exemplar exchanges) for all 11 levels. Memory has content: nodes hear what you said and remember what they answered, per-(node, speaker) transcripts make conversations multi-turn (keyed on the invite credential, so same-name strangers stay strangers), and accumulated causal pressure colors the voice. A fourth call site (`consciousness/interventions.py`) interprets a typed intention into enum-bounded steps and never predicts outcomes. The current integration requests prompt caching for both bibles; the local length guard is an estimate, and actual cache use must be verified from provider usage. Without configured credentials the world degrades in character: every scale has an authored fallback line and the intention path answers an authored quiet reply — never an HTTP 503 or SDK error. Provider and model defaults are replaceable implementation choices; see the configuration table and [selection policy](docs/decisions/ADR-034-provider-and-model-optionality.md) |
| Interface (`interface/`) | Functional — interactive terminal session (spatial, conversational, ambient) with the original scale-native verbs |
| Frontend (`frontend/`, `static/`) | Functional — one React client: the world map (`/`, and `/map` for old links) and the living scene (`/app`) share the server-owned world, one interaction panel and one live session; the original D3 explorer was retired on the owner's 2026-12-15 decision (#218). **The map and the scene share one navigation vocabulary** (`static/interface.js`, `static/navigation.js`): named enclosing/within/wrap passages, an eight-place temporary return trail, one identity block (scale, name, position, evolving description), and Speak \| Puzzle \| Act directly below it, with secondary detail through disclosure and interface styling derived from each place's material, atmosphere, terrain, geometry and retained traces. **Act (ADR-027/028):** four scale-native actions at each of eleven scales (44 real property transitions), optional ordered combinations and a typed intention; the attempt commits directly and the world's response is discovered as it settles (`static/interventions.js`, `static/intents.js` receipts that survive lost replies and reloads). **Replay History (ADR-011, `/wayback`)** scrubs or animates any node from birth through its recorded event steps, rendered by today's deterministic senses — historical state through present senses, explicitly not period playback; the archive creates no trace and never classifies one as human or agent. **Senses:** the state-driven scene (`static/sensory.js`) and eleven musical forms (`static/score.js`, generative since #214 over CC0 VSCO 2 CE recordings: each place has its own motif and its state shapes mode, pace and texture) are directed by each node's served senses; `static/nodeart.js` draws the per-scale fallback forms; four curated plates ship locally for the first situation's places (`docs/media/expressive-world.md`). Sound starts after a browser activation gesture; mute and volume sit beside the avatar in the page corner with the account menu (#226), and an explicit mute persists. When no painted background is available, the scene draws each scale's own form from the place's properties (#207); a generated background can replace it when images are enabled. If the canvas is unavailable, text and passages remain usable |
| Beta hardening (`server/guard.py`, `server/observability.py`) | Functional — per-user invite keys are the whole invite gate (`invite_keys` table; mint/list/revoke/rotate via `python main.py invite ...`; no shared key, so every gated session is a known, unique, named player — ADR-004 §7), **owner sanctions** (`python main.py sanction suspend`, `ban`, `lift` and `list`, migration 0029: a suspension for a set time or a ban, each with a required private reason and reversible by a lift; keyed to the participant, so while active every credential of that player gets the revoked-key 403 and an open socket closes with 1008 the same way as a revoked key's (at once on an admitted move or chat; otherwise it stops receiving the world within about 5 s, whether or not the client sends anything, and closes within about 1 s more, later only while a chat is being screened by the model provider), and afterwards the same key returns to the same journal; the invite gate never reopens and nothing enters the chronicle), **invite-gated self-service registration** (`invite create` mints a single-use token; the player picks their own unique name at `/register` and redemption atomically mints their play key — name taken → "choose another", token survives for the retry; `invite cancel` revokes a leaked link), **input moderation** (ADR-004 §2: two-tier screen on `/speak`, `/agent/voice`, WS chat, the player line of a reply, Ideas, published profile text, puzzle free text stored in the chronicle, and names at registration — a local filter blocks only unambiguous slurs and escalates anything fuzzy to one model classification; shared text is held when the screen cannot judge, with an authored line and no chronicle row, broadcast, or voice-budget charge; private notes, unpublished profile text, and an ungated WebSocket `?name=` stay unscreened; `NESTED_WORLDS_DISABLE_MODERATION=1` holds shared text), per-IP rate limiters for writes and reads plus an Ideas credential-failure limiter, model-provider concurrency semaphore (env-tunable, one per provider; a call waits for a slot at most its own timeout — 3 s for moderation — or `NESTED_WORLDS_<NAME>_SLOT_WAIT_SECONDS`, default 10 s, then answers with the authored silence a provider failure gets, or holds shared text, without calling the provider), daily voice and image call caps — both a global cap and a per-user (per-credential) sub-cap so one account can't drain the shared budget (all persisted), kill switches for AI / images, world-gen parameter bounds, optional Sentry, JSON access log, operator-visible voice outcomes (every quiet voice line logs `voice_fallback surface=... reason=...`, ERROR for failures; answered lines and every quiet reason except a store failure bump a daily counter; every logged `moderation_call` outcome, on any screened surface (chat, Ideas, profiles, names and puzzle text as well as the voice), bumps a daily screen counter too; `python main.py voice-health` reports both and exits 1 on a provider, screen (moderation classifier), busy (no provider slot within the wait) or configuration failure (model ids included), on a shared-text screen that could not judge (`error`, `busy`, `undecided`) on any surface, or on a failed `--probe`, or when moderation has no usable provider, or when a voice or image cap is not an integer or is negative (two valid caps that disagree are reported and pass), while limits and the kill switches are reported but pass, and store failures reach only the ERROR log and Sentry), online SQLite backup CLI |
| Browser entry | A fresh visit to `/` opens the world map, which zooms out to the whole world. Minted invites and completed registration open the living scene at `/app`. Both views share Speak, Puzzle, Act and Travelers. `/map` is the retired explorer's address and opens the same world map, so old links still work. Ambient observation remains in the terminal session; no browser view offers it. |
| Non-linear entry | Traversal is non-linear, so there is no fixed root start. A first-time player drops into the middle of the shared world (the situation's curated entry when one is installed); a returning player resumes their last canonical-world node across devices via their invite-key position. `localStorage` remains a same-browser cache; a stale node that does not exist in the hosted world falls back to a fresh drop-in. A deep link selects its arrival once; later reloads resume actual travel. Entry, passage-badge, and chronicle-rendering rules are canonical in `static/clientlogic.js` |
| Tests | 4,953 Python tests, 463 Vitest tests and 244 Playwright cases against the real server under the production CSP (`ENFOLDED_E2E=1`). They cover generator and stored-world continuity, agents, puzzle quality and secrecy, effects and staged causality, delivery recovery, persistence, Wayback, the wrap passage, voices and honesty answers, moderation, model policy and spend, the image route, participation and private chat, sanctions, backups, deployment contracts, HTTP/WebSocket conformance, names, recorded speech and credit, and the client's entry, map, Act, lock and traveler behavior. CI also builds the production frontend, rejects a stale committed bundle and smoke-tests the installed wheel. All three are collection counts on `main` at #236 (`f744fbd`), taken on 2026-12-21 with `pytest --collect-only`, `npx vitest list` and `npx playwright test --list`; they count cases, not passes. |

---

## Help shape Enfolded

Enfolded is being built in the open. Play together, share discoveries, help a
newcomer, report a problem, or tell us what made you curious, confused, or want
to return. You do not need to write code to contribute.

**Invited players:** use **Share an idea** on the in-game Ideas board (`/ideas`,
also in the account menu under your avatar). You can post feedback, questions and requests there,
support other players' ideas, and withdraw your own. No GitHub account is needed.

Anyone with a GitHub account can also
[share playtesting feedback or an idea](https://github.com/mark-weeks/hello-nested-worlds-adventure/issues/new?template=playtesting.yml)
or [report a bug](https://github.com/mark-weeks/hello-nested-worlds-adventure/issues/new?template=bug_report.yml).
The [contribution guide](CONTRIBUTING.md) covers the rest. A reviewed idea or
vote does not itself publish an issue or authorize implementation.

Maintainers use feedback to guide priorities, explain decisions, and invite
players to verify improvements. Coding agents support implementation; outside
PRs are welcome for work agreed with a maintainer in advance. Discuss the
problem and scope before investing in a patch.

## Setup

```bash
# Use the pinned runtimes, then install the locked Python and Node dependencies
nvm use
./setup.sh
source .venv/bin/activate

# Copy the environment template and fill in keys you need
cp .env.example .env
```

### Provider and model optionality

Enfolded's identity comes from its world, memory and interaction rules. Providers,
models and model versions are replaceable choices, selected on demonstrated
quality, capability, reliability and cost for each task. No vendor or model family
has a permanent preference. See [ADR-034](docs/decisions/ADR-034-provider-and-model-optionality.md)
and the [runtime guidance](docs/development/agent-runtime.md).

Today, text generation uses the adapter named by `NESTED_WORLDS_PROVIDER`,
unless a task sets `NESTED_WORLDS_NODE_PROVIDER`,
`NESTED_WORLDS_INHABITANT_PROVIDER`, `NESTED_WORLDS_INTENT_PROVIDER`, or
`NESTED_WORLDS_MODERATION_PROVIDER`. Unset means `anthropic`. Built-in names
are `anthropic` and `openai_compatible`. The second is available for
evaluation; no destination is approved for production, and no provider other
than the current default has been evaluated or approved (ADR-034). ADR-035
(Proposed) records that dialect and does not enable a destination. A blank
or unknown provider name on any task fails startup and does not fall
through. A hosted world also needs a [model policy](docs/development/model-policy.md) before any paid call: it names each route's destination, model, prices and daily dollar limits, and every route starts off. Optional image generation is the policy's `images` route on a hosted world (an OpenAI-compatible image endpoint); without a policy, a local world can use fal.ai. The Anthropic SDK is the
optional extra `enfolded[anthropic]`; importing Enfolded does not require
it, and `requirements.lock` still pins it for the production image.
`openai_compatible` declares no SDK. The listed model IDs are the anthropic
adapter's code defaults, not evidence that they remain the best available
choices or are available to every account. Another adapter supplies its own
defaults, and only for the tasks that use it. `openai_compatible` supplies
none, so a task routed to it needs an id of its own (or
`NESTED_WORLDS_MODEL` for node voice, inhabitant voice, and intention).
A task variable overrides the shared model for that task. The shared model
is an id, so it applies even when those tasks use different providers.
Moderation does not inherit the shared model. Startup refuses when a task
still has no id, instead of sending an anthropic id. Verify availability
and evaluate candidates before use. `python main.py models` prints, for
each task, the provider, where that provider came from, the resolved model,
and where that id came from, without a live call. Run it before a release
or `scripts/deploy.sh`. An unknown provider name, a missing SDK for a
task's provider, or a blank model setting fails startup. The moderation id
is checked even when `NESTED_WORLDS_DISABLE_MODERATION=1`. On the Anthropic
adapter, an id that does not name Claude fails startup unless
`ANTHROPIC_BASE_URL` is set; a Claude-shaped alias warns and still boots.
`openai_compatible` does not judge ids by vendor prefix. See the
[runtime guidance](docs/development/agent-runtime.md).
`python main.py models --probe` is the opt-in live check and is not part of
startup or CI. Without a credential it prints `skipped: provider not configured`
and exits 1. One unconfigured provider does not skip a configured provider's
probe. Voice and intention calls share one voice allowance. Mixing providers
does not open a second one. The neutral cap names are
`NESTED_WORLDS_VOICE_DAILY_CALLS` and `NESTED_WORLDS_IMAGE_DAILY_CALLS`.
The legacy `NESTED_WORLDS_ANTHROPIC_*` and `NESTED_WORLDS_FAL_*` names are
still accepted. Rows already stored under `anthropic` and `fal_ai` still
count. An older binary ignores the neutral names. Before rolling back,
copy each effective voice and image cap, global and per user, onto the
legacy variable. A neutral-only cap, or a higher leftover legacy value,
lets that binary admit calls this one already refused. The counters are
not reset. The commands are in the Fly runbook's same-schema rollback.

Environment variables (see `.env.example`):

| Variable | Required for | Default |
|----------|--------------|---------|
| `NESTED_WORLDS_PROVIDER` | Process-default text-provider adapter. Built-in names are `anthropic` and `openai_compatible`. The second is for evaluation; no destination is approved for production. An unknown or empty value fails startup and names this variable and the valid names. A task variable overrides it for that task only. | `anthropic` |
| `NESTED_WORLDS_NODE_PROVIDER` | Optional provider for node voice. Unset uses `NESTED_WORLDS_PROVIDER`. Blank, unknown, or unsafe fails startup and does not fall through. The task's default model id comes from this adapter only. | unset |
| `NESTED_WORLDS_INHABITANT_PROVIDER` | Optional provider for inhabitant voice. Same fallback and failure rules as the node provider. | unset |
| `NESTED_WORLDS_INTENT_PROVIDER` | Optional provider for intention interpretation. Same fallback and failure rules as the node provider. | unset |
| `NESTED_WORLDS_MODERATION_PROVIDER` | Optional provider for the moderation classify. Same fallback and failure rules as the node provider. Moderation's model id still does not inherit `NESTED_WORLDS_MODEL`. | unset |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` | API key or bearer token for the Anthropic adapter: node/agent voices, moderation and typed-intention interpretation. Install the `anthropic` extra first. SDK profile credentials are also recognized; see [runtime guidance](docs/development/agent-runtime.md). | — |
| `NESTED_WORLDS_CANONICAL_SEED` | The one shared world the hosted server serves (ADR-007); every HTTP, SSE, WebSocket, position and heartbeat path is bound to it. Set it empty, `off` or `none` only for explicit local multi-world curation. | `382` |
| `NESTED_WORLDS_MODEL` | Shared model id for node voice, inhabitant voice, and intention interpretation when a task does not set its own. A model id does not select a provider. It applies on whichever provider that task resolved, and a provider that rejects the id fails startup. The default cell is the anthropic adapter's fallback. `openai_compatible` has no fallback. | `claude-opus-4-8` on the anthropic adapter |
| `NESTED_WORLDS_NODE_MODEL` | Optional model id for node voice only. Unset uses `NESTED_WORLDS_MODEL`. Empty or whitespace fails startup | unset |
| `NESTED_WORLDS_INHABITANT_MODEL` | Optional model id for inhabitant voice only. Unset uses `NESTED_WORLDS_MODEL`. Empty or whitespace fails startup | unset |
| `NESTED_WORLDS_INTENT_MODEL` | Optional model id for intention interpretation only. Unset uses `NESTED_WORLDS_MODEL`. Empty or whitespace fails startup | unset |
| `FAL_KEY` | AI-generated scene backgrounds (`fal-ai/fast-sdxl`) on a local world with no model policy. Plays no part under a policy, where the `images` route governs ([image route](docs/development/model-policy.md#the-image-route)). | optional |
| `NESTED_WORLDS_DATA_DIR` | Directory that holds `.nested-worlds/worlds.db` and generated scene pictures. The image and `fly.toml` set `/data`, so operator commands in a `fly ssh console` session reach the served database. Unset uses the home directory. A relative value is refused. | unset |
| Invite gate (no env var) | Hosted beta: the gate is the per-user `invite_keys` table, not an env var — there is no shared key. Mint keys with `python main.py invite mint --name <player>`, or create a single-use self-service invite with `invite create` (the player picks their own unique name at `/register?invite=<token>`). `invite create --group '<name>' --max <people>` makes one such link for a whole group: it admits that many registrations, expires after 30 days unless `--days` says otherwise, and each person still gets their own key and name. Minting the first key or creating the first registration invite closes the gate for good (revoking every key does not reopen it, and a failed gate check counts as closed) so every HTTP and WebSocket request needs a valid `?key=...` or `X-Beta-Key`, and every gated session is a known, unique, named player. An open WebSocket is re-checked before every move or chat its rate limit admits, on any other complete frame (keepalives included) at most once every 2 s, and by the server's credential sweep once its last check is 5 s old, whether or not the client sends anything: a revoked or rotated key, a sanctioned player, or a keyless session once the gate closes, stops receiving room broadcasts within about 5 s (one sweep interval plus one database read), and is closed with status 1008 (without a close frame if the client has stopped reading) and leaves the room within about 1 s more. The one exception is a chat being screened by the model provider: nothing reaches that client meanwhile and the chat is refused afterwards, but its close and departure wait for the screening: at most 3 s for a provider slot (the classify's own timeout), then one classify attempt with no retries under that same 3 s (the slot wait does not count against it): an error reply, a 429 included, ends the screening at once, and a provider that never answers ends it after about 3 s (measured 3.07 s). The timeout applies to each network read rather than to the whole reply, so a provider that trickles its reply can take longer (the slot bound was decided under the owner's 2026-11-04 delegation). A frame must still finish arriving within 10 s of its first byte (status 1002 otherwise). Keys and registration tokens are stored hashed at rest (sha256): the plaintext credential appears once at mint/registration and cannot be recovered later — revoke and re-mint if lost (`invite list` / `invite tokens` show an 8-char hash prefix). Mint no keys for local dev. | open until the first key or invite |
| `NESTED_WORLDS_VOICE_DAILY_CALLS` | Hosted beta: global cap on voice calls per UTC day. Node voice, inhabitant voice, and intention share it, whichever text providers serve those tasks. Once exceeded, `/speak` and `/agent/voice` return a fallback string instead of calling the provider. `NESTED_WORLDS_ANTHROPIC_DAILY_CALLS` is still accepted. When both are set to different integers, the lower one is enforced and startup logs a warning instead of exiting. Unset the legacy secret when raising the cap. Charges stay on the `anthropic` row, so a schema-29 binary sees the same spend. | `500` |
| `NESTED_WORLDS_VOICE_DAILY_CALLS_PER_USER` | Hosted beta: per-credential daily voice-call cap on that shared allowance, so no single tester can consume the whole global budget and degrade the cohort. Enforced only when a request carries an invite credential. `NESTED_WORLDS_ANTHROPIC_DAILY_CALLS_PER_USER` is still accepted, with the same lower-cap rule. | `150` |
| `NESTED_WORLDS_IMAGE_DAILY_CALLS_PER_USER` | Hosted beta: per-credential daily image cap. `NESTED_WORLDS_FAL_DAILY_CALLS_PER_USER` is still accepted. Rows already stored under `fal_ai` still count. | `60` |
| `NESTED_WORLDS_ANTHROPIC_CONCURRENCY` | Max in-flight calls for the anthropic provider. Another provider uses `NESTED_WORLDS_<NAME>_CONCURRENCY` and does not share this limit. Unset uses 8. The name is unchanged. A call that finds every slot taken waits a bounded time (next row), then answers in fiction without calling the provider. | `8` |
| `NESTED_WORLDS_ANTHROPIC_SLOT_WAIT_SECONDS` | Longest wait for an in-flight slot under that limit when the call passes no timeout of its own (voice, inhabitant voice and intention). A call with its own timeout waits at most that: moderation's classify waits 3 s. When no slot opens the provider is not called: `/speak`, `/agent/voice` and intentions answer HTTP 200 and `ai: false` with the authored silence a provider failure gets (not the daily quiet line), shared text is held with the hold line, the charges already taken stand, and `voice-health` counts a `busy` failure. Another provider uses `NESTED_WORLDS_<NAME>_SLOT_WAIT_SECONDS`. Empty, non-numeric or non-finite uses 10; zero or negative answers busy at once when no slot is free. | `10` |
| `NESTED_WORLDS_ANTHROPIC_TIMEOUT_SECONDS` | Per-attempt timeout the anthropic adapter sends for a call that passes no timeout of its own (voice, inhabitant voice and intention): read, write and connection-pool waits use it, and connect stays the SDK's 5 s (less when the value is smaller). The SDK still retries such a call twice, so a provider that accepts the request and never answers ends it after about 3 minutes (3 × 60 s plus at most 1.5 s of backoff; at most about 5 minutes if the provider answers errors with a retry-after of up to 60 s), where the SDK's own 600 s made it about 30. The player then gets the authored silence and `voice-health` counts a `provider` failure. Read is the longest wait for the next bytes, so a reply that keeps arriving can take longer. Unlike `NESTED_WORLDS_OPENAI_COMPATIBLE_TIMEOUT_SECONDS` (one POST, no retries), this applies to each attempt. A call with its own timeout (moderation's 3 s classify, the 30 s of the opt-in `--probe` of `models` and `voice-health`) does not use it: that timeout allows one attempt with the SDK's retries off. A client built with its own timeout (the evaluation harness) keeps that. Read on every call; empty, non-numeric, non-finite, zero or negative uses 60, there is no lower limit (a value below a few seconds times out real replies, which then answer with the authored silence), and a value above `threading.TIMEOUT_MAX` (about 9.2 billion s on Linux) is capped there, as the slot wait is. | `60` |
| `NESTED_WORLDS_OPENAI_COMPATIBLE_BASE_URL` | Base URL for the evaluation adapter. `https`, or `http` on loopback. Required when that adapter is selected. Never logged. | unset |
| `NESTED_WORLDS_OPENAI_COMPATIBLE_API_KEY` | Bearer token for that adapter. Required except on loopback. A present value that is not ASCII, not printable, or contains whitespace leaves the adapter unconfigured on every host, including loopback. Never logged. Not read from `OPENAI_*` or `XAI_*`. | unset |
| `NESTED_WORLDS_OPENAI_COMPATIBLE_MAX_OUTPUT_PARAM` | Wire field for the caller's max output: `max_completion_tokens` or `max_tokens`. Any other value leaves the adapter unconfigured. The name does not contain `TOKEN`, so the startup report does not treat the value as a secret. | `max_completion_tokens` |
| `NESTED_WORLDS_OPENAI_COMPATIBLE_STRUCTURED_OUTPUTS` | Set to `1` to send strict `json_schema`. Unset, a task that needs a schema serves the authored fallback. | unset |
| `NESTED_WORLDS_OPENAI_COMPATIBLE_SEND_STORE_FALSE` | Set to `1` to send `"store": false`. Unset sends nothing. | unset |
| `NESTED_WORLDS_OPENAI_COMPATIBLE_REASONING_EFFORT` | Optional `none`, `minimal`, `low`, `medium`, or `high`. Unset sends nothing. Any other value leaves the adapter unconfigured. | unset |
| `NESTED_WORLDS_OPENAI_COMPATIBLE_TIMEOUT_SECONDS` | Wall-clock budget for one POST when the caller does not pass one. urllib's own timeout is a limit on one socket operation; this adapter does not pass the caller's number through as that. DNS lookup and individual TLS handshake bytes are not covered. Moderation still passes 3 seconds. | `60` |
| `NESTED_WORLDS_OPENAI_COMPATIBLE_CONCURRENCY` | Max in-flight calls for `openai_compatible`. Does not share the anthropic cap. | `8` |
| `NESTED_WORLDS_OPENAI_COMPATIBLE_SLOT_WAIT_SECONDS` | Longest wait for a free slot under that cap when the call passes no timeout of its own, the same rule as the anthropic setting (moderation still waits its 3 s). Does not share the anthropic setting. | `10` |
| `NESTED_WORLDS_IMAGE_DAILY_CALLS` | Hosted beta: cap image calls per UTC day. `NESTED_WORLDS_FAL_DAILY_CALLS` is still accepted. When both differ, the lower cap is enforced and startup logs a warning instead of exiting. Unset the legacy secret when raising the cap. Charges stay on the `fal_ai` row, so a schema-29 binary sees the same spend. | `200` |
| `NESTED_WORLDS_HEARTBEAT` | Set to `0` to disable the ambient world heartbeat (background agent life). | on |
| `NESTED_WORLDS_HEARTBEAT_INTERVAL` | Seconds between heartbeat ticks. Heartbeat agents are FSM-driven — no API spend. | `180` |
| `NESTED_WORLDS_HOP_DELAY` | Seconds a staged causal cascade waits between rings — how fast consequences travel across scales. `0` makes staged hops due immediately (they still run through the queue). | `12` |
| `NESTED_WORLDS_CAUSAL_PUMP` | Set to `0` to disable the pump thread that drains staged causal hops, matured verbs, situation consequences and expressive work (accepted work waits durably until a compatible pump runs again). | on |
| `NESTED_WORLDS_MATURATION_SCALE` | Multiplier on the cosmic-scale verb maturation clocks (Multiverse 1800s, Universe 900s, Galaxy 300s, Planetary System 120s). For tests and impatient operators; `0` makes every verb instant. | unset (×1) |
| `NESTED_WORLDS_RATE_LIMIT_PER_MIN` | Hosted beta: per-IP requests/minute on the write routes — `/speak`, `/agent/voice`, `/image`, `/puzzle/attempt`, `/act`, `/interventions/preview` (retained compatibility route, always 409), `/interventions/commit`, `/journal/note`, `/profile/save`, `/profile/avatar`, `/profile/name`, `/profile/home`, `/blocks`, `/reports`, `/participation`, `/situation/{discover,choose,follow-up}`, `/register`, `/client-error`. | `20` |
| `NESTED_WORLDS_RATE_LIMIT_GET_PER_MIN` | Hosted beta: per-IP API reads/minute, including `/puzzle/evidence`, `/speech/history` and future data routes by default. Static assets, `/health`, `/worlds`, `/position`, and the separately guarded `/ws` upgrade are exempt. | `120` |
| `NESTED_WORLDS_IDEAS_AUTH_FAILURES_PER_MIN` | Hosted beta: failed Ideas credential checks per 60-second window/IP. Excess failures return `429`; valid credentials remain usable. Process-local; authentication still runs first. See [Ideas limits](docs/development/community-ideas.md#review-corrections-and-operational-boundaries). | `120` |
| `NESTED_WORLDS_MAX_WS_CONNECTIONS` | Hosted beta: max concurrent WebSocket connections process-wide. Excess upgrades get `503`. | `128` |
| `NESTED_WORLDS_MAX_WS_PER_IP` | Hosted beta: max concurrent WebSocket connections per client IP. | `8` |
| `NESTED_WORLDS_HTTP_READ_TIMEOUT` | Seconds to finish reading an HTTP request line, headers, and body. A stalled or dribbling client is cut off instead of holding a thread. WebSocket sessions replace this with the existing 60s idle timer once the upgrade completes. Unset, non-numeric, non-finite, or non-positive values use the default. | `30` |
| `NESTED_WORLDS_HTTP_WRITE_TIMEOUT` | Seconds one response send may block when the client stops reading. A stall timer on each send, not a deadline for the whole body: a client that keeps accepting bytes continues, including a slow download of a large scene or tree. A client that never reads is dropped and its handler slot is freed. WebSocket sessions replace this with the same 60s idle timer after upgrade. Unset, non-numeric, non-finite, or non-positive values use the default. `/health` is not exempt from the handler cap: the refusal happens before the request is read. | `30` |
| `NESTED_WORLDS_MAX_HANDLER_THREADS` | Max threads inside HTTP requests and open WebSocket sessions. When full, new connections get `503` with `Retry-After: 2` and `{"error":"server busy"}` without waiting to read the request, including `/health`. The default sits above the WebSocket cap and the committed proxy connection hard limit, so those still shed first. Values below 1 or non-integers use the default. | `160` |
| `NESTED_WORLDS_DISABLE_AI` | Set to `1` to quiet `/speak` and `/agent/voice` without a redeploy: the quiet line on a local world, the moderation hold (`"held":true`) on a hosted world. A line that is only a sincere "are you human?" still gets its authored answer, after the local screen and without a chronicle row. On a hosted world it also holds Ideas and published profiles, which cannot be classified while it is on. | unset |
| `NESTED_WORLDS_DISABLE_IMAGES` | Set to `1` to disable `/image` without a redeploy. | unset |
| `NESTED_WORLDS_DISABLE_MODERATION` | Set to `1` to hold shared text without judging it (ADR-004 §2). The moderation model id is still checked at startup. Private notes, unpublished profile text, mechanical play, and local multi-world `play --name` continue. An unscreened local-mode name can still be `player_name` on chronicle rows in the shared database. `invite mint` refuses names until you pass `--unscreened`. | unset |
| `NESTED_WORLDS_MODERATION_MODEL` | Model for the moderation classify call (ambiguous inputs only on a local world; on a hosted world, every shared line on Speak, agent voice, Ideas and a published profile). Does not fall back to `NESTED_WORLDS_MODEL`. Empty or whitespace fails startup. On the anthropic adapter, a non-Claude id fails startup unless `ANTHROPIC_BASE_URL` is set; the default below is that adapter's. `openai_compatible` has no default and does not reject by vendor prefix. The id is resolved on the moderation task's provider. Checked even when moderation is disabled. | `claude-haiku-4-5` on the anthropic adapter; unset fails startup on `openai_compatible` |
| `NESTED_WORLDS_MODERATION_DAILY_CALLS` | Shared daily cap on classify calls — moderation's own budget line. When it is spent, text that still needs a classifier is held. A local clean line still publishes, except on a hosted world, where every shared line on Speak, agent voice, Ideas and a published profile needs the classifier and is held too. | `2000` |
| `NESTED_WORLDS_MODERATION_DAILY_CALLS_PER_USER` | Per-credential daily classify cap, checked before the shared moderation counter. On a hosted world every shared Speak, agent-voice, Ideas and published-profile line spends one (ADR-004 §2, item 30); O5 sets it to 120 as a deploy secret. Open when no credential is supplied. Starting value to measure. | `60` |
| `NESTED_WORLDS_MODERATION_ACTIONS_PER_USER` | Per-credential cap on moderation-triggering actions (a shared line, an idea, a published profile, a puzzle guess). A local block does not spend it. Exceeding it holds shared text. Open without a credential. Name checks do not use it. Starting value to measure. | `600` |
| `NESTED_WORLDS_MODEL_ACTIONS_PER_USER` | Per-credential cap on model-calling actions (voice, inhabitant voice, intention, and a moderation classify). Separate from `NESTED_WORLDS_ANTHROPIC_*` and the `anthropic` bucket. Starting value to measure. | `200` |
| `NESTED_WORLDS_MODERATION_BLOCK_EXTRA` / `..._WATCH_EXTRA` | Comma-separated hot extensions to the block / watch term lists — react to live abuse without a redeploy. | unset |
| `NESTED_WORLDS_TRUST_PROXY` | Set to `1` only when running behind a trusted reverse proxy. The rate limiter then reads the real client IP from a proxy-set header (never the spoofable left-most `X-Forwarded-For`). | unset |
| `NESTED_WORLDS_CLIENT_IP_HEADER` | Trusted client-IP header consulted when `TRUST_PROXY=1`. Falls back to the right-most `X-Forwarded-For` entry. | `Fly-Client-IP` |
| `NESTED_WORLDS_MUTATION_TTL_DAYS` | Days of `world_mutations` retention. **Continuity-violating** — the mutation log is the world's permanent chronicle and feeds the generative art, so this is ignored (with a warning) unless `NESTED_WORLDS_ALLOW_HISTORY_PRUNE=1` is also set. | unset |
| `NESTED_WORLDS_ALLOW_HISTORY_PRUNE` | Explicit confirmation flag for the above. Do not set it casually. | unset |
| `SENTRY_DSN` | Optional. `sentry-sdk` ships as a default dependency; set the DSN to forward unhandled handler exceptions to Sentry. | unset |
| `SENTRY_ENVIRONMENT` | Tag for the Sentry environment field. | `production` |
| `NESTED_WORLDS_POSTHOG_KEY` / `NESTED_WORLDS_POSTHOG_HOST` | Optional product analytics, meant for the staging twin. Set both, a PostHog project token (`phc_...`) and its https ingestion host, to send play events from the server and to let the `/app` client record sessions. With either one missing or malformed, nothing is sent and the page security policy is unchanged. See the [runbook](docs/infrastructure/fly-deployment.md#optional-product-analytics-on-staging). | unset |
| `ENFOLDED_GITHUB_TOKEN` | Operator-only: lets `python main.py ideas publish` open a GitHub issue from a reviewed Ideas brief. Never set it on the server; see the [Ideas operator guide](docs/development/community-ideas.md#explicit-github-promotion). | unset |

The browser frontend (`frontend/`) is a separate Vite project:

```bash
cd frontend
npm run dev    # dev server with hot reload
npm run build  # production bundle
```

## Running Locally

```bash
# Generate and explore the world hierarchy
python main.py world

# Run an agent traversal
python main.py agent --name Scout --danger-threshold 4

# Find and play puzzles (first 10 by default; 'skip' passes, Ctrl-D stops)
python main.py puzzles --limit 5

# Start an interactive session (spatial navigation + conversation + ambient)
python main.py play --name Ada    # give a name and the nodes remember you

# Start the REST API server (http://127.0.0.1:8080)
python main.py serve

# Speak to a node using the configured voice model (--name is required in the
# hosted world, as for play; local multi-world mode may leave it out)
python main.py speak --name Ada --node "Elder Reed Cosmos" --message "What secrets do you hold?"

# View saved worlds and agent run history
python main.py history

# Inspect due work, failures, and predecessor waits without changing the DB
python main.py work-report --seed 382
python main.py work-report --db /backups/worlds.db --seed 382 --json

# Snapshot the SQLite store (safe while the server is running)
python main.py backup --to /backups/worlds-$(date +%Y%m%d).db

# Manage per-user beta invite keys (rotate keeps the participant's notes and profile)
python main.py invite mint --name Alice --note "design partner"
python main.py invite create            # single-use self-service registration link
python main.py invite create --group "Marketing team" --max 10   # one link for a group, 30 days
python main.py invite list
python main.py invite rotate nw_...
python main.py invite revoke nw_...

# Suspend for a set time or ban, with a private reason; lift either (keeps the name and key, unlike revoke)
python main.py sanction suspend Alice --hours 24 --reason "spam in chat"
python main.py sanction ban Alice --reason "threats"
python main.py sanction list --all
python main.py sanction lift 3 --reason "appeal accepted"

# Open the one authored situation in a world (once; never automatic — use a disposable DB locally)
python main.py situation --seed 382

# Moderate and publish community ideas (see docs/development/community-ideas.md)
python main.py ideas list

# Restore from a backup or redact abusive content — the runbook's §7 is the procedure
# python main.py restore ...   python main.py redact ...
# Same-schema Fly rollback: scripts/deploy.sh --rollback <image>
# Incident playbook: docs/infrastructure/incident-response.md

# Operator/dev commands accept --seed INT; the hosted clients do not
python main.py world --seed 7 --depth 6

# Audit the unborn launch world's visible variety and puzzle ecology
python scripts/world_quality.py --seed 382
python scripts/puzzle_quality.py --seed 382
```

The four design-partner captures in `docs/pitch/assets/` were taken from the
original explorer on 2026-08-04. Their capture script went with the explorer
on 2026-12-15 and has not been rewritten for the React client.

For an isolated local review world with the four curated places, the sampled
score and the Act surface, run `.venv/bin/python scripts/preview_expressive_world.py`
(the printed link includes a disposable local invite; `--resume /path/to/preview.db`
keeps a saved review world). No model key is needed for labeled actions, images
or score. `node scripts/render_score_audition.mjs http://127.0.0.1:8201 /tmp/enfolded-audition`
writes six listening excerpts for each of the eleven scales (one place calm, in danger, damaged and
with an act landing, then two other calm places), with concealed scale labels for the calm set. Walkthrough and
acceptance evidence: [expressive world](docs/evaluation/2026-09-20-expressive-world.md),
[commit/discover](docs/evaluation/2026-09-20-commit-discover.md),
[UX and visual language](docs/evaluation/2026-09-21-ux-visual-language.md);
media provenance in [docs/media/expressive-world.md](docs/media/expressive-world.md).
None of this touches the production world or the invite destination.

## Running Tests

Start with [CONTRIBUTING.md](CONTRIBUTING.md) for the contribution process.
For coding agents, [AGENTS.md](AGENTS.md) owns the shared rules and task routing.
Start sessions in the Git checkout root or inside it so guidance can be discovered.
See [coding-agent setup and verification](docs/development/coding-agents.md) for
shared skill discovery, supported environments, and read-only behavior checks.

```bash
./scripts/check.sh

# Include the real-browser smoke tests after Playwright Chromium is installed
ENFOLDED_E2E=1 ./scripts/check.sh
```

---

## License

Enfolded's own code and documentation are licensed under the
[Apache License 2.0](LICENSE). Third-party components retain their original
terms; see [NOTICE](NOTICE) and [third-party notices](THIRD_PARTY_NOTICES.txt).
The [licensing decision](docs/decisions/ADR-023-community-and-licensing.md)
records the adoption and the earlier README's MIT label without claiming to
revoke previously granted rights.

## Author

**Mark Weeks** — [Enfolded page](https://mark-weeks.github.io/) · [markweeks.dev](https://markweeks.dev) · [multilogue.io](https://multilogue.io) · [enfolded.world](https://enfolded.world)
