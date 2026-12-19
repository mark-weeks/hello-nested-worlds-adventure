// Behavior tests for the canonical chronicle/history renderer shared by both
// browser clients.
import { describe, expect, it } from "vitest";
import {
  describeChronicleEntry, describeMutation, mutationLine, scaleActLine, causalNoticeLine,
} from "../mutations.js";

// One fixture per event type the world records, plus the fallbacks: a
// typeless row, an agent-attributed row, and rows with missing data.
const FIXTURES = [
  { type: "PUZZLE_SOLVED", player: "Ada", node: "Vault-1121", at: "2026-07-19T02:00" },
  { type: "PUZZLE_FAILED", player: "Ada", node: "Vault-1121", at: "2026-07-19T02:00" },
  { type: "PLAYER_SPEAK", player: "Ada", node: "Mire-112", at: "2026-07-19T02:00" },
  { type: "PLAYER_CHAT", player: "Ada", node: "Mire-112", at: "2026-07-19T02:00" },
  { type: "AGENT_VISIT", data: { agent: "Tessera" }, node: "Mire-112", at: "2026-07-19T02:00" },
  { type: "DANGER_ALERT", node: "Mire-112", at: "2026-07-19T02:00" },
  { type: "SCALE_ACT", player: "Ada", data: { verb: "ward" }, node: "Mire-112", at: "2026-07-19T02:00" },
  { type: "SCALE_ACT", player: "Ada", data: {}, node: "Mire-112", at: "2026-07-19T02:00" },
  { type: "AGENT_TALK", data: { a: "Tessera", b: "Karst" }, node: "Mire-112", at: "2026-07-19T02:00" },
  { type: "AGENT_TALK", data: {}, node: "Mire-112", at: "2026-07-19T02:00" },
  { type: "AGENT_VOICE", player: "Ada", data: { agent: "Tessera" }, node: "Mire-112", at: "2026-07-19T02:00" },
  { type: "AGENT_VOICE", player: "Ada", node: "Mire-112", at: "2026-07-19T02:00" },
  { type: "PLAYER_JOIN", player: "Ada", node: "Aethon-1", at: "2026-07-19T02:00" },
  { type: "PLAYER_LEAVE", player: "Ada", node: "Mire-112", at: "2026-07-19T02:00" },
  { type: "PLAYER_MOVE", player: "Ada", node: "Mire-112", at: "2026-07-19T02:00" },
  { type: "PUZZLE_ATTEMPT", player: "Ada", node: "Vault-1121", at: "2026-07-19T02:00" },
  { type: "SOMETHING_NEW", node: "Mire-112", at: "2026-07-19T02:00" },
  { type: "PLAYER_MOVE", node: "Mire-112", at: "2026-07-19T02:00" },
  { type: "PLAYER_MOVE", player: "Ada", node: "Mire-112" },
];

describe("mutationLine", () => {
  it("narrates the two event kinds the old React copy dropped", () => {
    expect(mutationLine(FIXTURES[6])).toBe("A trace of ward attributed to Ada was recorded at Mire. No material change is recorded.");
    expect(mutationLine(FIXTURES[8]))
      .toBe("Tessera and Karst spoke at Mire");
  });

  it("keeps expressive actions and their arriving hops in fiction", () => {
    expect(mutationLine({ type: "INTERVENTION_COMMITTED", player: "Ada", node: "Mire-112",
      data: { flavor: "Ada acts: Engrave.", performer: "Ada" } })).toBe("At Mire, Ada acts: Engrave.");
    expect(mutationLine({ type: "INTERVENTION_ARRIVED", node: "Vault-1121",
      data: { flavor: "The arriving wave rises.", hop: 1 } })).toBe("At Vault, The arriving wave rises.");
    expect(mutationLine({ type: "INTERVENTION_COMMITTED", player: "Ada", node: "Mire-112", data: {} }))
      .toBe("Ada set an arrangement in motion at Mire.");
    expect(mutationLine({ type: "INTERVENTION_ARRIVED", node: "Mire-112", data: { flavor: "  " } }))
      .toBe("A change from an earlier arrangement reached Mire.");
    // The server's evidence-bound projection still wins when it is present.
    expect(mutationLine({ type: "INTERVENTION_ARRIVED", node: "Mire-112", data: {},
      narration: { text: "At Mire [1.2], the wave settles. Source action #4." } }))
      .toBe("At Mire [1.2], the wave settles. Source action #4.");
  });

  it("falls back gracefully on missing actors, verbs, and speakers", () => {
    expect(mutationLine(FIXTURES[7])).toBe("A trace of act attributed to Ada was recorded at Mire. No material change is recorded.");
    expect(mutationLine(FIXTURES[9]))
      .toBe("someone and someone spoke at Mire");
    expect(mutationLine(FIXTURES[17])).toBe("someone passed into Mire");
  });

  it("never renders an unknown event type as broken text", () => {
    expect(mutationLine(FIXTURES[16])).toBe("something happened at Mire");
  });

  it("explains M2 terminal no-ops from durable history without inventing a material success", () => {
    const landed = { type: "SCALE_ACT_MATURED", node: "Mire-112", data: {
      semantics_version: 2, outcome: "already_satisfied",
      flavor: "The kindle finds this work already fulfilled. Nothing more changes.",
    } };
    expect(mutationLine(landed)).toBe("Mire: The kindle finds this work already fulfilled. Nothing more changes.");
    expect(describeChronicleEntry(landed)).toBe(mutationLine(landed));
    expect(mutationLine({ ...landed, data: { verb: "kindle" } })).toBe("A delayed kindle outcome was recorded at Mire. The exact original action is unrecorded.");
  });
});

describe("M3 shared live/history narration", () => {
  it.each(["accepted", "arrival", "outcome", "trace"])("preserves the authoritative %s projection across all surfaces", phase => {
    const narration = { phase, text: `Recorded ${phase} from action #7 at Source [11].` };
    const row = { type: "SCALE_ACT", player: "Unrelated live name", node: "Receiver-12", narration };
    expect(mutationLine(row)).toBe(narration.text);
    expect(describeChronicleEntry(row)).toBe(narration.text);
    expect(describeMutation(row)).toContain(narration.text);
    expect(scaleActLine({ ...row, actor: "Unrelated live name" })).toBe(narration.text);
    expect(causalNoticeLine({ ...row, kind: "SCALE_ACT" })).toBe(narration.text);
  });

  it("does not narrate an origin pressure notice as another accepted act", () => {
    expect(causalNoticeLine({ kind: "SCALE_ACT", action_notice: true })).toBeNull();
  });

  it.each(["actor", "agent"])("uses surviving %s labels on legacy ripples without repeating the verb", field => {
    const row = { type: "SCALE_ACT", node: "Receiver-12", data: {
      verb: "seed", _origin: "Source-11", [field]: "Ada" } };
    expect(mutationLine(row)).toContain("A ripple from Ada's seed at Source reached Receiver");
    expect(mutationLine(row)).not.toContain("chose");
    expect(mutationLine(row)).toContain("exact original action is unrecorded");
  });

  it("keeps queued zero distinct from an immediate change", () => {
    const message = { actor: "Ada", node: "Source-11", verb: "kindle", changed: null, matures_in: 0 };
    expect(scaleActLine(message)).toContain("delayed outcome was accepted");
    expect(scaleActLine({ ...message, changed: { kindled: true }, matures_in: null }))
      .toContain("recorded change took effect");
  });

  it("does not treat malformed legacy waits as acceptance", () => {
    for (const matures_in of ["0", "later", {}, [], true, -1, Infinity, NaN]) {
      const row = { type: "SCALE_ACT", node: "Mire-112", data: { verb: "ward", matures_in } };
      expect(mutationLine(row)).toContain("No material change is recorded.");
      expect(describeChronicleEntry(row)).toBe(mutationLine(row));
      expect(scaleActLine({ node: row.node, ...row.data })).toBe(mutationLine(row));
    }
  });

  it("requires a nonempty object as legacy material evidence", () => {
    for (const invalid of [null, {}, [], [1], "changed", true, 1]) {
      for (const field of ["delta", "changed"]) {
        const row = { type: "SCALE_ACT", node: "Mire-112", data: { verb: "ward" } };
        if (field === "delta") row.delta = invalid;
        else row.data.changed = invalid;
        expect(mutationLine(row)).toContain("No material change is recorded.");
        expect(describeChronicleEntry(row)).toBe(mutationLine(row));
        expect(scaleActLine({ node: row.node, verb: "ward", changed: invalid }))
          .toContain("No material change is recorded.");
      }
    }
    for (const changed of [{ count: 0 }, { active: false }, { mark: null }]) {
      expect(scaleActLine({ node: "Mire-112", verb: "ward", changed }))
        .toContain("The recorded change took effect.");
    }
  });
});

describe("describeMutation", () => {
  it("is the same line with the record's date in front", () => {
    for (const m of FIXTURES) {
      expect(describeMutation(m))
        .toBe(`${(m.at || "").slice(0, 10)} · ${mutationLine(m)}`);
    }
  });
});

describe("chronicle entry", () => {
  it("uses the canonical undated mutation line", () => {
    for (const m of FIXTURES.filter(f => f.at)) {
      expect(describeChronicleEntry(m)).toBe(mutationLine(m));
    }
  });
});

describe("chronicle times", () => {
  it("shows a stored UTC time as the reader's own month, day and minute", async () => {
    const { localWhen } = await import("../mutations.js");
    const stored = "2026-12-19 16:40:02";
    const there = new Date("2026-12-19T16:40:02Z");
    const two = n => String(n).padStart(2, "0");
    expect(localWhen(stored)).toBe(`${two(there.getMonth() + 1)}-${two(there.getDate())} ${two(there.getHours())}:${two(there.getMinutes())}`);
    expect(localWhen("2026-12-19 16:40:02.123456")).toBe(localWhen(stored));
  });
  it("falls back to the stored characters for a time it cannot read", async () => {
    const { localWhen } = await import("../mutations.js");
    expect(localWhen("")).toBe("");
    expect(localWhen(undefined)).toBe("");
    expect(localWhen("not a time at all")).toBe("not a time at all".slice(5, 16));
  });
});
