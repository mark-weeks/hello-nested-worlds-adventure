# puzzles/types.py

from dataclasses import dataclass, field
from enum import Enum, auto
from typing import List, Optional


class PuzzleKind(Enum):
    RIDDLE = auto()       # Answer a question correctly
    SEQUENCE = auto()     # Enter items in the right order
    CIPHER = auto()       # Decode an encoded message
    LOCK = auto()         # Supply the correct key/code
    PATTERN = auto()      # Identify or complete a numeric/symbolic pattern
    LOGIC = auto()        # Deductive or lateral thinking puzzle
    ANAGRAM = auto()      # Unscramble letters to form a word or phrase
    NAVIGATION = auto()   # Retired: no generator serves it. Kept so a
                          # question pinned before its retirement still decodes.
    PREDICTION = auto()   # Forecast the deterministic engine's behavior
    DEDUCTION = auto()    # Narrow a hidden answer from clues or feedback
    STRATEGY = auto()     # Plan moves ahead: games, measures, routes
    BOARD = auto()        # Work a small board to its goal state


class PuzzleResult(Enum):
    UNSOLVED = auto()
    SOLVED = auto()
    FAILED = auto()


@dataclass
class Puzzle:
    name: str
    kind: PuzzleKind
    prompt: str
    answer: str                          # canonical correct answer (lowercased)
    hints: List[str] = field(default_factory=list)
    max_attempts: int = 3
    # 1 (gentle) … 4 (hard). A property of the individual puzzle, not the scale
    # it sits at — traversal is non-linear, so difficulty is distributed across
    # every scale rather than rising with depth. Surfaced to the client so a
    # player can choose their own challenge while exploring.
    difficulty: int = 2
    # How a guess is judged (puzzles/judge.py). "" compares the guess with
    # `answer`; "set" ignores word order and "sequence" keeps it; "among"
    # marks an answer that is one of the things the question names;
    # "resonance" also answers a miss with letter feedback; a board mode
    # replays the guess on `board`.
    mode: str = ""
    # A board puzzle's public starting state, served to the client as it
    # is. It never holds the solution.
    board: Optional[dict] = None
    attempts: int = 0
    result: PuzzleResult = PuzzleResult.UNSOLVED

    def attempt(self, guess: str) -> PuzzleResult:
        if self.result != PuzzleResult.UNSOLVED:
            return self.result

        self.attempts += 1
        from puzzles.judge import is_correct
        if is_correct(self, guess):
            self.result = PuzzleResult.SOLVED
        elif self.attempts >= self.max_attempts:
            self.result = PuzzleResult.FAILED

        return self.result

    def hint(self) -> Optional[str]:
        if not self.hints or self.attempts < 1:
            return None
        idx = min(self.attempts, len(self.hints)) - 1
        return self.hints[idx]

    @property
    def solved(self) -> bool:
        return self.result == PuzzleResult.SOLVED

    @property
    def failed(self) -> bool:
        return self.result == PuzzleResult.FAILED


# Attempts grow with difficulty so a harder puzzle is not also a stingier one.
ATTEMPTS_BY_DIFFICULTY = {1: 3, 2: 4, 3: 4, 4: 5}
