import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetEchoes, readEchoes, saveEchoes } from "../puzzleEchoes.js";

const question = { name: "Word", mode: "resonance", epoch: 4, attempt: 1 };
const save = () => saveEchoes("Ada", 382, "Lake", question, 1, ["One letter rings."]);
const read = (viewer = "Ada", seed = 382, node = "Lake", puzzle = question) =>
  readEchoes(viewer, seed, node, puzzle);

beforeEach(() => {
  const values = new Map();
  vi.stubGlobal("sessionStorage", {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  });
  save();
});
afterEach(() => vi.unstubAllGlobals());

describe("a Resonant Word's replies", () => {
  it("only restores the confirmed viewer's current question in this place", () => {
    expect(read(null)).toEqual([]);
    expect(read("Ada", 382, "Island")).toEqual([]);
    forgetEchoes("Island");
    expect(read()).toEqual(["One letter rings."]);
    expect(read("Bea")).toEqual([]);
    expect(read()).toEqual([]);
  });

  it.each([{ epoch: 5 }, { solved: true }, { attempt: 0 }, { name: "New" }])("forgets a resolved or replaced question %j", change => {
    expect(read("Ada", 382, "Lake", { ...question, ...change })).toEqual([]);
    expect(read()).toEqual([]);
  });

  it("does not reuse hints across worlds or after a solve broadcast", () => {
    expect(read("Ada", 26)).toEqual([]);
    expect(read()).toEqual([]);
    save();
    forgetEchoes("Lake");
    expect(read()).toEqual([]);
  });

  it("keeps working without browser storage", () => {
    vi.stubGlobal("sessionStorage", undefined);
    save();
    expect(read()).toEqual([]);
    forgetEchoes();
  });
});
