// Unsent text in the Speak and chat boxes, kept for this tab so a page reload
// does not lose it (round 5 playtest: travel kept a draft, a reload did not).
// Browser storage only, for the tab only: nothing is sent or stored on the
// server, and closing the tab discards it. A draft is kept under the mark of
// the invitation it was typed under and is shown to no other viewer.
const KEY = "nw_drafts";
const LIMITS = { speak: 1024, chat: 256 };

function read(storage) {
  try {
    const saved = JSON.parse(storage.getItem(KEY));
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  } catch { return {}; }
}

export function savedDraft(storage, kind, invite) {
  const saved = read(storage);
  if ((saved.invite || "") !== (invite || "")) return "";
  const text = saved[kind];
  return typeof text === "string" ? text.slice(0, LIMITS[kind]) : "";
}

// `invite` marks the invitation this page started under; `active` the one in
// use now. Every tab shares the stored invitation, so when another tab has
// changed it nothing is written (the same rule as a remembered threshold).
export function keepDraft(storage, kind, text, invite = "", active = invite) {
  if (!(kind in LIMITS) || active !== invite) return;
  try {
    const saved = read(storage);
    const next = (saved.invite || "") === (invite || "") ? saved : {};
    next.invite = invite || "";
    if (text) next[kind] = String(text).slice(0, LIMITS[kind]);
    else delete next[kind];
    if (next.speak || next.chat) storage.setItem(KEY, JSON.stringify(next));
    else storage.removeItem(KEY);
  } catch { /* memory only */ }
}

export function forgetDrafts(storage) {
  try { storage.removeItem(KEY); } catch { /* memory only */ }
}
