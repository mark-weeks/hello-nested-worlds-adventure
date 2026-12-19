import { describe, expect, it } from "vitest";
import { AVATARS, avatarGlyph, menuStep, rememberSound, soundWanted } from "../account.js";

function storage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: key => data.has(key) ? data.get(key) : null,
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: key => { data.delete(key); },
    data,
  };
}

describe("avatar button", () => {
  it("shows the chosen preset", () => {
    for (const [id, mark] of AVATARS) expect(avatarGlyph(id, "Dharmakaya")).toBe(mark);
  });
  it("falls back to the first letter of the name before a profile is read", () => {
    expect(avatarGlyph(undefined, " dharmakaya")).toBe("D");
    expect(avatarGlyph("unknown", "Émile")).toBe("É");
    expect(avatarGlyph(null, "")).toBe("◈");
  });
});

describe("account menu keys", () => {
  it("walks and wraps", () => {
    expect(menuStep(8, 0, "ArrowDown")).toBe(1);
    expect(menuStep(8, 7, "ArrowDown")).toBe(0);
    expect(menuStep(8, 0, "ArrowUp")).toBe(7);
    expect(menuStep(8, 3, "Home")).toBe(0);
    expect(menuStep(8, 3, "End")).toBe(7);
  });
  it("starts from outside the list and ignores other keys", () => {
    expect(menuStep(8, -1, "ArrowDown")).toBe(0);
    expect(menuStep(8, 3, "a")).toBe(3);
    expect(menuStep(0, -1, "ArrowDown")).toBe(-1);
  });
});

describe("sound choice", () => {
  it("is on for a new browser", () => {
    expect(soundWanted(storage())).toBe(true);
  });
  it("drops a pause saved by the old folded control, once", () => {
    const store = storage({ nw_sound_preference: "off" });
    expect(soundWanted(store)).toBe(true);
    expect(store.data.has("nw_sound_preference")).toBe(false);
  });
  it("keeps a mute made with the corner button until it is undone", () => {
    const store = storage();
    rememberSound(store, false);
    expect(soundWanted(store)).toBe(false);
    rememberSound(store, true);
    expect(soundWanted(store)).toBe(true);
    expect(store.data.size).toBe(0);
  });
  it("stays on where storage is unavailable", () => {
    const broken = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); }, removeItem() { throw new Error("denied"); } };
    expect(soundWanted(broken)).toBe(true);
    expect(() => rememberSound(broken, false)).not.toThrow();
  });
});
