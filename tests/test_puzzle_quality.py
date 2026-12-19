import pytest

from multiverse.generator import DEFAULT_WORLD_SEED, generate_node_hierarchy
from multiverse import store
from puzzles import quality
from puzzles.generators import _answer_leaks, build_puzzle
from puzzles.quality import puzzle_family, summarize_puzzles
from puzzles.types import Puzzle, PuzzleKind


def _walk(node, out):
    out.append(node)
    for child in node.children:
        _walk(child, out)
    return out


@pytest.fixture(scope="module")
def launch_puzzle_census():
    """Build the 4,208-node launch census exactly once for this module."""
    nodes = _walk(generate_node_hierarchy(seed=DEFAULT_WORLD_SEED), [])
    pairs = [(node, build_puzzle(node)) for node in nodes]
    return {
        "pairs": pairs,
        "audit": summarize_puzzles(
            [puzzle for _, puzzle in pairs],
            seed=DEFAULT_WORLD_SEED,
        ),
    }


class TestFamiliesStandAlone:
    def test_direct_resolution_rebuilds_every_family(
        self, launch_puzzle_census,
    ):
        # Runtime node resolution reconstructs ancestors but not descendants;
        # every family must therefore grow the same question for a node
        # resolved on its own as for the node in the full tree.
        seen = set()
        for node, puzzle in launch_puzzle_census["pairs"]:
            family = puzzle_family(puzzle)
            if family in seen:
                continue
            seen.add(family)
            twin = store.resolve_node_by_name(DEFAULT_WORLD_SEED, node.name)
            rebuilt = build_puzzle(twin)
            assert (rebuilt.name, rebuilt.prompt, rebuilt.answer) == (
                puzzle.name, puzzle.prompt, puzzle.answer
            ), family
        assert len(seen) >= quality.MINIMUMS["family_count"]

    def test_multiword_answer_leaks_are_screened_mechanically(
        self, launch_puzzle_census,
    ):
        node = launch_puzzle_census["pairs"][0][0]
        prompt_leak = Puzzle(
            name="Future Keeper",
            kind=PuzzleKind.NAVIGATION,
            prompt="The keeper is Golden Anchor Accord, written plainly.",
            answer="golden anchor accord",
        )
        hint_leak = Puzzle(
            name="Future Keeper",
            kind=PuzzleKind.NAVIGATION,
            prompt="Read the keeper.",
            answer="golden anchor accord",
            hints=["Bring back golden anchor accord from the fold."],
        )
        assert _answer_leaks(prompt_leak, node)
        assert _answer_leaks(hint_leak, node)

    def test_family_classifier_handles_renewal_and_unknown_names(
        self, launch_puzzle_census,
    ):
        for suffix, family in (
            (" Carving", "carving"),
            (" Progression", "numeric_pattern"),
        ):
            example = next(
                puzzle for _, puzzle in launch_puzzle_census["pairs"]
                if puzzle.name.endswith(suffix)
            )
            renewed = Puzzle(
                name=f"{example.name} · Renewal 2",
                kind=example.kind,
                prompt=example.prompt,
                answer=example.answer,
            )
            assert puzzle_family(renewed) == family

        # A retired family is still recognised, so the census can refuse it.
        assert puzzle_family(Puzzle(
            name="The Keeper Witness of the Room",
            kind=PuzzleKind.NAVIGATION,
            prompt="Climb one fold.",
            answer="still rain",
        )) == "keeper_witness"
        with pytest.raises(ValueError, match="unclassified generated"):
            puzzle_family(Puzzle(
                name="The Unregistered Future Family",
                kind=PuzzleKind.LOGIC,
                prompt="A future mechanic.",
                answer="future",
            ))


class TestPuzzleEcologyGate:
    def test_canonical_launch_world_passes(self, launch_puzzle_census):
        result = launch_puzzle_census["audit"]
        assert result["passed"], result["failures"]
        assert result["puzzle_count"] == 4208

    def test_no_lookup_family_is_served(self, launch_puzzle_census):
        # Owner direction, 2026-12-19: no puzzle sends the player to copy
        # a label from another place, and none is of the NAVIGATION kind.
        result = launch_puzzle_census["audit"]
        assert result["metrics"]["retired_family_ratio"] == 0
        assert not set(result["family_counts"]) & quality.RETIRED_FAMILIES
        assert "NAVIGATION" not in result["kind_counts"]

    def test_no_family_is_a_staple(self, launch_puzzle_census):
        metrics = launch_puzzle_census["audit"]["metrics"]
        assert metrics["decode_family_ratio"] <= 0.12
        assert metrics["largest_family_ratio"] <= 0.12

    def test_a_served_retired_family_fails_the_gate(self):
        puzzles = [
            Puzzle(name=f"The Keeper Witness of the Room {i}",
                   kind=PuzzleKind.NAVIGATION, prompt=str(i), answer=str(i))
            for i in range(3)
        ]
        result = summarize_puzzles(puzzles, seed=0)
        assert not result["passed"]
        assert any("retired_family_ratio" in f for f in result["failures"])
