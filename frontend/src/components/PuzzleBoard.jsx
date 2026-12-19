import { useEffect, useMemo, useState } from "react";
import { answerText, cellName, movable, openings, reached, replay, step, wet } from "../board.js";

// A board puzzle worked by pressing its cells. The moves made are the
// answer: the parent submits them as text and the server replays them on
// the same starting board. Every cell is a button with its state in words,
// so the board can be worked from the keyboard and read without colour.
const GOAL = {
  lamps: "Every lamp is lit.",
  slide: "The tiles are in order.",
  paths: "The water reaches the basin.",
};
const KIND = { lamps: "Lamps", slide: "Sliding frame", paths: "Turning channels" };

export default function PuzzleBoard({ board, disabled = false, onMoves }) {
  const [moves, setMoves] = useState([]);
  const state = useMemo(() => replay(board, moves), [board, moves]);
  const done = moves.length > 0 && reached(board, state);
  useEffect(() => { onMoves?.(answerText(board, moves)); }, [board, moves, onMoves]);

  const size = board.size;
  const play = move => { if (!disabled && step(board, state, move)) setMoves(made => [...made, move]); };
  const flowing = board.type === "paths" ? wet(board, state) : null;
  const free = board.type === "slide" ? movable(state, size) : null;

  const cell = at => {
    const row = Math.floor(at / size), col = at % size, name = cellName(row, col).toUpperCase();
    if (board.type === "lamps") {
      const lit = !!state[row][col];
      return (
        <button key={at} type="button" className="board-cell" data-cell={name.toLowerCase()} data-lit={lit ? "1" : "0"}
          disabled={disabled} aria-label={`Lamp ${name}, ${lit ? "lit" : "dark"}`}
          style={lit ? s.lit : s.cell} onClick={() => play(at)}>
          <span aria-hidden="true">{lit ? "●" : "○"}</span>
        </button>
      );
    }
    if (board.type === "slide") {
      const tile = state[at];
      if (!tile) return <div key={at} className="board-gap" aria-label="The gap" role="img" style={s.gap} />;
      const slides = free.includes(tile);
      return (
        <button key={at} type="button" className="board-cell" data-tile={tile}
          disabled={disabled || !slides} aria-label={`Tile ${tile}${slides ? ", beside the gap" : ""}`}
          style={slides ? s.free : s.cell} onClick={() => play(tile)}>
          {tile}
        </button>
      );
    }
    const open = openings(state[at]);
    const sides = Object.keys(open).filter(side => open[side]);
    const filled = flowing.has(at);
    const spring = at === (board.source ?? 0), basin = at === (board.sink ?? size * size - 1);
    const label = `Channel ${name}${spring ? ", the spring" : basin ? ", the basin" : ""}, open ${sides.join(" and ")}${filled ? ", water reaches it" : ", dry"}`;
    return (
      <button key={at} type="button" className="board-cell" data-cell={name.toLowerCase()} data-wet={filled ? "1" : "0"}
        disabled={disabled} aria-label={label} style={s.cell} onClick={() => play(at)}>
        <svg viewBox="0 0 40 40" width="36" height="36" aria-hidden="true" focusable="false">
          {open.north && <line x1="20" y1="20" x2="20" y2="0" {...stroke(filled)} />}
          {open.east && <line x1="20" y1="20" x2="40" y2="20" {...stroke(filled)} />}
          {open.south && <line x1="20" y1="20" x2="20" y2="40" {...stroke(filled)} />}
          {open.west && <line x1="20" y1="20" x2="0" y2="20" {...stroke(filled)} />}
          {spring && <circle cx="20" cy="20" r="8" fill="var(--accent)" />}
          {basin && <circle cx="20" cy="20" r="8" fill="none" stroke={filled ? "var(--accent)" : "var(--muted)"} strokeWidth="3" />}
        </svg>
      </button>
    );
  };

  return (
    <div id="puzzle-board" data-board={board.type} style={s.wrap}>
      <div role="group" aria-label={`${KIND[board.type]} board, ${size} by ${size}`}
        style={{ ...s.grid, gridTemplateColumns: `repeat(${size}, minmax(44px, 56px))` }}>
        {Array.from({ length: size * size }, (_, at) => cell(at))}
      </div>
      {board.type === "paths" && <p className="quiet" style={s.note}>The filled circle is the spring; the ring is the basin. Press a channel to turn it a quarter turn clockwise.</p>}
      <p id="board-status" role="status" style={s.note}>
        {moves.length === 0 ? "No moves yet." : `${moves.length} move${moves.length !== 1 ? "s" : ""} made.`}
        {done ? ` ${GOAL[board.type]} Submit to answer.` : ""}
      </p>
      {moves.length > 0 && <p id="board-moves" className="quiet" style={s.moves}>Your moves: {answerText(board, moves).toUpperCase()}</p>}
      <div style={s.controls}>
        <button type="button" disabled={disabled || !moves.length} onClick={() => setMoves(made => made.slice(0, -1))}>Undo</button>
        <button type="button" disabled={disabled || !moves.length} onClick={() => setMoves([])}>Start over</button>
      </div>
    </div>
  );
}

const stroke = filled => ({ stroke: filled ? "var(--accent)" : "var(--muted)", strokeWidth: filled ? 7 : 4, strokeLinecap: "round" });

const base = { minWidth: 44, minHeight: 44, aspectRatio: "1", padding: 0, display: "grid", placeItems: "center", fontSize: "1.25rem" };
const s = {
  wrap: { display: "flex", flexDirection: "column", gap: 8 },
  grid: { display: "grid", gap: 6, justifyContent: "start" },
  cell: base,
  lit: { ...base, borderColor: "var(--accent)", color: "var(--accent)", fontWeight: 650 },
  free: { ...base, borderColor: "var(--accent)" },
  gap: { ...base, border: "1px dashed var(--line)", borderRadius: 4 },
  note: { margin: 0, fontSize: ".875rem" },
  moves: { margin: 0, fontSize: ".875rem", overflowWrap: "anywhere" },
  controls: { display: "flex", gap: 8 },
};
