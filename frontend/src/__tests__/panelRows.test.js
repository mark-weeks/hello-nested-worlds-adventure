import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { changeLine, conditionRows, replayRows, TERMS, uniqueTravelers } from "../panelRows.js";

describe("conditions a place shows", () => {
  const room = (properties, sealed) => ({ properties, sealed });
  it("tells a lock as the state of its seal and leaves out the generated puzzle flag", () => {
    expect(conditionRows(room({ aspect: "a hall", has_puzzle: false, locked: true, lighting: "dim" }, true)))
      .toEqual([["seal", "sealed"], ["lighting", "dim"]]);
    expect(conditionRows(room({ locked: true, has_puzzle: true }, false))).toEqual([["seal", "open"]]);
    expect(conditionRows(room({ locked: false }))).toEqual([["seal", "none"]]);
  });
  it("keeps plain values and hides objects", () => {
    expect(conditionRows(room({ danger_level: 3, resonance: { energy: 1 }, air: null })))
      .toEqual([["danger level", "3"], ["air", "unknown"]]);
  });
  it("shows units and yes/no readings in live and saved conditions", () => {
    const node = room({ contains_npc: false, ceiling_m: 6.5, weight_kg: 0, habitable_zone: true,
      has_settlement: false, drift_kmps: 518.243, terrain: "crystal fields" });
    const expected = [["resident character", "no"], ["ceiling height", "6.5 m"], ["weight", "0 kg"],
      ["habitable zone", "yes"], ["settlement", "no"], ["drift", "518.243 km/s"], ["terrain", "crystal fields"]];
    expect(conditionRows(node)).toEqual(expected);
    expect(conditionRows(node, { snapshot: true })).toEqual(expected);
  });
  it("does not infer a historical seal state from a generated flag", () => {
    expect(conditionRows(room({ locked: true }, false), { snapshot: true })).toEqual([["has a seal", "yes"]]);
  });
  it("keeps every archived property in Replay History without expanding the conditions or evidence rows", () => {
    const node = room({ aspect: "a quiet hall", has_puzzle: false, ceiling_m: 6.5, locked: true,
      resonance: { energy: 1 }, echoes: ["low", "high"] }, false);
    expect(replayRows(node)).toEqual([
      ["aspect", "a quiet hall"], ["has puzzle", "no"], ["ceiling height", "6.5 m"], ["has a seal", "yes"],
      ["resonance", "energy 1"], ["echoes", "low, high"],
    ]);
    expect(conditionRows(node)).toEqual([["ceiling height", "6.5 m"], ["seal", "open"]]);
    expect(conditionRows(node, { snapshot: true })).toEqual([["ceiling height", "6.5 m"], ["has a seal", "yes"]]);
    // Round 5: Replay History showed stored JSON ("woven":false,"energy":1,"echo":-0.65).
    expect(replayRows(room({ resonance: { woven: false, energy: 1, echo: -0.65, last_wave: null, marks: [] } })))
      .toEqual([["resonance", "woven no · energy 1 · echo -0.65 · last wave unknown · marks none"]]);
  });
  it("gives bare numbers a unit or a scale and groups long whole numbers", () => {
    const planet = room({ gravity: 0.77, population: 572084853, moons: 2, planet_count: 12, star_density: 183 });
    expect(conditionRows(planet)).toEqual([["gravity", "0.77 g"], ["population", "572,084,853"], ["moons", "2"],
      ["worlds in orbit", "12"], ["stellar density", "183 (galaxies begin between 50 and 500)"]]);
  });
  it("names each actual effect of a solve without raw yes/no fields", () => {
    expect(changeLine({ stabilized: true, danger_level: 6 }))
      .toBe("This place is now stable. The danger level fell to 6.");
    expect(changeLine({ disturbed: false })).toBe("You settled the disturbance here.");
    expect(changeLine({ disturbed: false, stabilized: true }))
      .toBe("You settled the disturbance here. This place is now stable.");
    expect(changeLine({ gravity: 1.5 })).toBe("The gravity is now 1.5 g.");
    expect(changeLine({})).toBe("");
    expect(changeLine(undefined)).toBe("");
  });
});

describe("the travelers list", () => {
  it("lists one row for a traveler connected twice, preferring the one that has arrived", () => {
    const rows = uniqueTravelers([
      { session_id: "s1", participant_id: "p1", name: "Grok-test", node: null },
      { session_id: "s2", participant_id: "p1", name: "Grok-test", node: "Mire-112" },
      { session_id: "s3", participant_id: "p2", name: "Codex-test", node: "Fen-113" },
    ]);
    expect(rows.map(r => r.session_id)).toEqual(["s2", "s3"]);
  });
  it("keeps travelers without a participant id apart", () => {
    expect(uniqueTravelers([{ session_id: "a", name: "Guest" }, { session_id: "b", name: "Guest" }])).toHaveLength(2);
  });
});

describe("the words a place shows", () => {
  it("are explained in the same sentences in the panel and in the guide", () => {
    const guide = readFileSync(new URL("../../../static/guide.html", import.meta.url), "utf8")
      .replaceAll("&asymp;", "\u2248").replaceAll("&#9672;", "\u25c8").replaceAll("&#10022;", "\u2726");
    expect(TERMS.length).toBeGreaterThan(4);
    for (const [term, meaning] of TERMS) expect(guide).toContain(`<li><b>${term}</b>: ${meaning}</li>`);
  });
  it("names the pressure mark at the value the passages use", async () => {
    await import("../../../static/clientlogic.js");
    const marks = score => globalThis.EnfoldedClient.passageBadges({ properties: {}, ripple_score: score }).map(b => b.label);
    expect(marks(0.3)).toEqual(["\u2248 pressure"]);
    expect(marks(0.29)).toEqual([]);
    expect(TERMS[0][1]).toContain("0.3 or more");
  });

  it("gives stellar density its starting range, also for a value an act moved past it", () => {
    expect(conditionRows({ properties: { star_density: 525 } }))
      .toContainEqual(["stellar density", "525 (galaxies begin between 50 and 500)"]);
  });
});
