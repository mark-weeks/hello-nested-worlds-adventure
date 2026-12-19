import { describe, expect, it } from "vitest";
import { answerText, cellName, isBoard, movable, reached, replay, start, step, turn, wet } from "../board.js";

// The boards mirror puzzles/boards.py: the same starting state and the same
// moves must reach the goal on both sides, or the app would call a board
// finished that the server then refuses.
describe("board puzzles", () => {
  it("names cells by column letter and row number from the top-left", () => {
    expect(cellName(0, 0)).toBe("a1");
    expect(cellName(2, 1)).toBe("b3");
  });

  it("accepts only a board whose type matches its mode", () => {
    expect(isBoard({ mode: "lamps", board: { type: "lamps", size: 3 } })).toBe(true);
    expect(isBoard({ mode: "", board: {} })).toBe(false);
    expect(isBoard({ mode: "lamps", board: { type: "slide", size: 3 } })).toBe(false);
    expect(isBoard({ mode: "resonance", board: {} })).toBe(false);
  });

  it("a lamp press flips the lamp and its orthogonal neighbours only", () => {
    const board = { type: "lamps", size: 3, lit: ["111", "111", "111"] };
    expect(step(board, start(board), 0)).toEqual([[0, 0, 1], [0, 1, 1], [1, 1, 1]]);
    expect(step(board, start(board), 4)).toEqual([[1, 0, 1], [0, 0, 0], [1, 0, 1]]);
  });

  it("solves a served lamp board with the server's own answer and says so", () => {
    // Verdant Lantern Chapel in the launch world: answer "a2 c3".
    const board = { type: "lamps", size: 3, lit: ["011", "000", "000"] };
    const unlit = replay(board, []);
    expect(reached(board, unlit)).toBe(false);
    const moves = [3, 8];
    expect(answerText(board, moves)).toBe("a2 c3");
    expect(reached(board, replay(board, moves))).toBe(true);
    // Pressing a lamp twice undoes it.
    expect(replay(board, [3, 3])).toEqual(unlit);
  });

  it("reaches the goal with the server's own answers for served boards", () => {
    // Lucent Orchard Reliquary and Bright Salt Mirror in the launch world.
    const frame = { type: "slide", size: 3, tiles: [1, 2, 0, 7, 6, 3, 5, 4, 8] };
    const slides = [3, 6, 4, 5, 7, 4, 5, 8];
    expect(reached(frame, replay(frame, slides.slice(0, -1)))).toBe(false);
    expect(reached(frame, replay(frame, slides))).toBe(true);
    const channels = { type: "paths", size: 3, tiles: [4, 6, 9, 9, 6, 6, 12, 5, 1], source: 0, sink: 8 };
    const presses = "a1 a1 a1 b1 a2 a2 b2 b2 a3 a3 b3 b3 b3 c3 c3 c3".split(" ")
      .map(name => (Number(name[1]) - 1) * 3 + name.charCodeAt(0) - 97);
    expect(reached(channels, start(channels))).toBe(false);
    expect(reached(channels, replay(channels, presses))).toBe(true);
    expect(answerText(channels, presses)).toBe("a1 a1 a1 b1 a2 a2 b2 b2 a3 a3 b3 b3 b3 c3 c3 c3");
  });

  it("slides only a tile beside the gap, and knows reading order", () => {
    const board = { type: "slide", size: 3, tiles: [1, 2, 3, 4, 5, 6, 7, 0, 8] };
    expect(movable(start(board), 3).sort()).toEqual([5, 7, 8]);
    expect(step(board, start(board), 1)).toBeNull();
    expect(reached(board, start(board))).toBe(false);
    expect(reached(board, replay(board, [8]))).toBe(true);
    expect(answerText(board, [8])).toBe("8");
    // A move that is not possible is not recorded as made.
    expect(replay(board, [1, 8])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 0]);
  });

  it("turns a channel clockwise and follows water only through joined openings", () => {
    expect(turn(1)).toBe(2);
    expect(turn(8)).toBe(1);
    expect(turn(5)).toBe(10);
    // 2×2: spring opens east, the next tile must open west and south, the basin north.
    const board = { type: "paths", size: 2, tiles: [2, 3, 5, 1], source: 0, sink: 3 };
    expect(wet(board, start(board)).has(3)).toBe(false);
    // b1 turned three times: north+east (3) becomes south+west (12).
    const moves = [1, 1];
    expect(replay(board, moves)[1]).toBe(12);
    expect(reached(board, replay(board, moves))).toBe(true);
    expect(answerText(board, moves)).toBe("b1 b1");
  });
});
