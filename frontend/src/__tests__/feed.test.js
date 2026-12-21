import { describe, expect, it } from "vitest";
import { eventLine, foldRipples, rippleOf } from "../feed.js";

const arrival = (receiver, source = 78167, text = `An effect from a passage at Fen reached ${receiver}. Source action #${source}.`) =>
  ({ phase: "arrival", text, origin: "Fen", receiver, source_event_id: source });
const row = (id, narration) => ({ id, type: "history", ...eventLine({ id, narration, at: "2026-12-01 00:00:00" }, narration.text) });

describe("recent events", () => {
  it("ties an arrival to its source action and nothing else to anything", () => {
    expect(rippleOf(arrival("Mire"))).toEqual({ key: "#78167", receiver: "Mire" });
    expect(rippleOf({ phase: "action", text: "Ada chose to kindle at Fen." })).toBeNull();
    expect(rippleOf(undefined)).toBeNull();
    // Without a recorded source, matching words cannot establish a shared cause.
    const unsourced = { phase: "arrival", origin: "Fen", receiver: "Mire", source_event_id: null,
      text: "An effect from a passage at Fen reached Mire. The exact original action is unrecorded." };
    expect(rippleOf(unsourced)).toBeNull();
    expect(foldRipples([row(2, unsourced), row(1, unsourced)])).toHaveLength(2);
  });

  it("shows one line for one action's ripple, with a count of the other places", () => {
    const feed = [
      row(5, arrival("Mire")), { id: 4, type: "system", text: "Bo joined" },
      row(3, arrival("Tarn")), row(2, arrival("Mire")), row(1, arrival("Holt", 9)),
    ];
    const shown = foldRipples(feed);
    expect(shown.map(e => e.id)).toEqual([5, 4, 1]);
    expect(shown[0].text).toBe("An effect from a passage at Fen reached Mire. It has reached 1 other place too.");
    expect(shown[2].text).toBe("An effect from a passage at Fen reached Holt.");
    expect(shown[0].records.map(r => r.id)).toEqual([5, 3, 2]);
    expect(shown[0].records[1]).toMatchObject({ text: arrival("Tarn").text, at: "2026-12-01 00:00:00" });
  });

  it("gives the same rows when folded again, and counts later arrivals on top", () => {
    const once = foldRipples([row(3, arrival("Tarn")), row(2, arrival("Mire")), row(1, arrival("Holt"))]);
    expect(foldRipples(once)).toEqual(once);
    const later = foldRipples([row(9, arrival("Crag")), ...once]);
    expect(later).toHaveLength(1);
    expect(later[0].text).toMatch(/reached Crag\. It has reached 3 other places too\.$/);
  });

  it("only hides references that match the recorded action, and keeps outcomes separate", () => {
    const text = "At Fen, a trace remains. Source action #78167.";
    const outcome = row(1, { ...arrival("Fen", 78167, text), phase: "outcome" });
    expect(outcome.text).toBe("At Fen, a trace remains.");
    expect(outcome.records[0].text).toBe(text);
    expect(foldRipples([row(2, arrival("Mire")), outcome])).toHaveLength(2);
    expect(row(3, arrival("Fen", 42, text)).text).toBe(text);
    expect(eventLine({}, text)).toEqual({ text });
  });

  it("leaves chat and system lines as they are", () => {
    const feed = [{ id: 2, type: "chat", name: "Bo", text: "hello" }, { id: 1, type: "system", text: "Bo joined" }];
    expect(foldRipples(feed)).toEqual(feed);
  });

  it("shows the arrival at the reader's own place when the ripple reached it", () => {
    const feed = [row(5, arrival("Mire")), row(3, arrival("Tarn")), row(2, arrival("Holt"))];
    const shown = foldRipples(feed, "Tarn");
    expect(shown).toHaveLength(1); // one row, keeping its place in the feed
    expect(shown[0].text).toBe("An effect from a passage at Fen reached Tarn. It has reached 2 other places too.");
    // Folding again, here or elsewhere, keeps the same line and count.
    expect(foldRipples(shown, "Tarn")).toEqual(shown);
    expect(foldRipples(feed, "Nowhere").map(e => e.id)).toEqual([5]);
  });

  it("still shows the arrival here after a fold that did not know where here is", () => {
    // Codex's review: history is folded at backfill, before the panel knows the place.
    const feed = [row(5, arrival("Mire")), row(3, arrival("Tarn"))];
    const backfilled = foldRipples(feed);
    expect(backfilled[0].text).toContain("reached Mire.");
    const shown = foldRipples(backfilled, "Tarn");
    expect(shown).toHaveLength(1);
    expect(shown[0].text).toBe("An effect from a passage at Fen reached Tarn. It has reached 1 other place too.");
    expect(foldRipples(shown, "Tarn")).toEqual(shown);
    // Moving on, the same rows read from the next place.
    expect(foldRipples(shown, "Mire")[0].text).toContain("reached Mire. It has reached 1 other place too.");
  });
});
