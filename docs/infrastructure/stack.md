# Infrastructure Stack

The as-built stack, refreshed against `main` at #109 (2026-10-03); the image,
persistence, model and requirement rows were brought up to #211 on 2026-12-14.
The migration count was brought up to #236 on 2026-12-21.
It diverges
from the original ADRs in three places (FastAPI → stdlib `http.server`, Redis →
SQLite, Cloudflare R2 → fal.ai-hosted URL caching). See ADR-001 and ADR-002 for
the rationale and revisit triggers, and ADR-003 for the persistence contract.

| Layer | Service | Notes |
|-------|---------|-------|
| Browser frontend | React + Vite (`frontend/`, built into `static/app/`) | `/` opens the D3 world map. Invites open the 2D canvas scene at `/app`. Both views share one multiplayer session and interaction panel. |
| Original explorer | Retired 2026-12-15 (owner decision) | `/map` opens the React world map, which now zooms out to the whole world. The explorer's files are no longer shipped. |
| Shared client modules | `static/clientlogic.js`, `interface.js`, `navigation.js`, `intents.js`, `interventions.js`, `sensory.js`, `score.js` | Entry/affordance/chronicle rules, navigation vocabulary, request-ID receipts, the Act surface, deterministic senses and the sampled score, consumed by both clients. `nodeart.js` draws the fallback forms `sensory.js` uses |
| Local media | `static/media/` (four PNG plates, eleven VSCO 2 CE samples, manifests) | Ships in the wheel; no provider needed for the curated places or the score. Provenance in `docs/media/expressive-world.md` |
| Backend HTTP/WebSocket | Python stdlib `http.server` + `ThreadingMixIn` (`server/`) | Threaded, no external HTTP framework; security headers + CSP + body/frame caps; a 64-connection accept backlog, an HTTP read deadline, a response-write stall timeout, and a cap on handler threads (open WebSockets included); no reverse-DNS lookup at bind (#109); sub-API modules for interventions, participants, situations and Ideas |
| WebSocket protocol | Hand-rolled framing via `struct` (`server/protocol.py`) | Full RFC 6455 framing — masking enforcement, fragmentation reassembly, ping/pong, close handshake; conformance-tested against a real client |
| Multiplayer state | In-memory rooms (`server/rooms.py`) | Per-world presence, broadcast, chat, pooled co-op puzzle sessions |
| Background work | In-process daemon threads (`server/heartbeat.py`) | The world heartbeat (FSM agents, zero API spend) and the pump that drains staged causal hops, matured verbs, situation consequences and expressive work from durable SQLite queues |
| Image generation | Optional and off by default. Under a model policy: the `images` route, an OpenAI-compatible image endpoint (`consciousness/openai_images.py`, `server/scene_image_api.py`, #209). Without a policy, on a local world: fal.ai (`fal-ai/fast-sdxl`) via `urllib` | Replaces the drawn scene with a generated background. The policy route is priced in the same dollar ledger as text and has its own call ceilings; no SDK dependency |
| Image cache + storage | Policy route: JPEG files in `scene-images/` beside the database, served at `/media/generated/`, capped at 256 MiB and not in the database backup. fal path: provider URLs cached in SQLite (`persistence.cache_image`) | A place's picture is reused until its material state changes |
| Persistence | SQLite, WAL mode (`persistence/`, 36 additive migrations) | World identity (`world_nodes`, `world_meta`), chronicle and chronicled deltas, agent runs and memory, puzzle results and stored first-use puzzle content, invite keys and registration, participants/journal/profile, situations, Ideas, delivery queues, cost budgets, image cache |
| LLM | Anthropic (Claude) via the official SDK by default; `openai_compatible` Chat Completions by configuration (the staging twin runs it under a [model policy](../development/model-policy.md)) | Four call sites: node voice, agent voice, moderation classify and intention interpretation; prompt-cached bibles; authored fallbacks when no key or budget |
| Deployment | Fly.io, one VM, one persistent volume (`Dockerfile`, `fly.toml`, `scripts/deploy.sh`) | Runbook in `docs/infrastructure/fly-deployment.md`; deploys refuse to run over an unbacked chronicle. Same-schema rollback is `scripts/deploy.sh --rollback`. The disposable staging twin can be redeployed from `main` by manual dispatch of `.github/workflows/deploy-staging.yml`, which names no other app. Its token is meant to be scoped to `enfolded-staging` and held by a main-only `staging` environment; neither scope has been verified. Production deploys stay manual. Incidents: [incident-response.md](incident-response.md). Not yet deployed |
| Off-host backup | GitHub Actions schedule plus a private S3-compatible bucket (`.github/workflows/backup.yml`, `scripts/backup_gate.sh`, `scripts/backup_store.py`, `scripts/validate_backup.py`, `scripts/backup_health.py`). Cloudflare R2 is the store, recorded on 2026-11-20 (O7) | Every 30 minutes: online SQLite backup pulled off-host, integrity/schema-validated (failures are stored under a quarantine key and fail the run). Retention is 30 days, written in the workflow, and the newest validated object is still kept. The database is not published as a GitHub artifact. `backup_health.py` checks the newest validated object independently against ADR-005's one-hour bound. The job runs in the main-only `backup` environment and uploads nothing until that environment's bucket secrets and Fly token are set. The token can SSH to the named app and can add a WireGuard peer on that app's organization. Activation is gated by `ENFOLDED_BACKUP_REQUIRED`; continuous replication remains the first post-launch batch |
| Error reporting | Sentry (`sentry-sdk`, default dependency) | Active when `SENTRY_DSN` is set |
| Product analytics | Optional and off by default: PostHog (`server/product_analytics.py`, `frontend/src/analytics.js`). Server events go to PostHog's capture API over `urllib`, no SDK dependency; the browser SDK and its session recorder (`posthog-js`) are bundled in two chunks the app downloads only when analytics is on | Active when `NESTED_WORLDS_POSTHOG_KEY` and `NESTED_WORLDS_POSTHOG_HOST` are both set. Meant for the staging twin; see the [runbook](fly-deployment.md#optional-product-analytics-on-staging) |

Provider names in this inventory describe the implemented stack. They do not
establish a preferred vendor or model family. [ADR-034](../decisions/ADR-034-provider-and-model-optionality.md)
governs replacement decisions; a model environment override alone does not make
the current integration portable across providers.

## Runtime requirements

- Python 3.11 (pinned by `pyproject.toml`, `.python-version`, the Dockerfile and CI, for deterministic world birth; stdlib server, no external HTTP framework)
- Node 20.19 (pinned by `.nvmrc`, CI and the Dockerfile; only for building the React frontend, not required to run the server)
- A text-provider credential for live voices and intention interpretation: `ANTHROPIC_API_KEY` by default, or the `NESTED_WORLDS_OPENAI_COMPATIBLE_*` settings (the world degrades in character without one)
- A hosted world also needs a [model policy](../development/model-policy.md) before any paid call
- AI scene backgrounds are optional: the policy's `images` route, or `FAL_KEY` on a local world without a policy. Both clients render without them

## Migration triggers

See ADR-001 ("Revisit when…"), ADR-002 ("Revisit when…") and ADR-003 for the
conditions under which any layer of this stack should be replaced (concurrent
WebSocket scaling, multi-host deployment, fal.ai URL expiration, measured
SQLite contention). The phase-2 plan (`docs/roadmap/phase-2-scale.md`) lists
the observable signals that pull each one forward.
