# Architecture Overview

*Refreshed against `main` at #109 (2026-10-03); the server sub-API list was
brought up to #211 on 2026-12-14, and the generator version, migration count,
persistence modules, server routes and pages to #236 (`f744fbd`) on
2026-12-21. The system map is unchanged;
the component notes name the modules that exist today. The README's
"Current State" matrix carries the measured claims; this page says where the
code lives.*

## Vision

A shared persistent multiverse inhabited simultaneously by human players and AI agents. The world is always running, always causal, always inhabited. The distinction between player, agent, and world node is deliberately porous.

---

## System Map

```
┌──────────────────────────┐  ┌──────────────────────────┐
│        interface/        │  │        frontend/         │
│  terminal REPL · spatial │  │  React map and scene     │
│  conversation · ambient  │  │  passages · presence     │
└────────────┬─────────────┘  └────────────┬─────────────┘
             │                             │
             └──────────────┬──────────────┘
                            │
┌──────────────────────────▼──────────────────────────┐
│                      server/                         │
│          WebSocket · REST API · event stream         │
└────┬──────────────┬──────────────┬───────────────────┘
     │              │              │
┌────▼────┐  ┌──────▼──────┐  ┌───▼──────────┐
│ agents/ │  │consciousness│  │  causality/  │
│ FSM     │  │ node voice  │  │ propagation  │
│ personas│  │ Voice layer │  │ engine       │
└────┬────┘  └──────┬──────┘  └───┬──────────┘
     │              │              │
┌────▼──────────────▼──────────────▼──────────┐
│                 multiverse/                  │
│        SpatialNode tree · world model        │
└──────────────────────┬───────────────────────┘
                       │
┌──────────────────────▼───────────────────────┐
│                 persistence/                  │
│       world state · history · agent memory   │
└───────────────────────────────────────────────┘
```

The React client is the only browser client. It loads the static modules
listed under **Frontend**. The vanilla D3 explorer was retired on 2026-12-15.

---

## Components

### `multiverse/` — World Model
- **`node.py`** — `SpatialNode`: recursive data structure with id, name, level, children, properties; per-node interaction history lives in `persistence/` (`world_mutations`) and is read through `persistence.get_node_history`
- **`generator.py`** — birth-time PCG (generator v3, ADR-041: three-word names unique within the world with the path as a separate address, synthesized `aspect`, per-level property banks). Every new node is a pure function of (seed, path); the banks govern births only
- **`store.py`** — the materialized world (ADR-006): `birth_world` births each seed once (idempotent), serves stored prefix views, resolves path-encoded names in O(depth) via `resolve_node_by_name`, and owns `GENERATOR_VERSION`
- **`wrap.py`** — the wrap passage (ADR-008): descending below any particle surfaces at the root; ascending beyond the root lands on the one hinge particle, selected by a seed-pure rule and pinned write-once in `world_meta`
- **`effects.py`** — causal events change node substance (solves stabilize, alerts roughen, structural change degrades condition); deltas persist as a property overlay and are chronicled (ADR-009)
- **`chronicle.py`** — the two era display banks behind `/chronicle`; frozen until eras are materialized (ADR-006)
- **`history.py`** — evidence-bound narration of history rows (M3, ADR-021): original actions, traveling ripples and delayed outcomes read differently, actors stay untyped
- **`description.py`**, **`senses.py`** — read-only descriptions of current substance (including retained material traces) and the versioned sensory interpretation both clients render from
- **`verbs.py`** — the original eleven scale-native verbs, retained for existing actors and delayed work; cosmic-scale verbs mature on a slow clock (`NESTED_WORLDS_MATURATION_SCALE`)
- **`interventions_v1.py` / `interventions_v2.py` / `interventions_v3.py`** — frozen interpreters for accepted expressive work by version; v3 is the current commit-then-discover rule set (ADR-028). **`delayed_v2.py`** is the frozen M2 operation interpreter (ADR-020)
- **`situation.py`** — the authored first situation (ADR-025), deliberately not a generic quest engine; its scripted choice is retired from new play (#109), its clues and receipts remain readable
- **`quality.py`** — the executable launch census behind `scripts/world_quality.py`
- **`utils.py`** — tree helpers: `count_nodes`, `find_node`, `build_depth_map`, `build_distance_map`, `apply_ripple_scores`, `apply_property_overrides`

### `consciousness/` — Node Voice Layer
Model-backed persona system. The default provider is Anthropic; this is an implementation choice under [ADR-034](../decisions/ADR-034-provider-and-model-optionality.md), not a world contract. `openai_compatible` is a second built-in for evaluation and does not approve a destination (ADR-035, Proposed). Four text tasks call the selected provider: node voice, inhabitant voice, moderation classify, and intention interpretation. `runtime.model_for` resolves each task's model id; a model id does not select a provider.
- `LEVEL_VOICES` and `LEVEL_LORE` give places character notes and lore for all 11 levels. Travelers get their own `_TRAVELER_SCALES` field notes. Both fixed prompts carry cache markers. `cached_prefix_meets_minimum` and `warn_if_cache_ineffective` compare rough length estimates with adapter metadata. Unknown models report unknown eligibility. Actual cache use requires provider usage evidence.
- `speak(node, message, history, transcript, ripple_score, speaker)` — two system blocks (cached bible + dynamic node context) plus a real multi-turn message list from the per-(node, speaker) transcript
- `voice_agent(persona, agent_name, node, message, history)` — speaks AS an agent visiting a node, framed by its archetype and grounded in the node's real history
- `LEVEL_FALLBACKS` / `fallback_voice(node)` — the authored failure voice: when the API is unavailable, every scale answers with an in-register line of silence instead of an error (HTTP 200, `ai: false`)
- **`interventions.py`** — interprets a submitted intention into enum-bounded ordered steps; never predicts outcomes or writes patches
- The task-facing boundary in `consciousness/runtime.py` owns per-provider concurrency and normalized results; `consciousness/anthropic_provider.py` owns the default SDK, lazy client, credentials and wire format. `consciousness/openai_compat_provider.py` is the evaluation Chat Completions adapter and declares no SDK. Inbound text is sanitised. The moderation screen itself lives in `server/moderation.py` and `content_screen.py`

### `causality/` — Causal Engine
- `EventKind`, `CausalEvent`, `CausalityBus`, `emit(...)`, `propagate(origin, kind, dampening, direction)` — origin fires once, then cascades up and/or down with per-hop dampening until `MIN_STRENGTH`; each fire bumps the persisted `ripple_score` atomically
- **`laws.py`** — per-universe physics: each Universe's declared law profile routes its cascades
- **`staging.py`** — consequences travel at world speed: only the origin's immediate ring fires inside the request; farther rings are staged in the durable `causal_queue` and drained one ring per hop delay
- **`delivery.py`** — atomic claim/apply fences for staged producers (M1, ADR-019; M2, ADR-020), so accepted work survives process death, duplicate delivery and concurrent workers
- **`forecast.py`** — a pure, side-effect-free forecast of the engine's physics, used by the Causal Augury puzzle family (ADR-010) and pinned equivalent to the live bus
- **`wiring.py`** — the one standard bus wiring (record mutations + additive persisted ripple + material effects + chronicled deltas) used by the server, the heartbeat and the CLI

### `agents/` — AI Agent System
- **`agent.py`** — `Agent` dataclass with FSM traversal, self-preservation, interaction logging, persistent memory across runs, agent-to-agent encounters
- **`behaviors.py`** — `State` enum, `transition()`, behavioral predicates
- **`personas.py`** — four archetypes (*tender, destabilizer, scholar, wanderer*) with `for_name()` / `by_name()`; the archetype voice text lives in the consciousness agent bible
- **`roster.py`** — the named cast: twelve individuals with trait sheets (*Tessera, Halden, Mirrorbird, …*)
- **`banter.py`** — deterministic agent-to-agent conversation at zero API spend; openers, responses, closings and node observations rotate before they repeat
- Agents attempt puzzles under the engine's rules (difficulty-weighted, reproducible, can fail) and never claim human progress; memory is keyed by node name; M4 attention (ADR-022) separates known places from relevant revisits and bounds work per heartbeat tick

### `persistence/` — World State
SQLite-backed store, WAL mode, 36 additive migrations (`persistence/migrations/`, applied atomically per file).
- **`__init__.py`** — world identity (`world_nodes`, `world_meta` with write-once `pin_world_meta`), the append-only chronicle (`record_mutation`, `get_node_history`, `get_mutations`), chronicled deltas (`record_substance_change` / `record_substance_transition`) and the state-at-T fold (ADR-009/011), agent runs and memory, puzzle results, invite keys and registration tokens, cost budgets, image cache, online backup/restore, content-level redaction and double-gated pruning
- **`participants.py`** — participant identity separate from credentials (ADR-024): journal notes, published profile, home bookmark, credential rotation, the private count of a participant's own solves and first lightings, and name changes with reserved former names (migration 0036; [discovery and return](../development/discovery-return.md))
- **`speech.py`** — the read behind `GET /speech/history`: a participant's own recorded exchanges with one place or traveler, found by owner through the partial indexes of migration 0035, across key rotation and without redacted turns
- **`blocks.py`** — personal blocks of live speech and presence (migration 0030); **`community.py`**, **`community_deletions.py`** — the private chat log, reports and deletions (ADR-040, migration 0033); **`model_spend.py`** — dollar reservations under the model policy (ADR-039, migration 0032)
- **`participation.py`** — private acknowledgements of the configured temporary-world notice (migration 0031): participant identity, exact notice copy, revision and acceptance time. Rotation retains ownership; a changed notice requires fresh acknowledgement. This is operational data outside the chronicle.
- **`sanctions.py`** — owner suspensions and bans with a required private reason, and their lifts (migration 0029, insert-only, CLI only via `python main.py sanction`); while one is active, every credential of that participant is not live (`_UNSANCTIONED` in `lookup_invite_key` and `participants.identify`), and other players read their published profile as unavailable (`participants.profile`). No chronicle writes, and the invite gate never reads it
- **`puzzle_content.py`** (with `puzzles/instances.py`) — stored first-use puzzle definitions and their public observational evidence
- **`intents.py`** — request-ID receipts: a retry returns its committed response; a changed intent under the same ID is refused
- **`interventions.py`** — atomic expressive commitments and recoverable, versioned consequences (migration 0027)
- **`situations.py`** — bounded, atomic progression for the first shared situation (ADR-025); new scripted choices are refused, existing receipts and consequences stay recoverable
- **`ideas.py`** / **`ideas_cli.py`** — community Ideas storage and operator moderation commands (ADR-026); no world, puzzle, chronicle or agent writes. The HTTP handler screens a new draft after the duplicate-receipt check and before the insert; this module does not import the screen
- **`history.py`** — bounded, read-only provenance for narration (never searches by actor or time)
- **`recovery.py`** — read-only operator diagnostics behind `python main.py work-report`

### `server/` — API Layer
Threaded `http.server` with REST + WebSocket (HTTP/1.1 handshake), security headers (CSP, X-Frame-Options, …), POST/frame size caps. `/speak`, `/image`, `/agent/voice`, `/wayback`, `/node` and every write route resolve node identity server-side against the canonical world; every path sits behind `server.guard.world_seed` (ADR-007).
- **`handlers.py`** — HTTP dispatch and endpoint orchestration (the routing extraction into the sub-API pattern below is a standing commitment)
- **Sub-APIs:** `intervention_api.py` (`/interventions`, `/interventions/commit`), `participant_api.py` (`/me`, `/profile`, `/profile/save`, `/profile/avatar`, `/profile/name`, `/profile/home`, `/blocks`, `/journal/data`, `/journal/note`), `speech_api.py` (`/speech/history`), `analytics_api.py` (`/analytics/config`, with `product_analytics.py` sending optional PostHog events for the staging twin, off by default, #228), `situation_api.py` (`/situation`, `/situation/discover`, `/situation/choose`, `/situation/follow-up` — legacy continuity: `/situation/choose` refuses new choices while retaining existing receipts, #109), `ideas_api.py` (`/ideas/list`, `/ideas/detail`, `/ideas/search`, `/ideas/submit`, `/ideas/vote`, `/ideas/withdraw`), `idea_promotion.py` (operator publication with durable intent), `community_api.py` (`/community`, `/reports`: the community policy as served and private reports, ADR-040), `scene_image_api.py` (generated scene pictures under the model policy's `images` route, stored as files and served at `/media/generated/`, #209)
- **Temporary-world participation:** `participation.py` serves public `/participation` notice metadata and active-credential acknowledgements. With explicit `NESTED_WORLDS_TEST_WORLD=1`, HTTP dispatch and the WebSocket credential sweep require acceptance of the current complete notice. The shared browser entry gate handles both clients, including deployments that restart existing sockets. The mode is disabled by default and selects no production retention policy.
- **`guard.py`** — the invite gate, canonical-seed boundary, rate limiters, cost caps, kill switches; **`moderation.py`** — the two-tier input screen; shared text fails closed when it cannot be judged (ADR-004 §2); **`observability.py`** — JSON access log and Sentry
- **`heartbeat.py`** — the world runs unattended: a daemon loop sends the roster on paced traversals (FSM-driven, zero API spend) and a pump drains the four durable queues (staged causal hops, matured verbs, situation consequences, expressive work)
- **REST (core):** `/health`, `/worlds`, `/world`, `/node`, `/history`, `/chronicle`, `/wayback`, `/agent`, `/observe` (SSE), `/puzzle`, `/puzzle/evidence`, `/image`, `GET`/`POST /position`, plus `POST /speak`, `/puzzle/attempt`, `/act`, `/agent/voice`, `/register`, `/client-error`
- **WebSocket** (`/ws`): presence, player-to-player chat, broadcast of causal and delivery events, ping/keepalive — `websocket.py` (upgrade + loop), `protocol.py` (RFC 6455 framing), `rooms.py` (presence + co-op `PuzzleSession`)
- **`world_mechanics.py`** — constellations (each member reports the same current solves as its region or galaxy; only a local completion lights a set, and renewal lowers current progress without changing the first recorded lighting), particle entanglement, canonical node hydration; **`imageprompt.py`** — per-level prompt assembly + style-signature cache key; **`history.py`** — post-commit presentation that never invalidates accepted work
- **Pages and static:** `/` and `/app` (React bundle), `/map` (opens the same React bundle on its world map), `/guide`, `/register`, `/identity`, `/journal`, `/privacy`, `/ideas`, `/media/*`, the shared static modules, easter-egg routes under `/easter-egg/`

### `interface/` — Terminal Interaction Layer
Interactive terminal session (`run_session`) with three modes — spatial (`go`/`up`/`map`), conversational (`speak`), and ambient (`observe`) — plus inline puzzles and the original scale-native verbs. Each scale level renders in a distinct ANSI colour.

### `frontend/` — Browser Clients
- **`/` and `/app`** serve one React client (`frontend/src`, built by Vite into `static/app/`). A fresh visit to `/` opens its D3 map. Invitations and registration open the living scene at `/app`. Switching views preserves the place, interaction panel and WebSocket session.
- **`/map`** is the retired explorer's address. It serves the React client on its world map, so old links and bookmarks still open. No browser client uses `/observe` now; the endpoint remains.
- **Shared modules** (`static/`): `clientlogic.js` (entry, passage affordances, chronicle rendering), `interface.js` + `navigation.js` (identity block, Speak | Puzzle | Act, named passages, return trail), `intents.js` (request-ID receipts), `interventions.js` (the Act surface), `sensory.js` (deterministic scene from served senses), `score.js` (eleven generative musical forms over sampled instruments). `nodeart.js` draws the per-scale fallback forms `sensory.js` uses. Curated plates and samples live in `static/media/`

### `puzzles/` — Embedded Challenges
- **`types.py`** — `Puzzle` dataclass (kind, attempts, hints, result)
- **`engine.py`** — `PuzzleEngine` (attach, collect, run); puzzles live in the engine keyed by node name, never in `node.properties`
- **`generators.py`** — per-node generation for all 11 scales: weighted selection among the reasoning families (`classics.py`: tumbler codes, witnesses, arrivals, measures, last stone, letter sums; `originals.py`: the Single Thread, the Waking, riddles and scale rhymes; the Resonant Word, hidden-method carvings and number patterns here), the three boards (`boards.py`: lamps, sliding frame, turning channels), the Causal Augury prediction family (ADR-010), and a small share of anagrams. `node_difficulty` draws each node's 1–4 rating from its identity, never from depth
- **`judge.py`** — the one place an answer is decided: typed words, sets, orderings, board move lists replayed on the public board, and the Resonant Word's per-letter feedback
- **`gates.py`** — sealed passages (the LOCK puzzle's fiction made mechanical); a seal never traps someone already inside
- **`instances.py`** — durable first-use puzzle content: the definition a node first served is stored with its public evidence and an `epoch`; pure generators still describe future instances. An unsolved stored question from a retired family is succeeded by a current one at read time; its row is not rewritten
- **`quality.py`** — the executable ecology census behind `scripts/puzzle_quality.py`; **`data.py`** — static fallback pools for unknown levels
- The server validates attempts so the answer never leaves the server; superseded questions are refused without consuming an attempt

---

## Interaction Patterns

All four patterns occur naturally within the same world model:

| Pattern | Mechanism |
|---------|-----------|
| Human → Human | Shared world state, cross-scale causality, pooled puzzle sessions, chat |
| Human → Agent | Direct conversation (`/agent/voice`), shared traversal space |
| Agent → Human | Causal effects, node voice encounters, a kept commitment |
| Agent → Agent | Shared traversal, deterministic banter, goal conflict/cooperation |

---

## Data Flow

```
Participant (human or agent) enters world
        │
        ▼
Navigate hierarchy (spatial / conversational / ambient)
        │
        ├──► Interact with node ──► consciousness/ ──► in-character model response
        │
        ├──► Act on the place ──► persistence/interventions ──► commit now, discover as it settles
        │
        ├──► Trigger action ──► causality/ ──► propagate effects across scales, ring by ring
        │
        ├──► Encounter agent ──► agents/ ──► deterministic in-character banter (model-voiced only via /agent/voice)
        │
        └──► All state changes ──► persistence/ ──► append-only chronicle; the world evolves for all participants
```
