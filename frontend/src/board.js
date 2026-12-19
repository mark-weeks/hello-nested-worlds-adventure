// The three board puzzles as the app draws them (puzzles/boards.py is the
// judge). The server serves a board's public starting state; the player
// works it here, and what is submitted is the list of moves as text, which
// the server replays on the same starting state. Nothing here knows an
// answer: `reached` only says whether the moves made so far meet the goal
// the question states, which anyone can see on the board.

const N = 1, E = 2, S = 4, W = 8;
const STEPS = [[N, -1, 0, S], [E, 0, 1, W], [S, 1, 0, N], [W, 0, -1, E]];

export const MODES = ["lamps", "slide", "paths"];
export const isBoard = puzzle => MODES.includes(puzzle?.mode) && puzzle.board?.type === puzzle.mode
  && Number.isInteger(puzzle.board.size);

// "a1" is the top-left cell: a column letter, then a row number.
export const cellName = (row, col) => `${String.fromCharCode(97 + col)}${row + 1}`;

export function start(board) {
  if (board.type === "lamps") return board.lit.map(row => [...row].map(Number));
  return board.tiles.map(Number);
}

// A quarter turn clockwise of a channel tile's openings.
export const turn = mask => ((mask << 1) & 15) | (mask >> 3);

// The tile numbers that can slide into the gap.
export function movable(tiles, size) {
  const gap = tiles.indexOf(0), row = Math.floor(gap / size), col = gap % size;
  return STEPS.map(([, dr, dc]) => [row + dr, col + dc])
    .filter(([r, c]) => r >= 0 && r < size && c >= 0 && c < size)
    .map(([r, c]) => tiles[r * size + c]);
}

// One move on a state, returning the new state, or null when the move is
// not possible. A move is a cell index for lamps and channels, and a tile
// number for the sliding frame.
export function step(board, state, move) {
  const size = board.size;
  if (board.type === "lamps") {
    const row = Math.floor(move / size), col = move % size;
    const next = state.map(line => [...line]);
    for (const [r, c] of [[row, col], [row - 1, col], [row + 1, col], [row, col - 1], [row, col + 1]])
      if (r >= 0 && r < size && c >= 0 && c < size) next[r][c] ^= 1;
    return next;
  }
  if (board.type === "slide") {
    if (!move || !movable(state, size).includes(move)) return null;
    const next = [...state], at = next.indexOf(move), gap = next.indexOf(0);
    next[at] = 0; next[gap] = move;
    return next;
  }
  const next = [...state];
  next[move] = turn(next[move]);
  return next;
}

export const replay = (board, moves) => moves.reduce((state, move) => step(board, state, move) || state, start(board));

// The cells the spring's water reaches through joined openings.
export function wet(board, tiles) {
  const size = board.size, source = board.source ?? 0;
  const seen = new Set([source]), stack = [source];
  while (stack.length) {
    const at = stack.pop(), row = Math.floor(at / size), col = at % size;
    for (const [way, dr, dc, back] of STEPS) {
      const r = row + dr, c = col + dc;
      if (!(tiles[at] & way) || r < 0 || r >= size || c < 0 || c >= size) continue;
      const other = r * size + c;
      if (!seen.has(other) && tiles[other] & back) { seen.add(other); stack.push(other); }
    }
  }
  return seen;
}

export function reached(board, state) {
  if (board.type === "lamps") return state.every(row => row.every(Boolean));
  if (board.type === "slide") return state.every((tile, at) => tile === (at === state.length - 1 ? 0 : at + 1));
  return wet(board, state).has(board.sink ?? state.length - 1);
}

// The moves as the answer the server reads.
export function answerText(board, moves) {
  if (board.type === "slide") return moves.join(" ");
  return moves.map(at => cellName(Math.floor(at / board.size), at % board.size)).join(" ");
}

// The openings of a channel tile, as the sides it reaches.
export const openings = mask => ({ north: !!(mask & N), east: !!(mask & E), south: !!(mask & S), west: !!(mask & W) });
