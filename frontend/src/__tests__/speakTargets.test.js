import { describe, expect, it } from "vitest";
import { speakTargets } from "../speakTargets.js";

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

  it("always offers the traveler the player asked for, beyond the four shown", () => {
    const traces = ["A", "B", "C", "D", "E"].map(name => ({ name, persona: "" }));
    expect(speakTargets([], traces, "E").map(p => p.name)).toEqual(["A", "B", "C", "D", "E"]);
    expect(speakTargets([], traces, "Zed").at(-1)).toEqual({ name: "Zed", persona: "", here: false });
    expect(speakTargets([], traces, "B")).toHaveLength(4);
  });

  it("keeps the traveler being addressed offered after they walk on, beside the place", () => {
    // Chosen inside Speak while standing here, with no trace of them in this place.
    expect(speakTargets([], [], "Tessera")).toEqual([{ name: "Tessera", persona: "", here: false }]);
  });

  it("offers nobody when the place holds no traveler and no trace", () => {
    expect(speakTargets([], [], undefined)).toEqual([]);
  });
});
