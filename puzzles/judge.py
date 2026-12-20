"""How a guess is judged, and what a miss hears back.

One place decides correctness for every client: the HTTP attempt endpoint,
the CLI loop and the tests all ask here. A text answer is compared after
light normalising; a board answer is a list of moves, replayed on the
puzzle's public board, so any sequence that reaches the goal is accepted
and the stored `answer` is only one such sequence.
"""
from __future__ import annotations

import re

from puzzles import boards
from puzzles.types import Puzzle

_EDGE_PUNCTUATION = " \t\r\n.,;:!?\"'"
_JOINERS = {"and", "then"}


def normalise(text: str) -> str:
    """Lower-case, trim surrounding punctuation, collapse inner spaces."""
    return " ".join(str(text).lower().strip(_EDGE_PUNCTUATION).split())


def _words(text: str) -> list[str]:
    return [w for w in re.findall(r"[a-z0-9']+", str(text).lower())
            if w not in _JOINERS]


def is_correct(puzzle: Puzzle, guess: str) -> bool:
    mode = puzzle.mode
    if mode in boards.MODES:
        return boards.solves(puzzle.board or {}, mode, guess)
    answer = normalise(puzzle.answer)
    given = normalise(guess)
    if mode == "set":
        return sorted(_words(given)) == sorted(_words(answer))
    if mode == "sequence":
        # An ordered list of names or digits: separators are free.
        return _words(given) == _words(answer)
    if " " not in answer:
        # A single mark: "4 2 5" and "425" are the same code.
        given = given.replace(" ", "")
    return given == answer


def feedback(puzzle: Puzzle, guess: str) -> str | None:
    """What a wrong guess hears back, for the modes that answer a miss.

    Resonance tells which letters of the guess sit true, which belong
    elsewhere in the word and which are absent. It is information the
    puzzle is built to give; it never prints the word.
    """
    if puzzle.mode != "resonance":
        return None
    answer = normalise(puzzle.answer)
    given = normalise(guess).replace(" ", "")
    if not given.isalpha() or len(given) != len(answer):
        return (f"The place only answers a word of {len(answer)} letters; "
                "that one drew no echo.")
    marks = [""] * len(answer)
    spare: dict[str, int] = {}
    for index, (g, a) in enumerate(zip(given, answer)):
        if g == a:
            marks[index] = "true"
        else:
            spare[a] = spare.get(a, 0) + 1
    for index, g in enumerate(given):
        if marks[index]:
            continue
        if spare.get(g):
            spare[g] -= 1
            marks[index] = "elsewhere"
        else:
            marks[index] = "silent"

    def said(kind: str) -> str:
        letters = [f"{g.upper()} ({index + 1})"
                   for index, g in enumerate(given) if marks[index] == kind]
        return ", ".join(letters) if letters else "none"

    return (f"{given.upper()} echoes. Ringing true in place: {said('true')}. "
            f"Ringing, but elsewhere in the word: {said('elsewhere')}. "
            f"Silent: {said('silent')}.")
