"""The puzzle families that replaced the lookups (owner direction, 2026-12-19).

Each generated question is re-solved here by code that shares nothing with
its maker: the test reads the question as a player would, searches every
candidate, and requires the stored answer to be the only one that fits.
"""
from __future__ import annotations

import itertools
import json
import random
import re
import threading
import urllib.error
import urllib.request
from collections import deque

import pytest

import persistence
from multiverse.generator import generate_node_hierarchy
from multiverse.node import SpatialNode
from persistence import puzzle_content
from puzzles import boards, classics, instances, letter_sums, riddles
from puzzles.generators import _answer_leaks, build_puzzle
from puzzles.judge import feedback, is_correct, normalise
from puzzles.quality import puzzle_family
from puzzles.types import Puzzle, PuzzleKind

_WORDS = {classics.spell(n): n for n in range(100)}
_WORDS["none"] = 0


def _num(word: str) -> int:
    return _WORDS[word.lower()]


def _walk(node, out):
    out.append(node)
    for child in node.children:
        _walk(child, out)
    return out


@pytest.fixture(scope="module")
def census():
    """Every question of the reference world, grouped by family."""
    nodes = _walk(generate_node_hierarchy(seed=42), [])
    by_family: dict[str, list[tuple[SpatialNode, Puzzle]]] = {}
    for node in nodes:
        puzzle = build_puzzle(node)
        by_family.setdefault(puzzle_family(puzzle), []).append((node, puzzle))
    return by_family


def _each(census, family, step=1):
    pairs = census[family][::step]
    assert pairs, family
    assert {p.difficulty for _, p in census[family]} == {1, 2, 3, 4}, family
    return pairs


# ── Independent solvers ──────────────────────────────────────────────────────

def codes_that_fit(prompt: str) -> list[str]:
    """Every code consistent with the tries a code question prints."""
    shape = re.search(r"(\w+) different digits, each from 1 to (\d)", prompt)
    length, symbols = _num(shape.group(1)), int(shape.group(2))
    tries = re.findall(r"((?:\d )+\d): (\w+) in place, (\w+) misplaced", prompt)
    assert tries, prompt
    fits = []
    for code in itertools.permutations("123456789"[:symbols], length):
        for shown, placed, misplaced in tries:
            guess = shown.split()
            in_place = sum(a == b for a, b in zip(code, guess))
            if (in_place != _num(placed)
                    or len(set(code) & set(guess)) - in_place != _num(misplaced)):
                break
        else:
            fits.append("".join(code))
    return fits


def _witness_worlds(prompt: str) -> list[str]:
    places = re.search(r"one of these: the (.+?)\. ", prompt).group(1)
    places = re.split(r", | and ", places)
    said = re.findall(r'(\w+): "([^"]+)"', prompt)
    keepers = [name for name, _ in said]

    def holds(text, honest, site):
        if m := re.fullmatch(r"The key lies in the (\w+)\.", text):
            return m.group(1) == site
        if m := re.fullmatch(r"The key is not in the (\w+)\.", text):
            return m.group(1) != site
        if m := re.fullmatch(r"(\w+) is lying\.", text):
            return m.group(1) != honest
        m = re.fullmatch(r"(\w+) tells the truth\.", text)
        assert m, text
        return m.group(1) == honest

    return [f"{honest.lower()} {site}"
            for honest in keepers for site in places
            if all(holds(text, honest, site) == (name == honest)
                   for name, text in said)]


_ORDINAL = {"first": 0, "second": 1, "third": 2, "fourth": 3}


def _arrival_orders(prompt: str) -> set[str]:
    people = re.split(r", | and ", re.search(
        r"one at a time: (.+?) \(named", prompt).group(1))
    relic_text = re.search(r"one thing: a (.+?), in no stated order", prompt)
    relics = re.split(r", | and ", relic_text.group(1)) if relic_text else []
    body = prompt.split("arrival).", 1)[1].rsplit(" Give the four names", 1)[0]
    if relic_text:
        body = body.split("in no stated order.", 1)[1]
    clues = [c.strip() + "." for c in body.split(".") if c.strip()]
    found = set()
    for order in itertools.permutations(range(4)):
        pos = dict(zip(people, order))
        for carried in (itertools.permutations(range(4)) if relics else [None]):
            where = ({relic: order[carried.index(i)]
                      for i, relic in enumerate(relics)} if relics else {})
            has = ({people[p]: relics[carried[p]] for p in range(4)}
                   if relics else {})
            ok = True
            for clue in clues:
                if m := re.fullmatch(r"(\w+) arrived before (\w+)\.", clue):
                    ok = pos[m[1]] < pos[m[2]]
                elif m := re.fullmatch(r"(\w+) arrived directly after (\w+)\.", clue):
                    ok = pos[m[1]] == pos[m[2]] + 1
                elif m := re.fullmatch(
                        r"(\w+) and (\w+) did not arrive one after the other\.", clue):
                    ok = abs(pos[m[1]] - pos[m[2]]) != 1
                elif m := re.fullmatch(r"(\w+) was neither first nor last\.", clue):
                    ok = pos[m[1]] in (1, 2)
                elif m := re.fullmatch(r"(\w+) was not first\.", clue):
                    ok = pos[m[1]] != 0
                elif m := re.fullmatch(r"(\w+) was not last\.", clue):
                    ok = pos[m[1]] != 3
                elif m := re.fullmatch(r"(\w+) did not carry the (\w+)\.", clue):
                    ok = has[m[1]] != m[2]
                elif m := re.fullmatch(
                        r"Whoever carried the (\w+) arrived before (\w+)\.", clue):
                    ok = where[m[1]] < pos[m[2]]
                elif m := re.fullmatch(
                        r"Whoever carried the (\w+) arrived directly after (\w+)\.", clue):
                    ok = where[m[1]] == pos[m[2]] + 1
                elif m := re.fullmatch(r"The (\w+) arrived (first|second|third|fourth)\.", clue):
                    ok = where[m[1]] == _ORDINAL[m[2]]
                elif m := re.fullmatch(r"The (\w+) arrived before the (\w+)\.", clue):
                    ok = where[m[1]] < where[m[2]]
                else:
                    raise AssertionError(f"unread clue: {clue!r}")
                if not ok:
                    break
            if ok:
                found.add(" ".join(
                    p.lower() for p in sorted(people, key=pos.get)))
    return found


def _fewest_acts(small: int, large: int, target: int,
                 start: tuple[int, int] = (0, 0)) -> int:
    seen, queue = {start}, deque([(start, 0)])
    while queue:
        (a, b), acts = queue.popleft()
        if target in (a, b):
            return acts
        pour_ab, pour_ba = min(a, large - b), min(b, small - a)
        for state in ((small, b), (a, large), (0, b), (a, 0),
                      (a - pour_ab, b + pour_ab), (a + pour_ba, b - pour_ba)):
            if state not in seen:
                seen.add(state)
                queue.append((state, acts + 1))
    raise AssertionError("unreachable target")


def _winning_openings(stones: int, most: int, last_loses: bool) -> list[int]:
    wins = [False] * (stones + 1)   # wins[n]: the player to move at n wins
    for n in range(1, stones + 1):
        for take in range(1, min(most, n) + 1):
            left = n - take
            mover_wins = (not last_loses) if left == 0 else not wins[left]
            if mover_wins:
                wins[n] = True
                break
    out = []
    for take in range(1, min(most, stones) + 1):
        left = stones - take
        if ((not last_loses) if left == 0 else not wins[left]):
            out.append(take)
    return out


def _sum_solutions(first: str, second: str, total: str) -> list[dict]:
    """Up to two digit assignments that make the sum true, found column by
    column from the units so a wrong carry is abandoned at once."""
    lead = {first[0], second[0], total[0]}
    a, b, c = first[::-1], second[::-1], total[::-1]
    digit: dict[str, int] = {}
    used: set[int] = set()
    found: list[dict] = []

    def column(index: int, carry: int) -> None:
        if len(found) > 1:
            return
        if index == len(c):
            if carry == 0:
                found.append(dict(digit))
            return
        addends = [w[index] for w in (a, b) if index < len(w)]

        def give(position: int, running: int) -> None:
            if position == len(addends):
                value, letter = (running + carry) % 10, c[index]
                if letter in digit:
                    if digit[letter] == value:
                        column(index + 1, (running + carry) // 10)
                elif value not in used and not (value == 0 and letter in lead):
                    digit[letter] = value
                    used.add(value)
                    column(index + 1, (running + carry) // 10)
                    del digit[letter]
                    used.discard(value)
                return
            letter = addends[position]
            if letter in digit:
                give(position + 1, running + digit[letter])
                return
            for value in range(10):
                if value in used or (value == 0 and letter in lead):
                    continue
                digit[letter] = value
                used.add(value)
                give(position + 1, running + value)
                del digit[letter]
                used.discard(value)

        give(0, 0)

    column(0, 0)
    return found


# ── The classics ─────────────────────────────────────────────────────────────

class TestClassics:
    def test_codebreaker_has_exactly_one_code(self, census):
        for node, puzzle in _each(census, "codebreaker", 3):
            assert puzzle.kind is PuzzleKind.DEDUCTION
            assert codes_that_fit(puzzle.prompt) == [puzzle.answer], node.name
            # No try is the code, and none sits one digit from it in place.
            assert puzzle.answer not in puzzle.prompt.replace(" ", "")

    def test_witnesses_have_exactly_one_reading(self, census):
        for node, puzzle in _each(census, "witnesses", 2):
            worlds = _witness_worlds(puzzle.prompt)
            assert len(worlds) == 1, node.name
            assert is_correct(puzzle, worlds[0])
            # Order of the two words is free.
            assert is_correct(puzzle, " ".join(reversed(worlds[0].split())))

    def test_arrivals_have_exactly_one_order(self, census):
        for node, puzzle in _each(census, "arrivals", 4):
            assert _arrival_orders(puzzle.prompt) == {puzzle.answer}, node.name
            names = puzzle.answer.split()
            assert names != sorted(names), "alphabetical order gives it away"
            assert not is_correct(puzzle, " ".join(reversed(names)))

    def test_measures_answer_is_the_fewest_acts(self, census):
        for node, puzzle in _each(census, "measures", 2):
            m = re.search(
                r"exactly (\S+) measures, the other (\S+?)\. .*leave exactly "
                r"(\S+) measures? in", puzzle.prompt)
            small, large, target = (_num(m[1]), _num(m[2]), _num(m[3]))
            assert str(_fewest_acts(small, large, target)) == puzzle.answer
            assert int(puzzle.answer) >= 4

    def test_the_measures_hint_about_which_vessel_to_fill_first_is_true(self):
        """Worked for every option a place can be dealt, not a sample: the
        hint may say one start is shorter only where the other is longer."""
        ties = 0
        for difficulty in (1, 2, 3, 4):
            for small, large, target, acts, first, _tie in classics._measure_options(difficulty):
                by_small = 1 + _fewest_acts(small, large, target, (small, 0))
                by_large = 1 + _fewest_acts(small, large, target, (0, large))
                assert min(by_small, by_large) == acts
                node = SpatialNode(name="Quiet Hall", level="Room")

                class Fixed(random.Random):
                    def choice(self, options, pick=(small, large, target)):
                        return next(o for o in options if o[:3] == pick)
                hint = classics.make_measures(node, Fixed(0), difficulty).hints[1]
                if by_small == by_large:
                    ties += 1
                    assert "Either vessel may be filled first" in hint
                    assert "takes longer" not in hint
                else:
                    shorter = small if by_small < by_large else large
                    assert f"filling the vessel of {classics.spell(shorter)}." in hint
                    assert "Starting with the other vessel takes longer." in hint
        assert ties == 6

    def test_last_stone_openings_are_the_only_winning_ones(self, census):
        for node, puzzle in _each(census, "last_stone", 2):
            cairns = re.findall(
                r"holds (\S+) stones; a turn takes from one to (\w+); "
                r"whoever takes the last stone (wins|loses)", puzzle.prompt)
            assert len(cairns) == len(puzzle.answer) >= 2
            for (stones, most, end), take in zip(cairns, puzzle.answer):
                openings = _winning_openings(
                    _num(stones), _num(most), end == "loses")
                assert openings == [int(take)], (node.name, stones, most, end)

    def test_every_letter_sum_in_the_pool_has_one_solution(self):
        for first, second, total, key in (letter_sums.GENTLE
                                          + letter_sums.HARD):
            digit = {key[i]: int(key[i + 1]) for i in range(0, len(key), 2)}
            solutions = _sum_solutions(first, second, total)
            assert solutions == [digit], (first, second, total)
        assert all(len(row[3]) // 2 <= 8 for row in letter_sums.GENTLE)

    def test_letter_sum_asks_for_a_word_of_its_own_sum(self, census):
        pool = {row[:3]: row[3] for row in
                letter_sums.GENTLE + letter_sums.HARD}
        for node, puzzle in _each(census, "letter_sum", 3):
            m = re.search(r": ([A-Z]+) \+ ([A-Z]+) = ([A-Z]+)\. .*What "
                          r"number is ([A-Z]+)\?", puzzle.prompt)
            key = pool[(m[1].lower(), m[2].lower(), m[3].lower())]
            digit = {key[i]: key[i + 1] for i in range(0, len(key), 2)}
            assert m[4] in (m[1], m[2], m[3])
            assert "".join(digit[c] for c in m[4].lower()) == puzzle.answer


# ── The originals ────────────────────────────────────────────────────────────

class TestOriginals:
    def test_single_thread_ends_are_the_odd_points(self, census):
        for node, puzzle in _each(census, "single_thread", 2):
            threads = re.findall(r"(\w+) to (\w+)", puzzle.prompt.split(
                "The threads run ", 1)[1].split(". A walker", 1)[0])
            degree: dict[str, int] = {}
            for a, b in threads:
                assert a != b
                degree[a] = degree.get(a, 0) + 1
                degree[b] = degree.get(b, 0) + 1
            assert len({frozenset(t) for t in threads}) == len(threads)
            odd = sorted(p for p, d in degree.items() if d % 2)
            assert " ".join(odd) == puzzle.answer, node.name
            # One web: a walk can reach every thread.
            seen, stack = {odd[0]}, [odd[0]]
            while stack:
                at = stack.pop()
                for a, b in threads:
                    for here, there in ((a, b), (b, a)):
                        if here == at and there not in seen:
                            seen.add(there)
                            stack.append(there)
            assert seen == set(degree)
            assert is_correct(puzzle, f"{odd[1]} and {odd[0]}")

    def test_waking_names_the_one_last_to_wake(self, census):
        for node, puzzle in _each(census, "waking", 2):
            awake = set(re.split(r", | and ", re.search(
                r"all but the (.+?), which are awake", puzzle.prompt)[1]))
            beside: dict[str, set[str]] = {}
            for place, others in re.findall(
                    r"Beside the (\w+): the (.+?)\.", puzzle.prompt):
                for other in re.split(r", | and ", others):
                    beside.setdefault(place, set()).add(other)
                    beside.setdefault(other, set()).add(place)
            last, rounds = [], 0
            while True:
                rising = [p for p in beside if p not in awake
                          and len(beside[p] & awake) >= 2]
                if not rising:
                    break
                awake.update(rising)
                last, rounds = rising, rounds + 1
            assert last == [puzzle.answer], node.name
            assert rounds >= 3
            assert puzzle.mode == "among"
            assert not _answer_leaks(puzzle, node)

    def test_riddles_side_by_side_never_repeat(self):
        root = generate_node_hierarchy(seed=42)
        titles = ({row[0] for row in riddles.RIDDLES}
                  | {row[0] for row in riddles.SCALE_RHYMES})
        dealt = 0
        for holder in _walk(root, []):
            names = [n for n in (build_puzzle(c).name for c in holder.children)
                     if n in titles]
            assert len(names) == len(set(names)), holder.name
            dealt += len(names)
        assert dealt > 100

    def test_authored_riddles_keep_their_answers(self):
        rows = riddles.RIDDLES + riddles.SCALE_RHYMES
        assert len({row[0] for row in rows}) == len(rows) >= 55
        for title, question, answer, first, second in rows:
            assert answer.isalpha() and answer == answer.lower()
            for text in (question, first, second):
                assert answer not in re.findall(r"[a-z]+", text.lower()), title
            assert question.rstrip().endswith("?")

    def test_resonance_tells_what_each_letter_rang(self):
        puzzle = Puzzle(name="The Resonant Word of the Room",
                        kind=PuzzleKind.DEDUCTION, prompt="", answer="orbit",
                        mode="resonance")
        heard = feedback(puzzle, "Robin")
        assert "true in place: B (3), I (4)" in heard
        assert "elsewhere in the word: R (1), O (2)" in heard
        assert "Silent: N (5)" in heard
        assert "orbit" not in heard.lower()
        # A repeated letter rings only as often as the word holds it.
        twice = Puzzle(name="x", kind=PuzzleKind.DEDUCTION, prompt="",
                       answer="lever", mode="resonance")
        heard = feedback(twice, "eerie")
        assert "true in place: E (2)" in heard
        assert "elsewhere in the word: E (1), R (3)" in heard
        assert "Silent: I (4), E (5)" in heard
        assert "5 letters" in feedback(puzzle, "sun")
        assert feedback(Puzzle(name="x", kind=PuzzleKind.RIDDLE, prompt="",
                               answer="echo"), "shadow") is None

    def test_resonant_words_fit_their_stated_length(self, census):
        for node, puzzle in _each(census, "resonant_word", 3):
            stated = re.search(r"a word of (\S+) letters", puzzle.prompt)[1]
            assert _num(stated) == len(puzzle.answer)
            assert puzzle.max_attempts >= 6 and puzzle.hints == []


# ── Boards ───────────────────────────────────────────────────────────────────

class TestBoards:
    @pytest.mark.parametrize("board, mode, guess", [
        ({"type": "lamps", "size": 3, "lit": []}, "lamps", "a1"),
        ({"type": "lamps", "size": 3, "lit": ["111", "111"]}, "lamps", "a1 a1"),
        ({"type": "lamps", "size": 2, "lit": ["11", "1"]}, "lamps", "a1 a1"),
        ({"type": "slide", "size": 3, "tiles": []}, "slide", "1"),
        ({"type": "slide", "size": 3, "tiles": [1, 2, 3, 4, 5, 6, 7, 7, 0]}, "slide", "7"),
        ({"type": "paths", "size": 3, "tiles": [5, 5]}, "paths", "a1"),
        ({"type": "paths", "size": 0, "tiles": []}, "paths", "a1"),
    ])
    def test_a_malformed_board_is_never_solved(self, board, mode, guess):
        assert boards.solves(board, mode, guess) is False

    def test_a_move_list_is_read_up_to_the_served_limit_and_not_past_it(self, census):
        """The app stops a player at this limit, so a list of exactly that
        length must still be judged and one pair of moves more must not be."""
        puzzle = next(p for _node, p in _each(census, "lamps", 40)
                      if len(p.answer.split()) % 2 == 0)
        solution = puzzle.answer.split()
        # Pressing one lamp twice changes nothing.
        idle = ["a1", "a1"] * ((boards.MAX_MOVES - len(solution)) // 2)
        assert len(idle + solution) == boards.MAX_MOVES
        assert is_correct(puzzle, " ".join(idle + solution))
        assert not is_correct(puzzle, " ".join(["a1", "a1"] + idle + solution))

    @pytest.mark.parametrize("family, mode", [
        ("lamps", "lamps"), ("sliding_frame", "slide"),
        ("turning_channels", "paths")])
    def test_stored_answer_solves_and_idle_moves_do_not(self, census, family, mode):
        for node, puzzle in _each(census, family, 3):
            assert puzzle.kind is PuzzleKind.BOARD and puzzle.mode == mode
            assert is_correct(puzzle, puzzle.answer), node.name
            assert not is_correct(puzzle, "")
            assert not is_correct(puzzle, "the answer")
            assert not is_correct(puzzle, "z9")
            # The board is public; the solution is not in it or the prompt.
            assert puzzle.answer not in json.dumps(puzzle.board)
            assert boards.as_text(puzzle.board) in puzzle.prompt
            assert not _answer_leaks(puzzle, node)

    def test_lamps_accept_any_order_and_cancelled_presses(self):
        board, answer, _ = boards.make_lamps(random.Random(5), 3)
        presses = answer.split()
        shuffled = " ".join(reversed(presses)) + " a1, A1"
        assert boards.solves(board, "lamps", shuffled)
        assert not boards.solves(board, "lamps", " ".join(presses[:-1]))
        assert not boards.solves(board, "lamps", answer + " a1")

    def test_a_slide_that_is_not_beside_the_gap_is_refused(self):
        board = {"type": "slide", "size": 3,
                 "tiles": [1, 2, 3, 4, 5, 6, 7, 0, 8]}
        assert boards.solves(board, "slide", "8")
        assert not boards.solves(board, "slide", "1 8")
        assert not boards.solves(board, "slide", "9")
        assert boards.solves(board, "slide", "8, 8 then 8")

    def test_paths_are_judged_by_where_the_water_goes(self):
        # Any turning that joins source to sink is right, not only the
        # stored one: four more turns of one tile change nothing.
        board, answer, _ = boards.make_paths(random.Random(9), 2)
        assert boards.solves(board, "paths", answer + " a1 a1 a1 a1")
        assert not boards.solves(board, "paths", "a1 a1 a1 a1")

    def test_board_makers_always_give_a_solvable_unsolved_board(self):
        for mode, make in (("lamps", boards.make_lamps),
                           ("slide", boards.make_slide),
                           ("paths", boards.make_paths)):
            for difficulty in (1, 2, 3, 4):
                for seed in range(60):
                    board, answer, _ = make(random.Random(seed), difficulty)
                    assert boards.solves(board, mode, answer)
                    assert len(answer.split()) >= 2


# ── Judging ──────────────────────────────────────────────────────────────────

class TestJudge:
    def test_text_answers_forgive_case_spacing_and_edge_punctuation(self):
        code = Puzzle(name="x", kind=PuzzleKind.DEDUCTION, prompt="", answer="425")
        assert is_correct(code, " 4 2 5. ")
        assert not is_correct(code, "4250")
        word = Puzzle(name="x", kind=PuzzleKind.RIDDLE, prompt="", answer="echo")
        assert is_correct(word, "Echo!")
        assert not is_correct(word, "an echo")
        assert normalise('  "Dark   Energy" ') == "dark energy"

    def test_a_sequence_keeps_order_and_a_set_does_not(self):
        order = Puzzle(name="x", kind=PuzzleKind.LOGIC, prompt="",
                       answer="ulla corwen pell nyss", mode="sequence")
        assert is_correct(order, "Ulla, Corwen, Pell and Nyss")
        assert not is_correct(order, "Corwen, Ulla, Pell, Nyss")
        pair = Puzzle(name="x", kind=PuzzleKind.DEDUCTION, prompt="",
                      answer="pell alcove", mode="set")
        assert is_correct(pair, "the alcove and Pell".replace("the ", ""))
        assert not is_correct(pair, "pell")

    def test_the_cli_attempt_uses_the_same_judge(self):
        board, answer, _ = boards.make_lamps(random.Random(2), 1)
        puzzle = Puzzle(name="x", kind=PuzzleKind.BOARD, prompt="",
                        answer=answer, mode="lamps", board=board)
        puzzle.attempt(" ".join(reversed(answer.split())))
        assert puzzle.solved


# ── Every question, whatever its family ──────────────────────────────────────

class TestEveryQuestion:
    def test_answers_solve_and_never_leak(self, census):
        total = 0
        for family, pairs in census.items():
            for node, puzzle in pairs:
                assert is_correct(puzzle, puzzle.answer), (family, node.name)
                assert not _answer_leaks(puzzle, node), (family, node.name)
                assert 1 <= puzzle.difficulty <= 4
                assert puzzle.kind is not PuzzleKind.NAVIGATION
                total += 1
        assert total > 4000

    def test_no_question_sends_the_player_to_read_another_place(self, census):
        # The retired lookups all told the player to go and read something
        # at an enclosing scale. The augury names its sky's law; it does
        # not ask for a label to be copied.
        for family, pairs in census.items():
            if family == "causal_augury":
                continue
            for _, puzzle in pairs[::5]:
                text = puzzle.prompt
                assert "read its" not in text.lower(), text
                assert "that holds it" not in text, text
                assert "living name" not in text, text

    def test_every_scale_meets_every_difficulty(self, census):
        seen: dict[str, set[int]] = {}
        for pairs in census.values():
            for node, puzzle in pairs:
                seen.setdefault(node.level, set()).add(puzzle.difficulty)
        deep = {level: found for level, found in seen.items()
                if level not in ("Multiverse", "Universe")}
        assert all(found == {1, 2, 3, 4} for found in deep.values()), deep


# ── Questions opened before the rework ───────────────────────────────────────

def _legacy(node, **changes):
    fields = dict(
        name="The Keeper Witness of the Room", kind=PuzzleKind.NAVIGATION,
        prompt=(f"{node.name} remembers a place that holds it. Climb 1 fold "
                "to its enclosing Region. Return with that place's living "
                "name — the words it is called by."),
        answer="still rain continuum", hints=["Travel outward."],
        max_attempts=4, difficulty=2)
    fields.update(changes)
    return fields


def _pin_legacy(seed, node, **changes):
    data = _legacy(node, **changes)
    data["kind"] = data["kind"].name
    puzzle_content.pin(seed, node.name, 0, 1, data, [])
    return data


class TestOpenedLookupsAreSucceeded:
    SEED = 4711

    def _room(self, locked=False):
        root = generate_node_hierarchy(seed=self.SEED)
        return next(n for n in _walk(root, []) if n.level == "Room"
                    and bool(n.properties.get("locked")) == locked)

    def test_an_unsolved_lookup_is_replaced_and_its_row_kept(self):
        room = self._room()
        old = _pin_legacy(self.SEED, room)
        served = instances.get_puzzle(self.SEED, room)
        assert not instances.retired(served)
        assert served.kind is not PuzzleKind.NAVIGATION
        again = instances.get_puzzle(self.SEED, room)
        assert (again.name, again.prompt, again.answer) == (
            served.name, served.prompt, served.answer)
        assert instances.peek_puzzle(self.SEED, room).name == served.name
        # The pinned row is read, never rewritten.
        assert json.loads(puzzle_content.read(
            self.SEED, room.name, 0)[1])["prompt"] == old["prompt"]

    def test_a_solved_lookup_stays_as_it_was_answered(self):
        room = self._room()
        old = _pin_legacy(self.SEED, room)
        persistence.record_mutation(
            self.SEED, room.name, "PUZZLE_SOLVED", "Ada",
            {"puzzle": old["name"], "contributors": ["Ada"]},
            actor_identity="ada-id")
        served = instances.get_puzzle(self.SEED, room)
        assert served.name == old["name"] and served.answer == old["answer"]

    def test_an_unsolved_region_weather_seal_becomes_a_code(self):
        room = self._room(locked=True)
        _pin_legacy(
            self.SEED, room, name="The Sealed Room", kind=PuzzleKind.LOCK,
            prompt=(f"{room.name} is sealed. The lock listens for a truth "
                    "about the region that holds it: name its weather, and "
                    "the way opens."),
            answer="rain")
        served = instances.get_puzzle(self.SEED, room)
        assert served.kind is PuzzleKind.LOCK
        assert codes_that_fit(served.prompt) == [served.answer]
        assert "is sealed" not in served.prompt

    def _legacy_seal(self, room):
        return _pin_legacy(
            self.SEED, room, name="The Sealed Room", kind=PuzzleKind.LOCK,
            prompt=(f"{room.name} is sealed. The lock listens for a truth "
                    "about the region that holds it: name its weather, and "
                    "the way opens."),
            answer="rain")

    def test_a_replaced_seal_keeps_nothing_recorded_against_the_old_one(self):
        """Attempts, solves and the stale-question check go by question
        name, and a seal is "The Sealed Room" before and after."""
        room = self._room(locked=True)
        old = self._legacy_seal(room)
        served = instances.get_puzzle(self.SEED, room)
        assert served.name != old["name"]
        assert served.name.startswith("The Sealed Room")
        assert instances.peek_puzzle(self.SEED, room).name == served.name
        # Solving the replacement is not read as a solve of the retired
        # question, which would bring the retired question back.
        persistence.record_mutation(
            self.SEED, room.name, "PUZZLE_SOLVED", "Ada",
            {"puzzle": served.name, "contributors": ["Ada"]},
            actor_identity="ada-id")
        assert persistence.get_puzzle_solve(self.SEED, room.name, served.name)
        assert not persistence.get_puzzle_solve(self.SEED, room.name, old["name"])
        for read in (instances.get_puzzle, instances.peek_puzzle):
            again = read(self.SEED, room)
            assert (again.name, again.prompt) == (served.name, served.prompt)

    def test_a_seal_solved_before_the_change_stays_solved(self):
        room = self._room(locked=True)
        old = self._legacy_seal(room)
        persistence.record_mutation(
            self.SEED, room.name, "PUZZLE_SOLVED", "Ada",
            {"puzzle": old["name"], "contributors": ["Ada"]},
            actor_identity="ada-id")
        for read in (instances.get_puzzle, instances.peek_puzzle):
            assert read(self.SEED, room).prompt == old["prompt"]

    def test_a_seal_never_opened_before_keeps_its_plain_name(self):
        room = self._room(locked=True)
        assert instances.peek_puzzle(self.SEED, room).name == "The Sealed Room"
        assert instances.get_puzzle(self.SEED, room).name == "The Sealed Room"

    @pytest.mark.parametrize("changes, gone", [
        (dict(name="The Ancestral Compass of the Room", kind=PuzzleKind.LOGIC), True),
        (dict(name="The Lineage Sigil of the Object", kind=PuzzleKind.LOCK), True),
        (dict(name="The Bond of the Atom", kind=PuzzleKind.LOCK), True),
        (dict(name="The Room Inscription", kind=PuzzleKind.CIPHER,
              prompt="An inscription, each letter turned forward 3 places "
                     "through the alphabet: HFKR. Read what it says."), True),
        (dict(name="The Room Progression", kind=PuzzleKind.PATTERN,
              prompt="A pattern pulses: 2, 4, 6, 8, ?"), False),
        (dict(name="The Jumbled Room Word", kind=PuzzleKind.ANAGRAM), False),
    ])
    def test_which_pinned_families_are_retired(self, changes, gone):
        node = SpatialNode(name="Quiet Hall", level="Room")
        assert instances.retired(Puzzle(**_legacy(node, **changes))) is gone


# ── Number patterns: the next term inferred from the shown terms alone ───────

def _say(term):
    out, i = "", 0
    while i < len(term):
        j = i
        while j < len(term) and term[j] == term[i]:
            j += 1
        out += f"{j - i}{term[i]}"
        i = j
    return out


def _is_prime(n):
    return n > 1 and all(n % d for d in range(2, int(n ** 0.5) + 1))


def _next_prime(n):
    n += 1
    while not _is_prime(n):
        n += 1
    return n


def _over_primes(t):
    for k in range(2, 5):
        for offset in range(4):
            under = [(x - offset) / k for x in t]
            if all(u == int(u) and _is_prime(int(u)) for u in under) and all(
                    _next_prime(int(a)) == int(b) for a, b in zip(under, under[1:])):
                return _next_prime(int(under[-1])) * k + offset
    raise AssertionError(t)


def _cube_less(t):
    n = next(n for n in range(1, 10) if n ** 3 - n == t[0])
    assert t == [(n + i) ** 3 - (n + i) for i in range(len(t))]
    return (n + len(t)) ** 3 - (n + len(t))


# The first hint names the kind of rule; the continuation is worked from the
# printed terms only, never from the stored answer or the last hint.
_CONTINUE = {
    "Two different gaps take turns.":
        lambda t: t[-1] + (t[-2] - t[-3]),
    "Each term is a whole number multiplied by itself.":
        lambda t: (round(t[-1] ** 0.5) + 1) ** 2,
    "Two separate runs are dealt in turn, one rising and one falling.":
        lambda t: t[-2] + (t[-2] - t[-4]),
    "The gaps themselves form a simple run.":
        lambda t: t[-1] + (t[-1] - t[-2]) + ((t[-1] - t[-2]) - (t[-2] - t[-3])),
    "Each term is made from the one before by the same two steps.":
        lambda t: 2 * t[-1] + (t[1] - 2 * t[0]),
    "Beneath the terms lies a run of numbers that nothing divides but one and themselves.":
        _over_primes,
    "Each term is built from the two that came before it.":
        lambda t: t[-1] + t[-2],
    "Do not calculate. Read each term aloud, digit by digit.":
        lambda t: int(_say(str(t[-1]))),
    "Each term is a little less than a perfect cube.":
        _cube_less,
}


@pytest.fixture(scope="module")
def patterns():
    found = []
    for seed in (382, 42):
        for node in _walk(generate_node_hierarchy(seed=seed), []):
            puzzle = build_puzzle(node)
            if puzzle.name.endswith("Progression"):
                found.append(puzzle)
    return found


class TestRenewalAsksAnew:
    def test_a_renewed_riddle_or_rhyme_is_never_the_one_just_answered(self):
        """Riddles are dealt by position, not by the RNG, so only the
        renewal epoch can move a place along the pool."""
        compared = 0
        for node in _walk(generate_node_hierarchy(seed=382), []):
            asked = [build_puzzle(node, epoch) for epoch in range(6)]
            for before, after in zip(asked, asked[1:]):
                if puzzle_family(before) in ("riddle", "scale_rhyme") and (
                        puzzle_family(after) == puzzle_family(before)):
                    compared += 1
                    assert (after.prompt, after.answer) != (
                        before.prompt, before.answer), node.name
        assert compared >= 100

    @pytest.mark.parametrize("pool", [riddles.RIDDLES, riddles.SCALE_RHYMES])
    def test_a_place_goes_through_the_whole_pool_before_repeating(self, pool):
        from puzzles import originals
        parent = SpatialNode(name="Fen", level="Region")
        node = SpatialNode(name="Quiet Hall", level="Room")
        node.parent = parent
        dealt = [originals._dealt(node, pool, "riddle", epoch)
                 for epoch in range(len(pool))]
        assert len(set(dealt)) == len(pool)


class TestNumberPatterns:
    def test_the_stored_answer_is_what_the_printed_terms_continue_to(self, patterns):
        seen = set()
        for puzzle in patterns:
            terms = [int(x) for x in re.search(
                r": ([\d, ]+), \?", puzzle.prompt).group(1).split(", ")]
            rule = puzzle.hints[0]
            seen.add(rule)
            assert is_correct(puzzle, str(_CONTINUE[rule](terms))), puzzle.prompt
        assert seen == set(_CONTINUE)

    def test_the_last_hint_of_alternating_gaps_names_the_gap_that_follows(self, patterns):
        from puzzles.classics import spell
        turns = [p for p in patterns if p.hints[0] == "Two different gaps take turns."]
        assert len(turns) >= 20
        for puzzle in turns:
            terms = [int(x) for x in re.search(
                r": ([\d, ]+), \?", puzzle.prompt).group(1).split(", ")]
            assert puzzle.hints[-1] == (
                f"The gap that comes next is {spell(terms[-2] - terms[-3])}.")


# ── Over HTTP ────────────────────────────────────────────────────────────────

@pytest.fixture
def served():
    from server import _Handler, _ThreadedServer
    server = _ThreadedServer(("127.0.0.1", 0), _Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_address[1]}"

    def get(node):
        url = (f"{base}/puzzle?seed=42&depth=11&node_name="
               f"{urllib.request.quote(node.name)}")
        with urllib.request.urlopen(url) as resp:
            return json.loads(resp.read())

    def attempt(node, answer):
        body = json.dumps({"seed": 42, "depth": 11, "node_name": node.name,
                           "answer": answer, "player_name": "Ada"}).encode()
        req = urllib.request.Request(
            f"{base}/puzzle/attempt", data=body,
            headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req) as resp:
            return json.loads(resp.read())

    yield get, attempt
    server.shutdown()


class TestOverHttp:
    def _first(self, census, family, index=0):
        return census[family][index]

    def test_a_board_is_served_and_any_solution_is_accepted(self, census, served):
        get, attempt = served
        node, puzzle = self._first(census, "lamps")
        shown = get(node)
        assert shown["mode"] == "lamps" and shown["kind"] == "BOARD"
        assert shown["board"] == puzzle.board
        assert shown["max_moves"] == boards.MAX_MOVES
        assert "answer" not in shown
        assert puzzle.answer not in json.dumps(shown)
        missed = attempt(node, "a1")
        assert missed["correct"] is False and missed["result"] == "UNSOLVED"
        solved = attempt(node, " ".join(reversed(puzzle.answer.split())))
        assert solved["correct"] is True and solved["result"] == "SOLVED"

    def test_a_text_question_serves_no_board(self, census, served):
        get, _ = served
        node, _puzzle = self._first(census, "codebreaker")
        shown = get(node)
        assert shown["board"] is None and shown["mode"] == ""
        assert shown["max_moves"] is None

    def test_a_resonant_miss_hears_its_letters_back(self, census, served):
        get, attempt = served
        node, puzzle = self._first(census, "resonant_word")
        word = puzzle.answer
        guess = word[::-1] if word[::-1] != word else word[1:] + word[0]
        heard = attempt(node, guess)
        assert heard["correct"] is False
        assert heard["hint"].startswith(f"{guess.upper()} echoes.")
        assert word not in heard["hint"].lower().split()
        assert attempt(node, word.upper())["correct"] is True

    def test_two_word_answers_are_accepted_in_either_order(self, census, served):
        _, attempt = served
        node, puzzle = self._first(census, "witnesses")
        swapped = " and ".join(reversed(puzzle.answer.split()))
        assert attempt(node, swapped)["correct"] is True
