// Per-node generative art: deterministic, unique, and expressive of the
// node's properties and history. Params are pure, so they test without a
// canvas; the full renderer is exercised against a stub 2D context.
import { describe, expect, it } from "vitest";
import {
  drawNodeArt, hashString, mulberry32, nodeArtParams,
} from "../../../static/nodeart.js";

const node = (name, level, properties = {}, ripple = 0, activity = 0) =>
  ({ name, level, properties, ripple_score: ripple, activity });

describe("nodeArtParams", () => {
  it("is deterministic per (seed, node)", () => {
    const a = nodeArtParams(42, node("Velkarith Vault-1121", "Room", { lighting: "dim" }));
    const b = nodeArtParams(42, node("Velkarith Vault-1121", "Room", { lighting: "dim" }));
    expect(a).toEqual(b);
  });

  it("seeds from the served identity key, not the name (ADR-041)", () => {
    // A three-word name with its key paints exactly what the earlier
    // stored name painted, and an earlier world's node is unchanged.
    const before = nodeArtParams(42, node("Velkarith Vault-1121", "Room", { lighting: "dim" }));
    const named = { ...node("Velkarith Vault", "Room", { lighting: "dim" }),
      address: "1121", key: "Velkarith Vault-1121" };
    const earlier = { ...node("Velkarith Vault-1121", "Room", { lighting: "dim" }),
      address: "1121", key: "Velkarith Vault-1121" };
    expect(nodeArtParams(42, named)).toEqual(before);
    expect(nodeArtParams(42, earlier)).toEqual(before);
    // The key is used as sent: a client never appends the address itself.
    const unkeyed = node("Velkarith Vault", "Room", { lighting: "dim" });
    expect(nodeArtParams(42, { ...unkeyed, address: "1121" }).prng)
      .toBe(nodeArtParams(42, unkeyed).prng);
    expect(nodeArtParams(42, unkeyed).prng).not.toBe(before.prng);
  });

  it("differs across nodes and across seeds", () => {
    const a = nodeArtParams(42, node("Emberglass Vault-1121", "Room"));
    const b = nodeArtParams(42, node("Saltfall Archive-1122", "Room"));
    const c = nodeArtParams(7,  node("Emberglass Vault-1121", "Room"));
    expect(a.prng).not.toBe(b.prng);
    expect(a.prng).not.toBe(c.prng);
  });

  it("gives every level its own form family", () => {
    const families = new Set(
      ["Multiverse", "Universe", "Galaxy", "Planetary System", "Planet",
       "Region", "Room", "Object", "Molecule", "Atom", "SubatomicParticle"]
        .map(l => nodeArtParams(1, node("X-1", l)).family));
    expect(families.size).toBe(11);
  });

  it("expresses what has happened to the node", () => {
    const calm = nodeArtParams(1, node("A-1", "Room"));
    const pressured = nodeArtParams(1, node("A-1", "Room", {}, 0.8));
    expect(pressured.saturation).toBeGreaterThan(calm.saturation);
    expect(pressured.jitter).toBeGreaterThan(calm.jitter);

    expect(nodeArtParams(1, node("A-1", "Object", { condition: "corrupted" })).glitch).toBe(true);
    expect(nodeArtParams(1, node("A-1", "Region", { stabilized: true })).halo).toBe(true);
    expect(nodeArtParams(1, node("A-1", "Region", { danger_level: 9 })).dangerVignette).toBe(true);
    expect(nodeArtParams(1, node("A-1", "Room", {}, 0, 12)).activity).toBe(12);
  });

  it("draws the node's atmosphere and inscriptions", () => {
    const a = nodeArtParams(1, node("T-1", "Room", { air: "dry and papery" }));
    const b = nodeArtParams(1, node("T-1", "Room", { air: "cool and mineral" }));
    expect(a.atmo).not.toBeNull();
    expect(a.atmo.grain).not.toBe(b.atmo.grain); // each atmosphere its own texture
    expect(nodeArtParams(1, node("T-1", "Room", {})).atmo).toBeNull();
    expect(nodeArtParams(1, node("T-1", "Room", { inscriptions: 7 })).inscriptions).toBe(7);
    expect(nodeArtParams(1, node("T-1", "Room", { inscriptions: 999 })).inscriptions).toBe(30); // capped
  });

  it("reads structural properties into the composition", () => {
    const sparse = nodeArtParams(1, node("G-1", "Galaxy", { star_density: 50 }));
    const dense = nodeArtParams(1, node("G-1", "Galaxy", { star_density: 500 }));
    expect(dense.count).toBeGreaterThan(sparse.count);
  });
});

describe("mulberry32 / hashString", () => {
  it("streams are reproducible", () => {
    const a = mulberry32(hashString("x")); const b = mulberry32(hashString("x"));
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});

describe("drawNodeArt", () => {
  function stubCanvas() {
    const calls = [];
    const gradient = { addColorStop: () => {} };
    const ctx = new Proxy({}, {
      get(_, prop) {
        if (prop === "createLinearGradient" || prop === "createRadialGradient")
          return () => gradient;
        if (prop === "getImageData") return () => ({});
        return (...args) => { calls.push(String(prop)); };
      },
      set() { return true; },
    });
    return { canvas: { width: 320, height: 200, getContext: () => ctx }, calls };
  }

  it.each([
    "Multiverse", "Universe", "Galaxy", "Planetary System", "Planet",
    "Region", "Room", "Object", "Molecule", "Atom", "SubatomicParticle",
  ])("renders a %s without throwing", (level) => {
    const { canvas, calls } = stubCanvas();
    drawNodeArt(canvas, 42, node("Test-11", level,
      { star_density: 200, planet_count: 4, bond_count: 6, moons: 2,
        exits: 3, lighting: "dim", shape: "spiral", coherence: 0.4,
        atomic_number: 26, condition: "corrupted", stabilized: true,
        danger_level: 8 }, 0.6, 10));
    expect(calls.length).toBeGreaterThan(10);
  });

  // The explorer's small sigil shares its forms with the scene. These pins
  // record every canvas call for three places, so a change to the shared
  // forms that alters the sigil is seen here.
  it.each([
    ["Galaxy", "Pale Meridian Drift-111", 1590211926],
    ["Room", "Emberglass Vault-1121", 3735817486],
    ["Atom", "Quiet Lattice Seed-11111", 2045327056],
    ["Region", "Distant Tide Wilds-112", 2425503969],
  ])("draws the same %s sigil call for call", (level, name, pinned) => {
    const calls = [];
    const gradient = { addColorStop: (...a) => calls.push(["stop", ...a]) };
    const ctx = new Proxy({}, {
      get: (_, prop) => (prop === "createLinearGradient" || prop === "createRadialGradient")
        ? (...a) => { calls.push([prop, ...a]); return gradient; }
        : prop === "getImageData" ? () => ({})
        : (...a) => { calls.push([String(prop), ...a]); },
      set: (_, prop, value) => { calls.push(["set", String(prop), typeof value === "object" ? "obj" : value]); return true; },
    });
    drawNodeArt({ width: 240, height: 240, getContext: () => ctx }, 382,
      node(name, level, { star_density: 120, exits: 3, atomic_number: 26, shape: "spiral" }, 0.2, 4));
    expect(calls.length).toBeGreaterThan(20);
    expect(hashString(JSON.stringify(calls))).toBe(pinned);
  });
});
