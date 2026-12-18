// The few chat lines shown beside the chat box, kept for this tab so a reload
// does not empty them. Browser storage only: nothing is added on the server,
// and closing the tab discards them. They are stored with the viewer they
// were shown to, and are not shown to anyone else who enters in the same tab.
const KEY = "nw_chat_lines";
const KEPT = 5;

export function readChatLog(storage) {
  try {
    const saved = JSON.parse(storage.getItem(KEY));
    if (!saved || typeof saved.viewer !== "string" || !saved.viewer || !Array.isArray(saved.lines)) return { viewer: null, lines: [] };
    const lines = saved.lines
      .filter(line => line && typeof line.text === "string" && (line.type !== "chat" || typeof line.name === "string"))
      .slice(0, KEPT)
      // Negative ids cannot meet the ids of lines that arrive after the reload.
      .map((line, index) => ({
        type: line.type === "chat" ? "chat" : "system", text: line.text,
        ...(line.type === "chat" ? { name: line.name } : { chatReply: true }),
        ...(typeof line.liveParticipant === "string" ? { liveParticipant: line.liveParticipant } : {}),
        restored: true, id: -(index + 1),
      }));
    return { viewer: saved.viewer, lines };
  } catch { return { viewer: null, lines: [] }; }
}

export function writeChatLog(storage, viewer, lines) {
  if (!viewer) return;
  try {
    storage.setItem(KEY, JSON.stringify({ viewer, lines: lines.slice(0, KEPT).map(line => ({
      type: line.type, text: line.text,
      ...(line.type === "chat" ? { name: line.name } : {}),
      ...(line.liveParticipant ? { liveParticipant: line.liveParticipant } : {}),
    })) }));
  } catch { /* memory only */ }
}

// Saved lines are shown only once the server has said who is looking and
// that viewer's blocks are known: until then they stay out of the page, so a
// stalled connection never shows one viewer's lines to another. A different
// viewer gets none of them. A server restart mints new viewer handles, so it
// drops them too: a line could then no longer be matched to a block.
// `blocked` holds the handles the viewer has blocked. Lines that arrived
// since the reload stay above the restored ones.
export function restoredFor(saved, viewer, blocked, lines) {
  if (!saved?.viewer || !viewer || saved.viewer !== viewer) return lines;
  const kept = saved.lines.filter(line => !line.liveParticipant || !blocked.has(line.liveParticipant));
  return [...lines.filter(line => !line.restored), ...kept].slice(0, KEPT);
}
