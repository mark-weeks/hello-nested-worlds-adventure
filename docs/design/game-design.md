# Game Design Document — Enfolded: Nested World Adventure

Interface and art direction: [Visual language](visual-language.md) and [beta scene-art strategy](beta-scene-art.md). These distinguish the owner’s interaction principles from proposed restyling and production work.

**Action design (2026-09-20 correction, implemented in #106):** Players commit to
attempted actions and discover consequences as they unfold. Ambiguous intentions
are clarified without revealing future outcomes; clear actions need no preview.
Other players and changing conditions can affect results. The earlier
preview-based browser flow and its forecast endpoint were removed in #106; see
[the interaction guidance](visual-language.md#intention-and-recognition).

**2026-09-20 correction (merged in #105–#107):** The owner rejected the duplicated
universal composer, forced delegation, gallery controller and similar soundscapes.
[ADR-028](../decisions/ADR-028-scale-native-autonomy.md) replaces them with one Act
tab, 44 scale-native actions that may be combined, independent player agency, and
eleven musical forms. Conditions and consequences appear on demand. The existing
cinematic renderer remains shared across connected places. Earlier accepted work
and history are retained. Artistic acceptance and live-model quality remain unverified.

---

## Product direction and implementation status

The next milestone is a compelling discovery-and-return experience in the same
shared world, with a private journal and a separate public identity. The
[delivery plan](../roadmap/discovery-and-return.md) sequences that work and
records the distinction between owner-endorsed direction, proposed contracts, and
candidate extensions. ADR-012 through ADR-018 cover discovery, continuity,
identity, referential puzzles, optional spoken interaction, and multidimensional
contribution leaderboards, plus a proposed collection and assembly direction.

The mechanics below describe the existing implementation unless labeled planned.
The dated implementation notes above distinguish completed local behavior from planned extensions.

## Core Interaction Model

The scene client (`/app`) presents the current place with local generative art,
optional generated imagery, and clickable passages. The explorer (`/`) is the map
view and remains the invite destination under ADR-005; its 2026-09-12 revision
makes `/app` the primary development surface. Both access the same world; neither
has character movement within a node. Since #107 both clients share one
navigation vocabulary (named enclosing/within/wrap passages, an eight-place return
trail, one identity block, Speak | Puzzle | Act directly below it).

Under [ADR-012](../decisions/ADR-012-discovery-and-return.md) and that ADR-005
revision, the next experience is developed primarily in the scene client: the
first situation, journal and Act surface landed there in #100–#107. Promote it
to the default only after the specified device/accessibility checks and an
explicit ADR-005 update (decision D7 of the 2026-10-03 assessment proposes
exactly that). Curated entry must reflect current shared state, preserve per-node
difficulty, and leave players free to explore, converse, or observe.

---

## Scale-Native Verbs

Both browser clients extend the existing Act tab. A player chooses an action,
forms an ordered combination, or types an intention; the attempt commits directly
and the world's response is discovered as it settles. Only a materially ambiguous
intention is clarified first, and nothing forecasts outcomes. The choices have
different purposes and vary with current conditions. Nothing is selected by
default. The guide lists the current vocabulary:

| Scale | Actions |
|---|---|
| Multiverse | attune, shear, quicken, linger |
| Universe | calibrate, condense, rarefy, modulate |
| Galaxy | kindle, scatter, spiral, accelerate |
| Planetary System | align, incline, gather, disperse |
| Planet | seed, rewild, hasten, slow |
| Region | ward, cultivate, overgrow, channel |
| Room | inscribe, illuminate, shade, ventilate |
| Object | mend, engrave, fracture, polish |
| Molecule | catalyze, cleave, fold, branch |
| Atom | excite, relax, ionize, neutralize |
| SubatomicParticle | observe, superpose, flip, dephase |

These actions change material properties, not another player's decisions or
consent. The server enforces scale, current state, participant identity and receipt
ownership. Opposing goals can change the same material; composition is ordered.
The original eleven transitions and legacy `/act`/CLI remain compatible with old
actors and delayed work. Current browser commitments use version 3 (commit, then
discover; `multiverse/interventions_v3.py`) under ADR-028; accepted v1 and v2 work
keeps its own frozen interpreter.
New creative purposes should extend physical semantics through the same surface,
not multiply control panels. A finite current vocabulary is not a world covenant.

---

## Node Hierarchy

The full hierarchy has eleven scales; this is an illustrative aesthetic excerpt.

```
Cosmic / Multiverse  →  abstract, luminous, vast
  Galaxy             →  dreamy, soft light, deep color
    Region           →  painterly, atmospheric, grounded
      Room           →  style varies by node properties (see style matrix)
        Object       →  hyper-detailed, intimate, close
```

---

## Adaptive Style System

Node visual style is programmatically determined by a property matrix. Style drifts over time with node state — it does not snap. This drift is a feature, not a bug.

| Property | Style Signal |
|----------|-------------|
| High conflict history | Noir, chiaroscuro, shadow-heavy |
| Heavy AI agent activity | Surreal, geometry-distorted |
| Player cooperation | Warm, impressionist, layered |
| Pristine / undiscovered | Quiet, undisturbed, no trace of visitors (the place's own properties still set its look) |
| Corrupted / destructive | Glitch art, dark expressionist |
| Puzzle node | Escher-like, geometric, op art |
| High ripple weight | Psychedelic, saturated, unstable |

> **Implementation status.** Wired in `server/imageprompt.py`. All seven matrix rows are live (heavy AI agent activity, conflict history, cooperation, pristine, corrupted, puzzle, high ripple weight). The high-ripple row reads the PERSISTED `ripple_score` (`node_runtime_state`, incremented atomically on every causal fire and rehydrated onto the tree at each rebuild). Per-level baselines (`HIERARCHY_STYLES`) cover all 11 scales, and the cache key folds in a style signature so visuals refresh whenever the modifier set flips — not only when raw history count crosses a 5-event bucket. Beyond style, causal events now change node substance directly (`multiverse/effects.py`): puzzle solves stabilize and calm danger, danger alerts roughen it, structural change degrades condition — persisted as a property overlay and visible to every participant.

---

## Multiplayer Model

- Players explore independently — the experience does not depend on other players being online
- **Cooperative puzzle solving** is wired in via shared puzzle sessions (`server/rooms.py::PuzzleSession`): every `/puzzle/attempt` against the same `(seed, node)` pools attempts and contributors across all players in the room. The attempt counter advances for the room (not per-player); once any one player guesses correctly, the puzzle is marked solved for everyone present and the broadcast carries the solver plus the full contributor list. Visual presence trails and goal-sharing UI remain Phase 2.
- All four interaction patterns are supported: human:human, human:AI, AI:human, AI:AI
- Player and agent presence is visually represented in scenes (markers, figures, trails)
- Actions by any player or agent ripple through the multiverse with a dampening effect stored in node history

---

## World Persistence

- Nodes persist but evolve over time based on interaction history
- Ripple effects from actions at one node propagate to connected nodes with dampening
- The canonical world is finite and materialized at birth; born identities stay fixed. Ongoing substance uses recorded overlays. The traversal loop closes the hierarchy without creating new geography. The first authored situation and versioned active content shipped in bounded form (ADR-024/025, #100); the broader grammar remains ADR-013, with ADR-029 a Proposed draft for a world that changes shape.
- Players can return to previously visited nodes; those nodes may look different

---

## Solving the Myst Problem (Discoverability)

The original Myst suffered from unclear navigation and opaque objectives. Four design responses:

1. **Presence trails** — recent player and agent paths are subtly visible in scenes. *Implemented (in-scene v1)*: each player at the current node renders as a colored marker with a name tag (palette is hashed from the name so the same person looks the same across sessions). Agent activity surfaces as causal ripples in the scene the moment an event fires there.
2. **Agent visibility** — AI agents appear as visible presences in scenes, signaling activity worth investigating. *Implemented (in-scene v1)*: when two agents meet at the current node, the scene briefly shows a converging-glyph encounter mark. Persistent in-scene agent figures (between events) remain Phase 2.
3. **Node memory** — fragments of prior player interactions surface in the text panel and create narrative pull. *Implemented* — the broader `record_mutation` coverage feeds `consciousness.speak()` via `get_node_history`.
4. **Hotspot affordance** — interactive elements have a consistent subtle visual treatment (parallax depth, material quality) that players learn to read over time. *Implemented (in-scene v1)*: each hotspot in `frontend/src/components/SceneView.jsx` renders as a layered plate — soft cast shadow underneath, dark surface, single-pixel top-edge highlight (suggesting light from above), and an outlined border that brightens on hover while the shadow tightens, reading as a gentle press. The treatment is shared across every child level so the affordance generalizes.


## Planned capabilities and collection proposal

- [ADR-014](../decisions/ADR-014-player-identity-and-journal.md): private journal
  plus selective public bio/goals, home bookmark, and chosen avatar. The bounded
  M6 path (private notes, published bio/goals, preset avatar, home bookmark,
  `/journal`) shipped in #100 under ADR-024. Badges, dynamic disposition meters,
  avatar creation/upload, and guilds remain staged candidates. Proposed opposing tendencies remain separate from achievement;
  mixed evidence and unknown disposition must not be presented as equivalent.
- [ADR-015](../decisions/ADR-015-referential-puzzles.md): occasional relevant
  fictional/nonfictional references, initially optional, with verified sources,
  explicit answers, and preserved puzzle ecology and active-instance identity.
- [ADR-016](../decisions/ADR-016-optional-spoken-interaction.md): optional speech
  input and playback alongside complete text interaction. Current generated
  character text and ambient sound are not yet this speech capability.
- [ADR-017](../decisions/ADR-017-multidimensional-leaderboards.md): separate
  contribution standings with comparable scoring opportunities for humans and
  eligible agents. Stewardship and Disruption are the first proposed
  pair, after meaningful opposing goals and their evidence exist. Cooperation
  can serve either goal; no alignment-extremity score, flat engagement total,
  or credit for simulated agent puzzle solves.
- [ADR-018](../decisions/ADR-018-collectibles-and-inventory.md): proposed keepsakes,
  components from different scales, and assembled artifacts with useful abilities.
  Review one small assembly within the first mystery before adding inventory to
  its scope. Travel abilities need a distinct benefit beyond existing jumps and
  explicit movement rules; a broader crafting economy remains deferred.
