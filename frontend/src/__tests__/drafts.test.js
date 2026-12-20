import { describe, expect, it } from "vitest";
import { forgetDrafts, keepDraft, keepSpeechDrafts, savedDraft, savedSpeechDrafts } from "../drafts.js";

function storage(broken = false) {
  const data = new Map();
  return {
    getItem: key => { if (broken) throw new Error("denied"); return data.has(key) ? data.get(key) : null; },
    setItem: (key, value) => { if (broken) throw new Error("denied"); data.set(key, String(value)); },
    removeItem: key => { data.delete(key); },
    data,
  };
}

describe("unsent text kept for the tab", () => {
  it("returns a Speak and a chat draft after a reload, each on its own", () => {
    const tab = storage();
    keepDraft(tab, "speak", "What do you guard?", "aaaa0001");
    keepDraft(tab, "chat", "anyone near the gallery?", "aaaa0001");
    expect(savedDraft(tab, "speak", "aaaa0001")).toBe("What do you guard?");
    expect(savedDraft(tab, "chat", "aaaa0001")).toBe("anyone near the gallery?");
  });

  it("forgets a draft once it is sent or cleared, and leaves nothing behind", () => {
    const tab = storage();
    keepDraft(tab, "speak", "half a thought", "aaaa0001");
    keepDraft(tab, "speak", "", "aaaa0001");
    expect(savedDraft(tab, "speak", "aaaa0001")).toBe("");
    expect(tab.data.size).toBe(0);
  });

  it("shows a draft to no one who enters under another invitation", () => {
    const tab = storage();
    keepDraft(tab, "speak", "private to the first viewer", "aaaa0001");
    expect(savedDraft(tab, "speak", "bbbb0002")).toBe("");
    // The second viewer's first keystroke replaces the first viewer's drafts.
    keepDraft(tab, "chat", "hello", "bbbb0002");
    expect(savedDraft(tab, "speak", "aaaa0001")).toBe("");
    expect(savedDraft(tab, "chat", "bbbb0002")).toBe("hello");
  });

  it("writes nothing when another tab has changed the invitation in use", () => {
    const tab = storage();
    keepDraft(tab, "speak", "typed under the old invitation", "aaaa0001", "bbbb0002");
    expect(tab.data.size).toBe(0);
  });

  it("holds to each box's own length and ignores other kinds and bad storage", () => {
    const tab = storage();
    keepDraft(tab, "chat", "x".repeat(400), "a");
    expect(savedDraft(tab, "chat", "a")).toHaveLength(256);
    keepDraft(tab, "password", "no", "a");
    expect(savedDraft(tab, "password", "a")).toBe("");
    tab.data.set("nw_drafts", "{not json");
    expect(savedDraft(tab, "speak", "a")).toBe("");
    const denied = storage(true);
    expect(() => keepDraft(denied, "speak", "text", "a")).not.toThrow();
    expect(savedDraft(denied, "speak", "a")).toBe("");
    forgetDrafts(tab);
    expect(tab.data.size).toBe(0);
  });
});

it("separates named drafts, upgrades a place draft and preserves chat without leaking to another invitation", () => {
  const tab = storage();
  keepDraft(tab, "speak", "Where am I?", "a");
  keepDraft(tab, "chat", "Hello all", "a");
  const drafts = savedSpeechDrafts(tab, "a");
  expect(drafts.get("node")).toBe("Where am I?");
  drafts.set("Tessera", "Hello Tessera");
  drafts.set("Halden", "What news?");
  keepSpeechDrafts(tab, drafts, "a", "a");
  expect(savedSpeechDrafts(tab, "a")).toEqual(drafts);
  expect(savedSpeechDrafts(tab, "b").size).toBe(0);
  expect(savedDraft(tab, "chat", "a")).toBe("Hello all");
  keepSpeechDrafts(tab, new Map(), "a", "b");
  expect(savedSpeechDrafts(tab, "a")).toEqual(drafts);
  keepDraft(tab, "chat", "", "a");
  keepSpeechDrafts(tab, new Map(), "a", "a");
  expect(tab.data.size).toBe(0);
});
