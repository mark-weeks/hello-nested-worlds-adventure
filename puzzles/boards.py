"""Board puzzles: a small public board worked to a goal by moves.

Three boards, each a pure function of its node's RNG:

  lamps  — pressing a lamp flips it and its orthogonal neighbours; light all.
  slide  — eight tiles and a gap on a 3×3 frame; restore reading order.
  paths  — turn channel tiles until the spring reaches the basin.

A board is born from its solved state by legal moves, so it is always
solvable. The stored answer is one solution; `solves` replays any guess on
the public board, so every sequence that reaches the goal is accepted and a
client can let a player work the board freely before submitting.

A guess is text in every client: cells are a column letter and a row
number ("a1" is the top-left cell), tiles are their numbers. The board
screen in the app only writes that text for the player.
"""
from __future__ import annotations

import random
import re

MODES = ("lamps", "slide", "paths")

MAX_MOVES = 400
_N, _E, _S, _W = 1, 2, 4, 8
_STEPS = ((_N, -1, 0, _S), (_E, 0, 1, _W), (_S, 1, 0, _N), (_W, 0, -1, _E))


def cell_name(row: int, col: int) -> str:
    return f"{chr(ord('a') + col)}{row + 1}"


def _cells(guess: str, size: int) -> list[tuple[int, int]] | None:
    """Parse "a1 c2 b3" (any separators) into (row, col) pairs."""
    tokens = re.findall(r"[a-z]\s*[0-9]+", str(guess).lower())
    leftover = re.sub(r"[a-z]\s*[0-9]+|[\s,;.>\-]+|and|then", "",
                      str(guess).lower())
    if leftover or not tokens or len(tokens) > MAX_MOVES:
        return None
    out = []
    for token in tokens:
        col = ord(token[0]) - ord("a")
        row = int(token[1:].strip()) - 1
        if not (0 <= row < size and 0 <= col < size):
            return None
        out.append((row, col))
    return out


# ── Lamps ────────────────────────────────────────────────────────────────────

def _press(grid: list[list[int]], row: int, col: int) -> None:
    size = len(grid)
    for r, c in ((row, col), (row - 1, col), (row + 1, col),
                 (row, col - 1), (row, col + 1)):
        if 0 <= r < size and 0 <= c < size:
            grid[r][c] ^= 1


def make_lamps(rng: random.Random, difficulty: int) -> tuple[dict, str, dict]:
    size = {1: 3, 2: 3, 3: 4, 4: 5}[difficulty]
    low, high = {1: (2, 3), 2: (3, 5), 3: (4, 7), 4: (6, 10)}[difficulty]
    while True:
        count = rng.randint(low, high)
        presses = rng.sample(
            [(r, c) for r in range(size) for c in range(size)], count)
        grid = [[1] * size for _ in range(size)]
        for row, col in presses:
            _press(grid, row, col)
        if sum(map(sum, grid)) <= size * size - 3:
            break
    board = {"type": "lamps", "size": size,
             "lit": ["".join(str(v) for v in row) for row in grid]}
    answer = " ".join(cell_name(r, c) for r, c in sorted(presses))
    return board, answer, {"presses": count,
                           "one": cell_name(*sorted(presses)[0])}


def _lamps_solved(board: dict, guess: str) -> bool:
    size = int(board.get("size", 0))
    moves = _cells(guess, size)
    if moves is None:
        return False
    grid = [[int(ch) for ch in row] for row in board.get("lit", [])]
    # A board that is not a full square has no goal to reach: an empty one
    # would otherwise count as all lit.
    if size < 1 or len(grid) != size or any(len(row) != size for row in grid):
        return False
    for row, col in moves:
        _press(grid, row, col)
    return all(all(row) for row in grid)


# ── Sliding tiles ────────────────────────────────────────────────────────────

def _slide(tiles: list[int], size: int, tile: int) -> bool:
    """Slide `tile` into the gap if it sits beside it."""
    if tile not in tiles or tile == 0:
        return False
    at, gap = tiles.index(tile), tiles.index(0)
    row, col = divmod(at, size)
    gap_row, gap_col = divmod(gap, size)
    if abs(row - gap_row) + abs(col - gap_col) != 1:
        return False
    tiles[at], tiles[gap] = tiles[gap], tiles[at]
    return True


def make_slide(rng: random.Random, difficulty: int) -> tuple[dict, str, dict]:
    size = 3
    goal = list(range(1, size * size)) + [0]
    walk = {1: 8, 2: 14, 3: 22, 4: 30}[difficulty]
    while True:
        tiles = list(goal)
        moved: list[int] = []
        for _ in range(walk):
            gap = tiles.index(0)
            row, col = divmod(gap, size)
            beside = [tiles[r * size + c]
                      for r, c in ((row - 1, col), (row + 1, col),
                                   (row, col - 1), (row, col + 1))
                      if 0 <= r < size and 0 <= c < size]
            if moved:
                beside = [t for t in beside if t != moved[-1]]
            tile = rng.choice(beside)
            _slide(tiles, size, tile)
            moved.append(tile)
        if sum(a != b for a, b in zip(tiles, goal)) >= min(5, walk // 2):
            break
    board = {"type": "slide", "size": size, "tiles": tiles}
    return (board, " ".join(str(t) for t in reversed(moved)),
            {"slides": walk, "first": moved[-1]})


def _slide_solved(board: dict, guess: str) -> bool:
    size = int(board.get("size", 0))
    text = str(guess).lower()
    if re.sub(r"[0-9]+|[\s,;.>\-]+|and|then", "", text):
        return False
    moves = [int(t) for t in re.findall(r"[0-9]+", text)]
    if not moves or len(moves) > MAX_MOVES:
        return False
    tiles = [int(t) for t in board.get("tiles", [])]
    if size < 1 or sorted(tiles) != list(range(size * size)):
        return False
    for tile in moves:
        if not _slide(tiles, size, tile):
            return False
    return tiles == list(range(1, size * size)) + [0]


# ── Turning paths ────────────────────────────────────────────────────────────

def turn(mask: int, times: int = 1) -> int:
    """Rotate a tile's openings clockwise by quarter turns."""
    for _ in range(times % 4):
        mask = ((mask << 1) & 15) | (mask >> 3)
    return mask


def _flows(tiles: list[int], size: int, source: int, sink: int) -> bool:
    seen, stack = {source}, [source]
    while stack:
        at = stack.pop()
        row, col = divmod(at, size)
        for way, d_row, d_col, back in _STEPS:
            r, c = row + d_row, col + d_col
            if not (tiles[at] & way) or not (0 <= r < size and 0 <= c < size):
                continue
            other = r * size + c
            if other not in seen and tiles[other] & back:
                seen.add(other)
                stack.append(other)
    return sink in seen


def _route(rng: random.Random, size: int) -> list[int]:
    """A self-avoiding walk from the top-left cell to the bottom-right."""
    goal = size * size - 1
    while True:
        path, at = [0], 0
        while at != goal:
            row, col = divmod(at, size)
            options = [r * size + c
                       for _, d_row, d_col, _ in _STEPS
                       for r, c in ((row + d_row, col + d_col),)
                       if 0 <= r < size and 0 <= c < size
                       and r * size + c not in path]
            if not options:
                break
            at = rng.choice(options)
            path.append(at)
        if at == goal and len(path) >= 2 * size:
            return path


def make_paths(rng: random.Random, difficulty: int) -> tuple[dict, str, dict]:
    size = {1: 3, 2: 4, 3: 4, 4: 5}[difficulty]
    shapes = (_N | _S, _N | _E, _N | _E | _S)   # channel, bend, fork
    while True:
        path = _route(rng, size)
        solved = [rng.choice(shapes) for _ in range(size * size)]
        for index, at in enumerate(path):
            mask = 0
            for other in path[max(0, index - 1):index] + path[index + 1:index + 2]:
                delta = other - at
                mask |= {-size: _N, 1: _E, size: _S, -1: _W}[delta]
            solved[at] = mask
        for at in range(size * size):
            if at not in path:
                solved[at] = turn(solved[at], rng.randrange(4))
        turns = [rng.randrange(4) if at in path else 0
                 for at in range(size * size)]
        tiles = [turn(mask, (4 - turns[at]) % 4)
                 for at, mask in enumerate(solved)]
        if sum(turns) >= 3 and not _flows(tiles, size, 0, size * size - 1):
            break
    board = {"type": "paths", "size": size, "tiles": tiles,
             "source": 0, "sink": size * size - 1}
    answer = " ".join(
        cell_name(*divmod(at, size))
        for at in range(size * size) for _ in range(turns[at]))
    return board, answer, {"route": len(path)}


def _paths_solved(board: dict, guess: str) -> bool:
    size = int(board.get("size", 0))
    moves = _cells(guess, size)
    if moves is None:
        return False
    tiles = [int(t) for t in board.get("tiles", [])]
    if size < 1 or len(tiles) != size * size:
        return False
    for row, col in moves:
        tiles[row * size + col] = turn(tiles[row * size + col])
    return _flows(tiles, size, int(board.get("source", 0)),
                  int(board.get("sink", size * size - 1)))


def solves(board: dict, mode: str, guess: str) -> bool:
    try:
        if mode == "lamps":
            return _lamps_solved(board, guess)
        if mode == "slide":
            return _slide_solved(board, guess)
        if mode == "paths":
            return _paths_solved(board, guess)
    except (ValueError, TypeError, IndexError):
        return False
    return False


# ── Text forms: the board as the question prints it ─────────────────────────

_TILE_GLYPH = {
    _N | _S: "│", _E | _W: "─",
    _N | _E: "└", _E | _S: "┌", _S | _W: "┐", _W | _N: "┘",
    _N | _E | _S: "├", _E | _S | _W: "┬", _S | _W | _N: "┤", _W | _N | _E: "┴",
    _N: "╵", _E: "╶", _S: "╷", _W: "╴",
}


def as_text(board: dict) -> str:
    kind, size = board["type"], board["size"]
    if kind == "lamps":
        rows = [" ".join("●" if ch == "1" else "○" for ch in row)
                for row in board["lit"]]
    elif kind == "slide":
        tiles = board["tiles"]
        rows = [" ".join(str(t) if t else "·"
                         for t in tiles[r * size:(r + 1) * size])
                for r in range(size)]
    else:
        tiles = board["tiles"]
        rows = [" ".join(_TILE_GLYPH.get(t, "┼")
                         for t in tiles[r * size:(r + 1) * size])
                for r in range(size)]
    return " / ".join(rows)
