"""Classic puzzle forms, generated per place and checked by a solver.

Every maker here is a pure function of the RNG it is handed (seeded from
the place's identity by the caller) and returns one puzzle with exactly one
answer: each instance is solved by exhaustive search before it is served,
and clues that the search shows to be redundant are dropped. None of them
asks the player to look anything up; what the question states is all that
is needed.

Numbers in a question are spelled out where a digit could collide with a
numeric answer, because the leak screen reads digits in the prompt as
tokens (see generators._answer_leaks).
"""
from __future__ import annotations

import functools
import itertools
import random
from collections import deque

from multiverse.node import SpatialNode
from puzzles import letter_sums
from puzzles.types import ATTEMPTS_BY_DIFFICULTY, Puzzle, PuzzleKind

_ONES = ("zero one two three four five six seven eight nine ten eleven "
         "twelve thirteen fourteen fifteen sixteen seventeen eighteen "
         "nineteen").split()
_TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split()
_ORDINALS = ("first", "second", "third", "fourth", "fifth", "sixth")


def spell(n: int) -> str:
    """0–99 as a word, so a question's numbers are not digit tokens."""
    if n < 20:
        return _ONES[n]
    tens, ones = divmod(n, 10)
    return _TENS[tens - 2] + (f"-{_ONES[ones]}" if ones else "")


def listed(items: list[str]) -> str:
    """"a", "a and b", "a, b and c"."""
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + " and " + items[-1]


# Invented names for the figures inside a question. None is a traveler of
# the world's cast, so a puzzle never seems to speak about a real presence.
NAMES = ("Ambra", "Corwen", "Dessa", "Ilvar", "Maro", "Nyss", "Orrin",
         "Pell", "Quill", "Rhea", "Soren", "Tamsin", "Ulla", "Wren",
         "Yarrow", "Zeph")

# Where a question's small scene is set, by the scale it is asked at.
# Flavour only: the scale never changes how hard the question is.
_SITES = {
    "cosmic": ("void", "filament", "halo", "nebula", "rift", "corona",
               "cluster", "shoal", "spur", "gyre", "wake", "veil"),
    "world": ("shore", "ridge", "delta", "canyon", "glacier", "steppe",
              "marsh", "plateau", "reef", "dune", "tundra", "crater"),
    "interior": ("hearth", "well", "rafters", "cellar", "loft", "stair",
                 "alcove", "vault", "gallery", "pantry", "landing", "niche"),
    "matter": ("lattice", "seam", "facet", "node", "shell", "core",
               "ring", "bridge", "edge", "vertex", "pore", "fold"),
}
_SITE_GROUP = {
    "Multiverse": "cosmic", "Universe": "cosmic", "Galaxy": "cosmic",
    "Planetary System": "cosmic", "Planet": "world", "Region": "world",
    "Room": "interior", "Object": "interior", "Molecule": "matter",
    "Atom": "matter", "SubatomicParticle": "matter",
}
_RELICS = ("lantern", "mirror", "compass", "bell", "key", "map", "flute",
           "lens", "seed", "thread", "coin", "feather")


def sites(node: SpatialNode, rng: random.Random, count: int) -> list[str]:
    """`count` place-words for a scene, none of them in the node's name."""
    bank = [w for w in _SITES[_SITE_GROUP.get(node.level, "interior")]
            if w not in node.name.lower()]
    return rng.sample(bank, count)


def _names(node: SpatialNode, rng: random.Random, count: int) -> list[str]:
    bank = [n for n in NAMES if n.lower() not in node.name.lower()]
    return sorted(rng.sample(bank, count))


def _attempts(difficulty: int) -> int:
    return ATTEMPTS_BY_DIFFICULTY[difficulty]


# ── Codebreaker ──────────────────────────────────────────────────────────────

_CODE_SHAPE = {1: (3, 5), 2: (3, 6), 3: (4, 6), 4: (4, 7)}   # length, symbols


def _score(code: tuple[int, ...], guess: tuple[int, ...]) -> tuple[int, int]:
    placed = sum(a == b for a, b in zip(code, guess))
    return placed, len(set(code) & set(guess)) - placed


def code_and_tries(rng: random.Random, difficulty: int,
                   ) -> tuple[str, list[tuple[str, int, int]], int, int]:
    """A hidden code and the scored tries that leave it the only candidate.

    Returns (code, [(try, in place, misplaced)], length, symbols).
    """
    length, symbols = _CODE_SHAPE[difficulty]
    every = list(itertools.permutations(range(1, symbols + 1), length))
    code = rng.choice(every)
    left = every
    tries: list[tuple[tuple[int, ...], tuple[int, int]]] = []
    while len(left) > 1:
        guess = rng.choice(every)
        scored = _score(code, guess)
        if guess == code or scored[0] >= length - (length > 3):
            continue  # a try that close gives the code away
        narrowed = [c for c in left if _score(c, guess) == scored]
        if len(narrowed) < len(left):
            tries.append((guess, scored))
            left = narrowed
    # Drop any try the rest make redundant, earliest first.
    index = 0
    while index < len(tries):
        rest = tries[:index] + tries[index + 1:]
        if sum(all(_score(c, g) == s for g, s in rest) for c in every) == 1:
            tries = rest
        else:
            index += 1
    rng.shuffle(tries)
    return ("".join(map(str, code)),
            [(" ".join(map(str, g)), s[0], s[1]) for g, s in tries],
            length, symbols)


def _count_word(n: int) -> str:
    return "none" if n == 0 else spell(n)


def code_clauses(tries: list[tuple[str, int, int]]) -> str:
    return "; ".join(
        f"{shown}: {_count_word(placed)} in place, "
        f"{_count_word(misplaced)} misplaced"
        for shown, placed, misplaced in tries)


def code_hints(code: str, difficulty: int) -> list[str]:
    hints = [
        "\"In place\" counts digits of a try that are right where they "
        "stand. \"Misplaced\" counts digits that belong to the code but "
        "sit somewhere else in it.",
        "Find a digit the tries rule out entirely, then see which "
        "positions each remaining digit can still take.",
        f"The code begins with {spell(int(code[0]))}.",
    ]
    if difficulty >= 3:
        hints.append(f"The code ends with {spell(int(code[-1]))}.")
    return hints


def make_codebreaker(node: SpatialNode, rng: random.Random,
                     difficulty: int) -> Puzzle:
    code, tries, length, symbols = code_and_tries(rng, difficulty)
    return Puzzle(
        name=f"The Tumbler Code of the {node.level}",
        kind=PuzzleKind.DEDUCTION,
        prompt=(f"A tumbler set into {node.name} holds a code of "
                f"{spell(length)} different digits, each from 1 to "
                f"{symbols}. Earlier hands left their tries and what the "
                f"tumbler answered. {code_clauses(tries)}. Give the code."),
        answer=code,
        hints=code_hints(code, difficulty),
        max_attempts=_attempts(difficulty),
        difficulty=difficulty,
    )


# ── Truth and lies ───────────────────────────────────────────────────────────

_WITNESS_SHAPE = {1: (3, 4), 2: (4, 5), 3: (4, 6), 4: (5, 6)}  # keepers, sites


def make_witnesses(node: SpatialNode, rng: random.Random,
                   difficulty: int) -> Puzzle | None:
    count, site_count = _WITNESS_SHAPE[difficulty]
    keepers = _names(node, rng, count)
    places = sites(node, rng, site_count)
    for _ in range(300):
        # A statement is ("in", site), ("out", site), ("liar", keeper) or
        # ("true", keeper). Statements about another keeper appear only
        # from the third difficulty up.
        said = []
        for speaker in range(count):
            roll = rng.random()
            if difficulty >= 3 and roll < 0.4:
                other = rng.choice([k for k in range(count) if k != speaker])
                said.append((rng.choice(("liar", "true")), other))
            else:
                said.append((rng.choice(("in", "out", "out")),
                             rng.randrange(site_count)))

        def holds(statement, honest, site):
            kind, about = statement
            if kind == "in":
                return about == site
            if kind == "out":
                return about != site
            return (about != honest) if kind == "liar" else (about == honest)

        worlds = [(honest, site)
                  for honest in range(count) for site in range(site_count)
                  if all(holds(said[k], honest, site) == (k == honest)
                         for k in range(count))]
        if len(worlds) != 1:
            continue
        honest, site = worlds[0]
        # Not a question one statement settles: no keeper may name the
        # true site outright unless that keeper is one of the liars' foils.
        if said[honest] == ("in", site):
            continue
        break
    else:
        return None

    def voiced(statement) -> str:
        kind, about = statement
        if kind == "in":
            return f"The key lies in the {places[about]}."
        if kind == "out":
            return f"The key is not in the {places[about]}."
        if kind == "liar":
            return f"{keepers[about]} is lying."
        return f"{keepers[about]} tells the truth."

    lines = " ".join(f"{keepers[k]}: \"{voiced(said[k])}\""
                     for k in range(count))
    answer = f"{keepers[honest].lower()} {places[site]}"
    return Puzzle(
        name=f"The Witnesses of the {node.level}",
        kind=PuzzleKind.DEDUCTION,
        prompt=(f"{spell(count).capitalize()} keepers guard a key at "
                f"{node.name}. Exactly one of them tells the truth; every "
                f"other says only what is false. The key lies in one of "
                f"these: the {listed(places)}. {lines} Name the honest "
                "keeper and where the key lies."),
        answer=answer,
        hints=[
            "Suppose one keeper is the honest one and see whether exactly "
            "that one statement, and no other, can be true.",
            "A place for the key must make one voice true and all the "
            "rest false at once.",
            f"The honest keeper's name begins with '{keepers[honest][0]}'.",
        ],
        max_attempts=_attempts(difficulty),
        difficulty=difficulty,
        mode="set",
    )


# ── Logic grid: the order of arrivals ────────────────────────────────────────

def make_ledger(node: SpatialNode, rng: random.Random,
                difficulty: int) -> Puzzle | None:
    people = _names(node, rng, 4)
    with_relics = difficulty >= 3
    relics = rng.sample([r for r in _RELICS if r not in node.name.lower()], 4)
    orders = list(itertools.permutations(range(4)))
    # A world is (position of each person, relic of each person).
    worlds = ([(o, r) for o in orders for r in orders] if with_relics
              else [(o, None) for o in orders])
    truth = rng.choice(worlds)
    if sorted(range(4), key=lambda p: truth[0][p]) == [0, 1, 2, 3]:
        return None  # arrival order equals the alphabetical listing

    def bearer(world, relic):
        return world[1].index(relic)

    clues: list[tuple[str, object]] = []
    pairs = [(a, b) for a in range(4) for b in range(4) if a != b]
    for a, b in pairs:
        clues.append((f"{people[a]} arrived before {people[b]}.",
                      lambda w, a=a, b=b: w[0][a] < w[0][b]))
        clues.append((f"{people[a]} arrived directly after {people[b]}.",
                      lambda w, a=a, b=b: w[0][a] == w[0][b] + 1))
        clues.append((f"{people[a]} and {people[b]} did not arrive one "
                      "after the other.",
                      lambda w, a=a, b=b: abs(w[0][a] - w[0][b]) != 1))
    for a in range(4):
        clues.append((f"{people[a]} was neither first nor last.",
                      lambda w, a=a: w[0][a] in (1, 2)))
        clues.append((f"{people[a]} was not first.",
                      lambda w, a=a: w[0][a] != 0))
        clues.append((f"{people[a]} was not last.",
                      lambda w, a=a: w[0][a] != 3))
    if with_relics:
        for relic in range(4):
            for a in range(4):
                clues.append((
                    f"{people[a]} did not carry the {relics[relic]}.",
                    lambda w, a=a, relic=relic: w[1][a] != relic))
                clues.append((
                    f"Whoever carried the {relics[relic]} arrived before "
                    f"{people[a]}.",
                    lambda w, a=a, relic=relic:
                        w[0][bearer(w, relic)] < w[0][a]))
                clues.append((
                    f"Whoever carried the {relics[relic]} arrived directly "
                    f"after {people[a]}.",
                    lambda w, a=a, relic=relic:
                        w[0][bearer(w, relic)] == w[0][a] + 1))
            for place in range(4):
                clues.append((
                    f"The {relics[relic]} arrived {_ORDINALS[place]}.",
                    lambda w, relic=relic, place=place:
                        w[0][bearer(w, relic)] == place))
            for other in range(relic + 1, 4):
                clues.append((
                    f"The {relics[relic]} arrived before the "
                    f"{relics[other]}.",
                    lambda w, relic=relic, other=other:
                        w[0][bearer(w, relic)] < w[0][bearer(w, other)]))
    true_clues = [c for c in clues if c[1](truth)]
    rng.shuffle(true_clues)
    left, chosen = worlds, []
    for text, test in true_clues:
        narrowed = [w for w in left if test(w)]
        if len(narrowed) < len(left):
            chosen.append((text, test))
            left = narrowed
        # The question asks only for the order, so stop once every
        # remaining world agrees on it.
        if len({w[0] for w in left}) == 1:
            break
    else:
        return None
    index = 0
    while index < len(chosen):
        rest = chosen[:index] + chosen[index + 1:]
        if len({w[0] for w in worlds if all(t(w) for _, t in rest)}) == 1:
            chosen = rest
        else:
            index += 1
    if len(chosen) < 3:
        return None
    arrival = sorted(range(4), key=lambda p: truth[0][p])
    answer = " ".join(people[p].lower() for p in arrival)
    carried = (f" Each carried one thing: a {listed(relics)}, in no stated "
               "order." if with_relics else "")
    return Puzzle(
        name=f"The Arrivals at the {node.level}",
        kind=PuzzleKind.LOGIC,
        prompt=(f"Four travelers reached {node.name} one at a time: "
                f"{listed(people)} (named here by alphabet, not by "
                f"arrival).{carried} "
                + " ".join(text for text, _ in chosen)
                + " Give the four names in the order they arrived."),
        answer=answer,
        hints=[
            "Draw four places in a row and cross out where each traveler "
            "cannot stand.",
            "The statements about who came directly after whom tie two "
            "travelers into a pair; place the pairs first.",
            f"The first to arrive has a name beginning with "
            f"'{people[arrival[0]][0]}'.",
        ],
        max_attempts=_attempts(difficulty),
        difficulty=difficulty,
        mode="sequence",
    )


# ── Measures: the two vessels ────────────────────────────────────────────────

_MEASURE_SHAPE = {1: (7, 4, 6), 2: (9, 6, 8), 3: (12, 8, 12), 4: (15, 12, 30)}


def _fewest_acts(small: int, large: int, target: int,
                 start: tuple[int, int] = (0, 0)) -> tuple[int, str] | None:
    """Fewest fills, empties and pours to hold `target`, and the first act."""
    seen = {start: (None, "")}
    queue = deque([start])
    while queue:
        a, b = queue.popleft()
        if target in (a, b):
            steps, first, at = 0, "", (a, b)
            while seen[at][0] is not None:
                first = seen[at][1]
                at = seen[at][0]
                steps += 1
            return steps, first
        to_b, to_a = min(a, large - b), min(b, small - a)
        for state, act in (((small, b), "small"), ((a, large), "large"),
                           ((0, b), "empty"), ((a, 0), "empty"),
                           ((a - to_b, b + to_b), "pour"),
                           ((a + to_a, b - to_a), "pour")):
            if state not in seen:
                seen[state] = ((a, b), act)
                queue.append(state)
    return None


@functools.lru_cache(maxsize=None)
def _measure_options(difficulty: int) -> tuple[tuple[int, int, int, int, str, bool], ...]:
    limit, low, high = _MEASURE_SHAPE[difficulty]
    options = []
    for large in range(4, limit + 1):
        for small in range(3, large):
            if any(small % d == 0 and large % d == 0
                   for d in range(2, small + 1)):
                continue
            for target in range(1, large):
                if target in (small, large - small):
                    continue
                solved = _fewest_acts(small, large, target)
                if solved and low <= solved[0] <= high:
                    # Does filling either vessel first do equally well?
                    after = [_fewest_acts(small, large, target, first)
                             for first in ((small, 0), (0, large))]
                    tie = all(a and a[0] + 1 == solved[0] for a in after)
                    options.append((small, large, target, *solved, tie))
    return tuple(options)


def make_measures(node: SpatialNode, rng: random.Random,
                  difficulty: int) -> Puzzle | None:
    options = _measure_options(difficulty)
    if not options:
        return None
    small, large, target, acts, first, tie = rng.choice(options)
    first_hint = {
        "small": f"The shortest way begins by filling the vessel of "
                 f"{spell(small)}.",
        "large": f"The shortest way begins by filling the vessel of "
                 f"{spell(large)}.",
    }.get(first, "The shortest way begins with a fill.")
    if tie:
        first_hint = ("Either vessel may be filled first: both ways take "
                      "the same number of acts.")
    else:
        first_hint += " Starting with the other vessel takes longer."
    return Puzzle(
        name=f"The Measures of the {node.level}",
        kind=PuzzleKind.STRATEGY,
        prompt=(f"Two unmarked vessels stand by a spring at {node.name}: "
                f"one holds exactly {spell(small)} measures, the other "
                f"{spell(large)}. Filling a vessel at the spring, emptying "
                "one out, or pouring one into the other until the first "
                "is empty or the second is full each counts as one act. "
                f"What is the fewest acts that leave exactly "
                f"{spell(target)} measure{'' if target == 1 else 's'} in "
                "one vessel? Answer with a "
                "number."),
        answer=str(acts),
        hints=[
            "Keep pouring in one direction only: fill one vessel, pour "
            "it into the other, and empty the other whenever it fills.",
            first_hint,
            f"It takes more than {spell(acts - 2)} acts and fewer than "
            f"{spell(acts + 2)}.",
        ],
        max_attempts=_attempts(difficulty),
        difficulty=difficulty,
    )


# ── Last stone ───────────────────────────────────────────────────────────────

def make_cairns(node: SpatialNode, rng: random.Random,
                difficulty: int) -> Puzzle:
    count = 2 if difficulty == 1 else 3
    top = {1: 30, 2: 45, 3: 60, 4: 90}[difficulty]
    cairns, takes = [], []
    while len(cairns) < count:
        most = rng.randint(3, 4 if difficulty == 1 else 6)
        last_loses = difficulty >= 3 and rng.random() < 0.5
        stones = rng.randint(most * 3, top)
        take = ((stones - 1) if last_loses else stones) % (most + 1)
        if take == 0 or (stones, most) in [(c[0], c[1]) for c in cairns]:
            continue
        cairns.append((stones, most, last_loses))
        takes.append(take)
    described = " ".join(
        f"The {_ORDINALS[i]} holds {spell(stones)} stones; a turn takes "
        f"from one to {spell(most)}; whoever takes the last stone "
        f"{'loses' if last_loses else 'wins'}."
        for i, (stones, most, last_loses) in enumerate(cairns))
    hints = [
        "Think backward from the end: which pile sizes can the player to "
        "move never escape?",
        "Where the last stone wins, leave a multiple of one more than the "
        "largest take."
        + (" Where the last stone loses, leave one more than such a "
           "multiple." if any(c[2] for c in cairns) else ""),
        f"At the first cairn, take {spell(takes[0])}.",
    ]
    return Puzzle(
        name=f"The Last Stone of the {node.level}",
        kind=PuzzleKind.STRATEGY,
        prompt=(f"{spell(count).capitalize()} cairns stand at {node.name}. "
                "At each, you and the place take turns removing stones, "
                f"and you move first. {described} How many stones must "
                "your opening turn take at each cairn so that you cannot "
                f"be beaten? Answer with {spell(count)} digits, in order."),
        answer="".join(str(t) for t in takes),
        hints=hints,
        max_attempts=_attempts(difficulty),
        difficulty=difficulty,
    )


# ── Letter sums ──────────────────────────────────────────────────────────────

def make_letter_sum(node: SpatialNode, rng: random.Random,
                    difficulty: int) -> Puzzle:
    pool = letter_sums.GENTLE if difficulty <= 2 else letter_sums.HARD
    first, second, total, key = rng.choice(pool)
    digit = {key[i]: key[i + 1] for i in range(0, len(key), 2)}
    asked = rng.choice((first, second, total))
    answer = "".join(digit[ch] for ch in asked)
    # Give away letters the asked word does not need first, then one it does.
    spare = [ch for ch in sorted(digit) if ch not in asked]
    rng.shuffle(spare)
    own = rng.choice(sorted(set(asked)))
    reveal = (spare + [own])[:2] if spare else [own]
    hints = [
        "Each column adds like ordinary sums, with a carry of at most "
        "one. Start where a column forces a carry, often the leftmost.",
    ] + [f"The letter {ch.upper()} stands for {spell(int(digit[ch]))}."
         for ch in reveal]
    if difficulty >= 3 and own not in reveal:
        hints.append(
            f"The letter {own.upper()} stands for {spell(int(digit[own]))}.")
    return Puzzle(
        name=f"The Letter Sum of the {node.level}",
        kind=PuzzleKind.LOGIC,
        prompt=(f"A sum is cut into {node.name}: {first.upper()} + "
                f"{second.upper()} = {total.upper()}. Every letter stands "
                "for one digit, no two letters share a digit, and no word "
                f"begins with zero. What number is {asked.upper()}?"),
        answer=answer,
        hints=hints,
        max_attempts=_attempts(difficulty),
        difficulty=difficulty,
    )
