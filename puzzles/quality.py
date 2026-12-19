"""Executable puzzle-ecology census for an unborn world.

The launch world is persistent: once puzzles have been solved, changing their
generated identity would strand durable history.  This audit therefore runs on
generator output before birth and turns experiential variety into a release
gate.  It measures the balance of mechanics, not just whether individual
puzzles are technically solvable.
"""
from __future__ import annotations

from collections import Counter
import re

from multiverse.generator import DEFAULT_WORLD_SEED, LEVELS, generate_node_hierarchy
from multiverse.node import SpatialNode
from puzzles import riddles
from puzzles.generators import build_puzzle
from puzzles.types import Puzzle


# What a world must not be made of. A puzzle is a LOOKUP when its answer
# is a label copied from somewhere else in the world; those families are
# retired (owner direction, 2026-12-19) and the census fails if one is
# ever served again. A puzzle is a DECODE when it undoes a transform on
# one word: fair in small doses, dull as a staple.
RETIRED_FAMILIES = {
    "ancestral_compass", "bond", "enfold", "keeper_witness", "lineage",
    "shift_cipher",
}

DECODE_FAMILIES = {"anagram", "carving"}

MINIMUMS = {
    # Authored riddles repeat across a world (never among the places one
    # holder keeps); every generated question is its own.
    "unique_prompt_ratio": 0.97,
    "unique_answer_ratio": 0.45,
    "family_count": 14,
    "kind_count": 8,
}

MAXIMUMS = {
    "retired_family_ratio": 0.0,
    "decode_family_ratio": 0.12,
    "largest_family_ratio": 0.12,
}

_RIDDLE_NAMES = frozenset(row[0] for row in riddles.RIDDLES)
_RHYME_NAMES = frozenset(row[0] for row in riddles.SCALE_RHYMES)
_RENEWAL_SUFFIX = re.compile(r" · Renewal \d+$")


def puzzle_family(puzzle: Puzzle) -> str:
    """Return the stable mechanic family, including at renewal epochs.

    Static authored puzzles are identified explicitly before generated naming
    conventions are inspected. An unknown name is a census maintenance error,
    not an implicit new ``handwritten`` family: adding a generator must update
    this classifier so the launch gate cannot silently lose track of it.
    """
    name = _RENEWAL_SUFFIX.sub("", puzzle.name)
    if name in _RIDDLE_NAMES:
        return "riddle"
    if name in _RHYME_NAMES:
        return "scale_rhyme"
    for prefix, family in _GENERATED_PREFIXES:
        if name.startswith(prefix):
            return family
    if "Jumbled" in name:
        return "anagram"
    if name.endswith(" Carving"):
        return "carving"
    if name.endswith(" Inscription"):
        return "shift_cipher"
    if name.endswith(" Progression"):
        return "numeric_pattern"
    raise ValueError(f"unclassified generated puzzle family: {puzzle.name!r}")


_GENERATED_PREFIXES = (
    ("The Causal Augury", "causal_augury"),
    ("The Sealed", "sealed_lock"),
    ("The Tumbler Code", "codebreaker"),
    ("The Witnesses", "witnesses"),
    ("The Arrivals", "arrivals"),
    ("The Measures", "measures"),
    ("The Last Stone", "last_stone"),
    ("The Letter Sum", "letter_sum"),
    ("The Resonant Word", "resonant_word"),
    ("The Single Thread", "single_thread"),
    ("The Waking", "waking"),
    ("The Lamps", "lamps"),
    ("The Sliding Frame", "sliding_frame"),
    ("The Turning Channels", "turning_channels"),
    ("The Keeper Witness", "keeper_witness"),
    ("The Ancestral Compass", "ancestral_compass"),
    ("The Lineage Sigil", "lineage"),
    ("The Bond of the ", "bond"),
    ("The Enfolding Count", "enfold"),
    ("The Depth Within", "enfold"),
    ("The Fold Ordinal", "enfold"),
)


def _walk(root: SpatialNode) -> list[SpatialNode]:
    nodes: list[SpatialNode] = []
    stack = [root]
    while stack:
        node = stack.pop()
        nodes.append(node)
        stack.extend(reversed(node.children))
    return nodes


def summarize_puzzles(puzzles: list[Puzzle], *, seed: int, epoch: int = 0) -> dict:
    """Return mechanic-balance metrics for an already-built puzzle census."""
    total = len(puzzles)
    families = [puzzle_family(puzzle) for puzzle in puzzles]
    family_counts = Counter(families)
    kind_counts = Counter(puzzle.kind.name for puzzle in puzzles)
    decode_count = sum(family in DECODE_FAMILIES for family in families)
    retired_count = sum(family in RETIRED_FAMILIES for family in families)

    metrics: dict[str, float | int] = {
        "decode_family_ratio": decode_count / total,
        "retired_family_ratio": retired_count / total,
        "unique_prompt_ratio": len({puzzle.prompt for puzzle in puzzles}) / total,
        "unique_answer_ratio": len({puzzle.answer for puzzle in puzzles}) / total,
        "largest_family_ratio": max(family_counts.values()) / total,
        "family_count": len(family_counts),
        "kind_count": len(kind_counts),
    }
    failures = [
        f"{key}={metrics[key]:.4f} below {minimum:.4f}"
        for key, minimum in MINIMUMS.items()
        if metrics[key] < minimum
    ]
    failures.extend(
        f"{key}={metrics[key]:.4f} above {maximum:.4f}"
        for key, maximum in MAXIMUMS.items()
        if metrics[key] > maximum
    )

    return {
        "seed": seed,
        "epoch": epoch,
        "passed": not failures,
        "failures": failures,
        "puzzle_count": total,
        "family_counts": dict(family_counts.most_common()),
        "kind_counts": dict(kind_counts.most_common()),
        "metrics": {
            key: round(value, 6) if isinstance(value, float) else value
            for key, value in metrics.items()
        },
    }


def audit_puzzles(seed: int = DEFAULT_WORLD_SEED, *, epoch: int = 0) -> dict:
    """Build and audit one deterministic puzzle epoch for ``seed``."""
    root = generate_node_hierarchy(seed=seed, max_depth=len(LEVELS))
    puzzles = [build_puzzle(node, epoch=epoch) for node in _walk(root)]
    return summarize_puzzles(puzzles, seed=seed, epoch=epoch)
