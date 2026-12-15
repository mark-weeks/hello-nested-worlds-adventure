import { describe, expect, it } from "vitest";
import { rememberTravelers, speakGroups, speakTargets } from "../speakTargets.js";

describe("who can be addressed from Speak", () => {
  it("offers travelers standing here before those known only by a trace, once each", () => {
    const list = speakTargets(
      [{ name: "Tessera", persona: "cartographer" }],
      [{ name: "Vael", persona: "" }, { name: "Tessera", persona: "" }], undefined);
    expect(list).toEqual([
      { name: "Tessera", persona: "cartographer", here: true },
      { name: "Vael", persona: "", here: false },
    ]);
  });

  it("offers every traveler in reach, however many, and the one asked for from elsewhere", () => {
    const traces = Array.from({ length: 40 }, (_, i) => ({ name: `T${i}`, persona: "" }));
    expect(speakTargets([], traces, "T39")).toHaveLength(40);
    expect(speakTargets([], traces, "Zed").at(-1)).toEqual({ name: "Zed", persona: "", here: false });
    const met = Array.from({ length: 8 }, (_, i) => ({ name: `M${i}`, persona: "wanderer" }));
    expect(speakTargets([], traces, undefined, met)).toHaveLength(48);
  });

  it("sorts the picker into here, traces, met and elsewhere, leaving out empty sections", () => {
    const traces = [{ name: "Vael", persona: "scholar" }, { name: "Tessera", persona: "" }];
    const targets = speakTargets([{ name: "Tessera", persona: "tender" }], traces, "Zed", [{ name: "Sela", persona: "wanderer" }]);
    expect(speakGroups(targets, traces).map(g => [g.label, g.people.map(p => p.name)])).toEqual([
      ["Here now", ["Tessera"]],
      ["Left a trace here", ["Vael"]],
      ["Met earlier", ["Sela"]],
      ["Elsewhere", ["Zed"]],
    ]);
    expect(speakGroups(speakTargets([], [], undefined), [])).toEqual([]);
  });

  it("keeps the traveler being addressed offered after they walk on, beside the place", () => {
    // Chosen inside Speak while standing here, with no trace of them in this place.
    expect(speakTargets([], [], "Tessera")).toEqual([{ name: "Tessera", persona: "", here: false }]);
  });

  it("offers nobody when the place holds no traveler and no trace", () => {
    expect(speakTargets([], [], undefined)).toEqual([]);
  });

  it("offers travelers met earlier after those here and those with traces, once each", () => {
    const met = [{ name: "Sela", persona: "wanderer" }, { name: "Tessera", persona: "tender" }];
    expect(speakTargets([{ name: "Tessera", persona: "tender" }], [], undefined, met)).toEqual([
      { name: "Tessera", persona: "tender", here: true },
      { name: "Sela", persona: "wanderer", here: false, met: true },
    ]);
  });

  it("remembers each traveler seen walking, newest first, and keeps them after they leave", () => {
    let met = rememberTravelers([], { Sela: { name: "Sela", persona: "wanderer" } });
    expect(met.map(m => m.name)).toEqual(["Sela"]);
    const same = rememberTravelers(met, { Sela: { name: "Sela", persona: "wanderer" } });
    expect(same).toBe(met);
    met = rememberTravelers(met, {});
    expect(met.map(m => m.name)).toEqual(["Sela"]);
    met = rememberTravelers(met, { Vex: { name: "Vex", persona: "scout" } });
    expect(met.map(m => m.name)).toEqual(["Vex", "Sela"]);
    const many = Object.fromEntries("ABCDEFGHIJ".split("").map(n => [n, { name: n }]));
    expect(rememberTravelers(met, many)).toHaveLength(8);
  });
});
