import { describe, expect, it } from "vitest";
import { heldAfterReload, rememberThreshold, savedThreshold, thresholdOn } from "../seal.js";

const place = (name, level = "Region", extra = {}) => ({ name, level, ...extra });
const region = place("Fen");
const room = place("Vault", "Room", { sealed: true });
const object = place("Lamp", "Object");

describe("a journey that meets a seal the map already shows", () => {
  it("stops at the room and never draws what lies inside or beyond", () => {
    const stop = thresholdOn([region, room, object], [region]);
    expect(stop.stack).toEqual([region, room]);
    expect(stop.notice).toEqual({ room: "Vault", keeper: "Fen", beyond: "Lamp", presumed: true });
    expect(thresholdOn([region, room], [region]).notice.beyond).toBe("");
  });

  it("lets a traveler already inside the room move within it", () => {
    expect(thresholdOn([region, room, object], [region, room])).toBeNull();
    expect(thresholdOn([region, room, object], [region, room, object])).toBeNull();
  });

  it("holds a traveler who stands at the threshold, not inside", () => {
    const stop = thresholdOn([region, room, object], [region, room], "Vault");
    expect(stop.stack).toEqual([region, room]);
    expect(stop.notice.beyond).toBe("Lamp");
  });

  it("stops at the outermost seal when one sealed room holds another", () => {
    const inner = place("Cell", "Room", { sealed: true });
    expect(thresholdOn([region, room, inner], [region]).notice.room).toBe("Vault");
  });

  it("passes an opened seal, an unmarked room, and a locked flag that is not a room's", () => {
    expect(thresholdOn([region, place("Vault", "Room", { sealed: false }), object], [region])).toBeNull();
    expect(thresholdOn([region, place("Hall", "Room"), object], [region])).toBeNull();
    expect(thresholdOn([place("Fen", "Region", { sealed: true }), object], [])).toBeNull();
  });
});

describe("the threshold a reload returns to", () => {
  function storage() {
    const kept = new Map();
    return { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k) };
  }
  it("is kept while the player stands outside and forgotten once the seal opens or they leave", () => {
    const tab = storage();
    rememberThreshold(tab, { room: "Vault", keeper: "Fen", beyond: "Lamp" }, "1213", "Moor");
    // The place the player was heading for comes back with it.
    expect(savedThreshold(tab)).toEqual({ room: "Vault", keeper: "Fen", beyond: "Lamp", address: "1213", from: "Moor" });
    rememberThreshold(tab, { room: "Vault", keeper: "Fen", opened: true }, "1213");
    expect(savedThreshold(tab)).toBeNull();
    rememberThreshold(tab, { room: "Vault", keeper: "Fen" }, "1213");
    rememberThreshold(tab, null, "12");
    expect(savedThreshold(tab)).toBeNull();
  });
  it("is used only while the saved position is still the place before it", () => {
    // A duplicated or restored tab can hold a threshold older than the last move.
    const tab = storage();
    rememberThreshold(tab, { room: "Vault", keeper: "Fen" }, "1213", "Moor");
    expect(savedThreshold(tab, "Moor")?.room).toBe("Vault");
    expect(savedThreshold(tab, "Harbor")).toBeNull();
    expect(savedThreshold(tab, "")).toBeNull();
    expect(savedThreshold(tab, "Vault")).toBeNull();
    // A copy from before the place was recorded matches only an unknown position.
    tab.setItem("nw_threshold", JSON.stringify({ room: "Vault", keeper: "Fen", address: "1213" }));
    expect(savedThreshold(tab, "Moor")).toBeNull();
    expect(savedThreshold(tab, "")).toMatchObject({ room: "Vault", beyond: "", from: "" });
  });
  it("is used only under the invitation it was remembered with", () => {
    // Two viewers can stand at the same place, and another tab can change
    // the invitation this tab reads its position with.
    const tab = storage();
    rememberThreshold(tab, { room: "Vault", keeper: "Fen" }, "1213", "Moor", "0a1b2c3d");
    expect(savedThreshold(tab, "Moor", "0a1b2c3d")?.room).toBe("Vault");
    expect(savedThreshold(tab, "Moor", "ffffffff")).toBeNull();
    expect(savedThreshold(tab, "Moor", "")).toBeNull();
    // A copy remembered before the mark existed is not trusted under any invitation.
    rememberThreshold(tab, { room: "Vault", keeper: "Fen" }, "1213", "Moor");
    expect(savedThreshold(tab, "Moor", "0a1b2c3d")).toBeNull();
  });

  it("is not re-marked or removed once another tab has changed the invitation", () => {
    // A refusal that arrives late updates the notice after the switch.
    const tab = storage();
    rememberThreshold(tab, { room: "Vault", keeper: "Fen" }, "1213", "Moor", "0a1b2c3d", "0a1b2c3d");
    const kept = tab.getItem("nw_threshold");
    rememberThreshold(tab, { room: "Vault", keeper: "Fen", beyond: "Lamp" }, "1213", "Moor", "0a1b2c3d", "ffffffff");
    rememberThreshold(tab, null, "12", "Moor", "0a1b2c3d", "ffffffff");
    expect(tab.getItem("nw_threshold")).toBe(kept);
    // Under the other invitation the copy is not used.
    expect(savedThreshold(tab, "Moor", "ffffffff")).toBeNull();
  });

  it("reads nothing from damaged or unavailable storage", () => {
    const tab = storage();
    tab.setItem("nw_threshold", "{not json");
    expect(savedThreshold(tab)).toBeNull();
    tab.setItem("nw_threshold", JSON.stringify({ room: 7 }));
    expect(savedThreshold(tab)).toBeNull();
    const broken = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); }, removeItem() {} };
    expect(savedThreshold(broken)).toBeNull();
    expect(() => rememberThreshold(broken, { room: "Vault" }, "1")).not.toThrow();
  });
});

describe("a remembered threshold after the world is read again", () => {
  const remembered = { room: "Vault", keeper: "Fen", beyond: "", presumed: true };
  it("holds while the served room is sealed and gives way once it is open", () => {
    expect(heldAfterReload(remembered, { name: "Vault", sealed: true })).toBe(remembered);
    expect(heldAfterReload(remembered, { name: "Vault", sealed: false })).toBeNull();
    expect(heldAfterReload(remembered, { name: "Vault" })).toBeNull();
  });
  it("leaves the server's own refusal, and a notice for another room, as they are", () => {
    const refused = { room: "Vault", keeper: "Fen", beyond: "" };
    expect(heldAfterReload(refused, { name: "Vault", sealed: false })).toBe(refused);
    expect(heldAfterReload(remembered, { name: "Fen" })).toBe(remembered);
    expect(heldAfterReload(null, { name: "Vault" })).toBeNull();
  });
});
