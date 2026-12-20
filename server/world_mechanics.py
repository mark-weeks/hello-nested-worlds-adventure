"""World mechanics used by HTTP, co-op, and real-time server surfaces.

Keeping these rules outside request dispatch makes constellation completion,
particle entanglement, and canonical node hydration independently readable and
testable without changing their public behavior.
"""
from __future__ import annotations

import persistence
from causality import ORIGIN_STRENGTH, CausalityBus, EventKind
from causality.staging import stage_cascade
from causality.wiring import wire_world_handlers
from multiverse import naming, store
from multiverse.node import SpatialNode
from multiverse.utils import apply_property_patch
from puzzles.instances import get_puzzle, peek_puzzle
from server.rooms import broadcast


CONSTELLATION_LEVELS = {"Galaxy": "systems", "Region": "rooms"}


def _constellation(seed: int, container: SpatialNode) -> dict:
    """Only each child's current solve credit. Never pin a sibling's question."""
    members = []
    epochs = persistence.count_rearms_by_node(seed, [child.name for child in container.children])
    for child in container.children:
        puzzle = peek_puzzle(seed, child, epochs.get(child.name, 0))
        solve = persistence.get_puzzle_solve(seed, child.name, puzzle.name)
        solver = solve["solver"] if solve else None
        members.append({"node": child.name, "solved": bool(solve),
                        "solver": None if solver == "anonymous" else solver})
    # The first lighting outlives a renewal. Today's solvers may be
    # different, so never infer that historical credit from current names.
    completion = persistence.constellation_completion(seed, container.name)
    return {"node": container.name, "of": CONSTELLATION_LEVELS[container.level],
            "members": members, "total": len(members),
            "solved": sum(m["solved"] for m in members),
            "complete": bool(completion),
            "completed_at": None, "completed_by": None, **(completion or {})}


def constellation_progress(seed: int, container: SpatialNode) -> tuple[int, int]:
    """Return (children with a human solve for the current puzzle, total)."""
    progress = _constellation(seed, container)
    return progress["solved"], progress["total"]


def constellation_fields(seed: int, target: SpatialNode, *, parent_progress: dict | None = None) -> dict:
    """Name both fields from the tree. Reuse a solve's atomic parent snapshot."""
    fields = {}
    if target.level in CONSTELLATION_LEVELS and target.children:
        fields["constellation"] = _constellation(seed, target)
    if target.parent and target.parent.level in CONSTELLATION_LEVELS:
        fields["parent_constellation"] = parent_progress or _constellation(seed, target.parent)
    return fields


def check_constellation(
    seed: int,
    room,
    container: SpatialNode | None,
    solver: str | None,
    actor_identity: str | None,
    notifications: list | None = None,
) -> dict | None:
    """Light once and return the same progress snapshot used to decide."""
    messages = [] if notifications is None else notifications
    with room.lock, persistence.transaction():
        if container is None or container.level not in CONSTELLATION_LEVELS:
            return
        if not container.children:
            return
        progress = _constellation(seed, container)
        total = progress["total"]
        if progress["complete"] or progress["solved"] < total:
            return progress
        display = solver if solver != "anonymous" else None
        word = CONSTELLATION_LEVELS[container.level]
        # One atomic write (ADR-009): the CONSTELLATION_COMPLETE row now carries
        # its {"constellated": true} delta and commits together with the overlay
        # change, stamped with the origin event's strength (the bus below is
        # wired record=False, so this row is the event's only trace).
        persistence.record_substance_change(
            seed,
            container.name,
            "CONSTELLATION_COMPLETE",
            display,
            {"children": total, "of": word},
            {"constellated": True},
            strength=ORIGIN_STRENGTH,
            actor_identity=actor_identity,
        )
        source = persistence.latest_event_id()
        progress.update(complete=True, **persistence.constellation_completion(seed, container.name))
        bus = wire_world_handlers(CausalityBus(), seed, record=False)
        bus.emit(container, EventKind.CONSTELLATION_COMPLETE, {"by": display})
        stage_cascade(
            seed,
            container,
            EventKind.CONSTELLATION_COMPLETE,
            {"by": display},
            source_event_id=source,
        )
        messages.append(
            {
                "type": "constellation_complete",
                "node": container.name,
                "level": container.level,
                "by": display,
                "children": total,
                "of": word,
            },
        )
    if notifications is None:
        for message in messages:
            broadcast(room, message)
    return progress


def entangled_twin(node: SpatialNode) -> SpatialNode | None:
    """Return the structurally paired live-entangled particle, if any."""
    if node.level != "SubatomicParticle" or node.parent is None:
        return None
    # The pairing is by position: a particle's ordinal is the last step of
    # its address (ADR-041 D3), never a reading of its name.
    address = naming.node_address(node)
    if not address:
        return None
    ordinal = int(address[-1])
    twin_address = address[:-1] + str(
        ordinal + 1 if ordinal % 2 == 1 else ordinal - 1
    )
    twin = next(
        (
            child
            for child in node.parent.children
            if naming.node_address(child) == twin_address
        ),
        None,
    )
    if twin is None:
        return None
    tendencies = (node.properties.get("tendency"), twin.properties.get("tendency"))
    return twin if "entangled" in tendencies else None


def resolve_entangled_twin(
    seed: int,
    room,
    twin: SpatialNode,
    origin_name: str,
    solver: str | None,
    contributors: list,
    actor_identity: str | None,
    notifications: list | None = None,
) -> None:
    """Resolve an unsolved twin alongside its entangled partner."""
    messages = [] if notifications is None else notifications
    with room.lock, persistence.transaction():
        epoch = persistence.count_node_mutations(seed, twin.name, "PUZZLE_REARM")
        twin_puzzle = get_puzzle(seed, twin, epoch)
        if persistence.get_puzzle_solve(seed, twin.name, twin_puzzle.name):
            return
        display = solver if solver != "anonymous" else None
        persistence.record_mutation(
            seed,
            twin.name,
            "PUZZLE_SOLVED",
            display,
            {
                "puzzle": twin_puzzle.name,
                "contributors": contributors,
                "entangled_with": origin_name,
            },
            actor_identity=actor_identity,
        )
        # Drop the derived session; the next lookup hydrates the committed solve.
        with room.lock:
            room.puzzle_sessions.pop(twin.name, None)
        messages.append(
            {
                "type": "puzzle_solved",
                "node": twin.name,
                "puzzle": twin_puzzle.name,
                "solver": solver,
                "contributors": contributors,
                "entangled_with": origin_name,
            },
        )
    if notifications is None:
        for message in messages:
            broadcast(room, message)


def node_addresses(seed, names) -> dict[str, str]:
    """Stored name -> address (digits form) for the names this world holds.

    For payloads that name places a client may jump to: the address travels
    beside the name, because a position is never read out of a name
    (ADR-041 D3). The distinct names are read on one connection; a name the
    world was not born with is left out. The mapping keeps the order the
    names were given in. Reads only: an unborn world is not born here.
    """
    if not isinstance(seed, int) or isinstance(seed, bool):
        return {}
    wanted = [name for name in dict.fromkeys(names)
              if name and isinstance(name, str)]
    rows = persistence.get_world_node_addresses(seed, wanted)
    return {name: naming.digits_of(rows[name][0]) for name in wanted if name in rows}


def resolve_node(seed: int, node_name: str) -> SpatialNode | None:
    """Resolve and hydrate a client-named node from the authoritative store."""
    if not node_name:
        return None
    node = store.resolve_node_by_name(seed, node_name)
    if node is None:
        return None
    node.ripple_score = persistence.get_ripple_score(seed, node.name)
    overlay = persistence.load_node_property_override(seed, node.name)
    if overlay:
        node.properties = apply_property_patch(node.properties, overlay)
    return node


def served_children(seed: int, node: SpatialNode) -> list[SpatialNode]:
    """The places born directly inside `node`, with their current property overlays.

    For a node resolved with its ancestor chain, which carries no children.
    A child changed since birth is returned as it is served now, not as born.
    """
    children = store.children_of(seed, node)
    if not children:
        return []
    overlays = persistence.load_node_property_overrides(seed, [c.name for c in children])
    for child in children:
        overlay = overlays.get(child.name)
        if overlay:
            child.properties = apply_property_patch(child.properties, overlay)
    return children
