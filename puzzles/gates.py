"""Sealed passages — the LOCK puzzle's fiction made mechanical.

A locked Room's puzzle is a tumbler seal with a code to deduce; this
module is where the way is actually shut. Entry into a locked Room
(or anything enfolded beneath it) requires the room's CURRENT puzzle to be
solved. The rules, chosen deliberately:

- The unlock is WORLD-level: puzzle solves are already shared per world
  (co-op pooled sessions, chronicle solve-state), so one traveler speaking
  the key opens the door for everyone, forever — until the world's entropy
  re-arms the room's puzzle (a renewal epoch), which re-seals it.
- The seal keeps others OUT; it never imprisons. A mover already inside
  the sealed subtree may move freely within and beneath it (and can always
  leave — outward moves land outside the subtree, which is never gated by
  this room).
- The check reads SOLVE STATE, never the `locked` property. Clearing
  `locked` through the persisted overlay would silently change which
  puzzle family build_puzzle serves and orphan the room's solved-state —
  the property stays generated-forever; the gate is state, not mutation.
- The puzzle is built exactly the way the serving path builds it: same
  renewal epoch, same property overlay applied, so the name the gate
  checks is the name the solve was recorded under.

Shared by the WS move handler and the CLI's descend command, so every
client meets the same doors.
"""
from __future__ import annotations

import persistence
from multiverse import naming, store
from multiverse.node import SpatialNode
from multiverse.utils import apply_property_patch
from puzzles.instances import get_puzzle


def inside_seal(seed: int | None, room: SpatialNode,
                current_name: str | None) -> bool:
    """Is the place named `current_name` the sealing `room` or beneath it?

    A position is an address, never part of a name (ADR-041 D3). With a
    world to ask, the mover's address is one indexed lookup of the stored
    name, and it is inside when the room's address is a prefix of it (each
    step is a single digit, so a prefix of the digits is a prefix of the
    path). The lookup matches the stored name, so it serves a world born
    under any generator version. A name the world does not hold is outside.

    Without a world (`seed` is None: an in-memory tree), the name is looked
    for in the room's own subtree; failing that, a name that ends in its
    path digits (a version-2 name or a hand-built node) is read by them.
    """
    if not current_name:
        return False
    if current_name == room.name:
        return True
    room_address = naming.node_address(room)
    if seed is not None:
        address = store.address_of(seed, current_name)
        return bool(address and room_address
                    and address.startswith(room_address))
    stack = list(room.children)
    while stack:
        node = stack.pop()
        if node.name == current_name:
            return True
        stack.extend(node.children)
    address = naming.legacy_address(current_name)
    return bool(address and room_address
                and address.startswith(room_address))


def sealing_room(node: SpatialNode) -> SpatialNode | None:
    """The nearest locked Room at-or-above `node`, or None.

    Only the GENERATED `locked` value matters; the overlay never writes
    this key (see module docstring), so the resolver's clean properties
    are authoritative.
    """
    n = node
    while n is not None:
        if n.level == "Room" and n.properties.get("locked"):
            return n
        n = n.parent
    return None


def _overlaid(seed: int, node: SpatialNode) -> None:
    """Fold the persisted property overlay into `node` (and its parent) in
    place, so build_puzzle sees the same node the serving path serves —
    a divergent view could yield a differently-named puzzle and a door
    that no recorded solve can open."""
    overrides = persistence.load_node_property_overrides(seed)
    for n in (node, node.parent):
        if n is not None and n.name in overrides:
            n.properties = apply_property_patch(
                n.properties, overrides[n.name])


def seal_check(seed: int, target: SpatialNode,
               current_name: str | None = None) -> dict | None:
    """Is entering `target` barred by an unsolved LOCK?

    Returns None when the way is open: no locked room encloses the target,
    the mover is already inside the sealed subtree, or the sealing room's
    current puzzle is solved. Otherwise a payload naming the seal — the
    room and the puzzle that opens it. `keeper` once named the place where
    the key could be read; the seal's code is now deduced at the seal
    itself, so it is always None and stays only for the wire's shape.
    """
    room = sealing_room(target)
    if room is None:
        return None
    if inside_seal(seed, room, current_name):
        return None  # already inside — the seal never imprisons
    _overlaid(seed, room)
    epoch = persistence.count_node_mutations(seed, room.name, "PUZZLE_REARM")
    puzzle = get_puzzle(seed, room, epoch)
    if persistence.get_puzzle_solve(seed, room.name, puzzle.name):
        return None
    return {
        "sealed_by": room.name,
        "keeper": None,
        "puzzle": puzzle.name,
        "prompt": puzzle.prompt,
    }
