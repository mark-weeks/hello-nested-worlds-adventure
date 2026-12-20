"""Puzzle forms that belong to this world.

  thread  — a web of threads to be walked in one stroke: where must the
            walk begin and end?
  waking  — a small model of how an effect spreads between places that
            touch: which place wakes last?
  riddle  — authored riddles, dealt so that places side by side never
            share one.
  rhyme   — authored riddles whose answer is true at two scales.

Like the classics, each generated instance is a pure function of the RNG
it is handed and is solved before it is served. The two word puzzles that
need the scale vocabularies (the resonant word and the carving) live in
generators.py beside those banks.
"""
from __future__ import annotations

import hashlib
import random

from multiverse import naming
from multiverse.node import SpatialNode
from puzzles import riddles
from puzzles.classics import listed, sites, spell
from puzzles.types import ATTEMPTS_BY_DIFFICULTY, Puzzle, PuzzleKind


# ── The single thread (an Euler walk) ────────────────────────────────────────

def make_thread(node: SpatialNode, rng: random.Random,
                difficulty: int) -> Puzzle | None:
    count = {1: 5, 2: 5, 3: 6, 4: 7}[difficulty]
    extra = {1: 1, 2: 2, 3: 3, 4: 4}[difficulty]
    places = sites(node, rng, count)
    for _ in range(200):
        # Walk without reusing a thread: the walk's two ends are then the
        # only places where an odd number of threads meet.
        at = start = rng.randrange(count)
        used: set[frozenset[int]] = set()
        for _ in range(count + extra):
            options = [n for n in range(count) if n != at
                       and frozenset((at, n)) not in used]
            if not options:
                break
            nxt = rng.choice(options)
            used.add(frozenset((at, nxt)))
            at = nxt
        touched = {n for edge in used for n in edge}
        if (len(used) == count + extra and at != start
                and len(touched) == count):
            break
    else:
        return None
    threads = []
    for edge in used:
        a, b = sorted(edge, key=lambda _: rng.random())
        threads.append(f"{places[a]} to {places[b]}")
    rng.shuffle(threads)
    ends = sorted((places[start], places[at]))
    return Puzzle(
        name=f"The Single Thread of the {node.level}",
        kind=PuzzleKind.STRATEGY,
        prompt=(f"{spell(count).capitalize()} points in {node.name} are "
                f"joined by threads: the {listed(sorted(places))}. The "
                f"threads run {'; '.join(threads)}. A walker must pass "
                "along every thread exactly once. Only two points can be "
                "the ends of such a walk. Name both."),
        answer=" ".join(ends),
        hints=[
            "Count how many threads meet at each point.",
            "A point passed through uses its threads in pairs, one in and "
            "one out. Only an end of the walk can have an odd count.",
            f"One of the two begins with '{ends[0][0]}'.",
        ],
        max_attempts=ATTEMPTS_BY_DIFFICULTY[difficulty],
        difficulty=difficulty,
        mode="set",
    )


# ── The waking (a cascade) ───────────────────────────────────────────────────

def make_waking(node: SpatialNode, rng: random.Random,
                difficulty: int) -> Puzzle | None:
    count = {1: 8, 2: 9, 3: 10, 4: 11}[difficulty]
    least_rounds = {1: 3, 2: 3, 3: 4, 4: 5}[difficulty]
    places = sites(node, rng, count)
    for _ in range(400):
        awake = set(rng.sample(range(count), 2))
        links: set[frozenset[int]] = set()
        target = rng.randint(count + 2, count * 2)
        while len(links) < target:
            a, b = rng.sample(range(count), 2)
            links.add(frozenset((a, b)))
        touching = {n: {m for edge in links if n in edge
                        for m in edge if m != n} for n in range(count)}
        if any(not touching[n] for n in range(count)):
            continue
        woke, rounds, last = set(awake), 0, []
        while True:
            rising = [n for n in range(count) if n not in woke
                      and len(touching[n] & woke) >= 2]
            if not rising:
                break
            woke.update(rising)
            rounds, last = rounds + 1, rising
        if rounds >= least_rounds and len(last) == 1:
            break
    else:
        return None
    described = []
    told: set[frozenset[int]] = set()
    for n in sorted(range(count), key=lambda n: places[n]):
        fresh = sorted(places[m] for m in touching[n]
                       if frozenset((n, m)) not in told)
        told.update(frozenset((n, m)) for m in touching[n])
        if fresh:
            described.append(f"Beside the {places[n]}: the {listed(fresh)}.")
    starters = sorted(places[n] for n in awake)
    answer = places[last[0]]
    sleepers = count - len(woke)
    return Puzzle(
        name=f"The Waking of the {node.level}",
        kind=PuzzleKind.DEDUCTION,
        prompt=(f"{spell(count).capitalize()} points of {node.name} lie "
                f"asleep, all but the {listed(starters)}, which are awake. "
                "A sleeping point wakes once two of the points beside it "
                "are awake, and all that can wake do so together, round by "
                f"round. {' '.join(described)} Which point is the last to "
                "wake?"),
        answer=answer,
        hints=[
            "Work in rounds. In each, find every sleeper that now has "
            "two wakers beside it, and wake them all at once.",
            f"The waking takes {spell(rounds)} rounds"
            + (f", and {spell(sleepers)} "
               f"{'point never wakes' if sleepers == 1 else 'points never wake'}."
               if sleepers else ", and in the end every point is awake."),
            f"The last to wake begins with '{answer[0]}'.",
        ],
        max_attempts=ATTEMPTS_BY_DIFFICULTY[difficulty],
        difficulty=difficulty,
        mode="among",
    )


# ── Authored riddles ─────────────────────────────────────────────────────────

# How far along its pool a place moves at each renewal. It shares no factor
# with either pool's length, so a place does not meet the same riddle again
# until it has been through the whole pool, and it is larger than any gap
# between siblings (at most nine), so in the larger pool a renewed place
# does not land on a sibling's.
_RENEWAL_STRIDE = 11


def _dealt(node: SpatialNode, pool: tuple, salt: str, epoch: int = 0) -> tuple:
    """Deal from `pool` so that the places one holder keeps never share a
    riddle: each child takes the next one along from a start its holder
    fixes. The last address digit is the child's place among its siblings.
    A renewed place moves on along the pool, so renewal asks anew.
    """
    holder = node.parent
    base = int.from_bytes(hashlib.sha256(
        f"{salt}:{naming.node_key(holder) if holder else ''}".encode()
    ).digest()[:4], "big")
    address = naming.node_address(node) or "0"
    step = int(address[-1]) if address[-1].isdigit() else 0
    return pool[(base + step + epoch * _RENEWAL_STRIDE) % len(pool)]


def _authored(node: SpatialNode, difficulty: int, row: tuple,
              kind: PuzzleKind) -> Puzzle:
    title, question, answer, first, second = row
    return Puzzle(
        name=title,
        kind=kind,
        prompt=question,
        answer=answer,
        hints=[first, second, f"It begins with '{answer[0]}'."],
        max_attempts=ATTEMPTS_BY_DIFFICULTY[difficulty],
        difficulty=difficulty,
    )


def make_riddle(node: SpatialNode, rng: random.Random,
                difficulty: int, epoch: int = 0) -> Puzzle:
    return _authored(node, difficulty,
                     _dealt(node, riddles.RIDDLES, "riddle", epoch),
                     PuzzleKind.RIDDLE)


def make_rhyme(node: SpatialNode, rng: random.Random,
               difficulty: int, epoch: int = 0) -> Puzzle:
    return _authored(node, difficulty,
                     _dealt(node, riddles.SCALE_RHYMES, "rhyme", epoch),
                     PuzzleKind.RIDDLE)
