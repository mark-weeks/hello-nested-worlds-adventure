import { describe, expect, it } from "vitest";
import { readChatLog, restoredFor, writeChatLog } from "../chatLog.js";

function storage() {
  const kept = new Map();
  return { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k) };
}
const lines = [
  { id: 9, type: "chat", name: "Ada", text: "Second.", liveParticipant: "a".repeat(32), evidenceRef: "ref-1" },
  { id: 8, type: "system", chatReply: true, text: "✕ That line was held." },
  { id: 7, type: "chat", name: "Grok-test", text: "First." },
];

describe("chat lines kept for the tab", () => {
  it("come back after a reload in the same order, marked as restored", () => {
    const tab = storage();
    writeChatLog(tab, "viewer-1", lines);
    const { viewer, lines: back } = readChatLog(tab);
    expect(viewer).toBe("viewer-1");
    expect(back.map(l => [l.type, l.name, l.text])).toEqual([
      ["chat", "Ada", "Second."], ["system", undefined, "✕ That line was held."], ["chat", "Grok-test", "First."]]);
    expect(back.every(l => l.restored && l.id < 0)).toBe(true);
    expect(new Set(back.map(l => l.id)).size).toBe(3);
    // Still matched to a block made later, and nothing else of the line is kept.
    expect(back[0].liveParticipant).toBe("a".repeat(32));
    expect(tab.getItem("nw_chat_lines")).not.toContain("ref-1");
  });

  it("keeps five lines and writes nothing before the viewer is known", () => {
    const tab = storage();
    writeChatLog(tab, null, lines);
    expect(readChatLog(tab)).toEqual({ viewer: null, lines: [] });
    writeChatLog(tab, "v", Array.from({ length: 9 }, (_, i) => ({ type: "chat", name: "Ada", text: `line ${i}` })));
    expect(readChatLog(tab).lines.map(l => l.text)).toEqual(["line 0", "line 1", "line 2", "line 3", "line 4"]);
  });

  it("are not shown to another viewer, or after the server's handles change", () => {
    const restored = readChatLogFrom("viewer-1");
    const arrived = { id: 1, type: "chat", name: "Bo", text: "New." };
    expect(restoredFor([arrived, ...restored], "viewer-1", "viewer-1")).toHaveLength(4);
    expect(restoredFor([arrived, ...restored], "viewer-1", "viewer-2")).toEqual([arrived]);
    expect(restoredFor([arrived], null, "viewer-2")).toEqual([arrived]);
  });

  it("read nothing from damaged storage", () => {
    const tab = storage();
    tab.setItem("nw_chat_lines", JSON.stringify({ viewer: "v", lines: [{ type: "chat", text: "no name" }, { text: 4 }, null, { type: "chat", name: "Ada", text: "ok" }] }));
    expect(readChatLog(tab).lines.map(l => l.text)).toEqual(["ok"]);
    tab.setItem("nw_chat_lines", JSON.stringify({ viewer: "", lines }));
    expect(readChatLog(tab).lines).toEqual([]);
    tab.setItem("nw_chat_lines", "nonsense");
    expect(readChatLog(tab)).toEqual({ viewer: null, lines: [] });
    tab.setItem("nw_chat_lines", JSON.stringify({ lines: [] }));
    expect(readChatLog(tab).viewer).toBeNull();
  });

  function readChatLogFrom(viewer) {
    const tab = storage();
    writeChatLog(tab, viewer, lines);
    return readChatLog(tab).lines;
  }
});
