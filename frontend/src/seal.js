// Where a journey stops when a seal the map already knows about lies on it.
//
// A move is drawn before the server answers it, so a journey into or past a
// sealed room used to paint the room's inside, or the place beyond it, until
// the refusal arrived. The served tree marks each locked room `sealed`, so
// the threshold can be drawn at once (only a Room seals: puzzles/gates.py).
// The server still decides: the move is
// sent, and its answer (or the room's own re-read) replaces this guess.
//
// `from` is the stack the player stands on. A sealed room already on it has
// been entered (the seal never imprisons), unless it is the room `outside`,
// whose threshold the player is standing at.
export function thresholdOn(path, from = [], outside = null) {
  const entered = new Set(from.map(place => place.name));
  if (outside) entered.delete(outside);
  const at = path.findIndex(place => place.level === "Room" && place.sealed === true && !entered.has(place.name));
  if (at < 0) return null;
  const room = path[at];
  return {
    stack: path.slice(0, at + 1),
    notice: {
      room: room.name,
      keeper: path[at - 1]?.name || "",
      beyond: at < path.length - 1 ? path[path.length - 1].name : "",
      presumed: true,
    },
  };
}

// The threshold a reload should return to. The server saves no position at a
// seal (it was not earned), so without this a reload lands in the place
// before it. Kept for the tab only: another tab or device resumes as saved.
const KEY = "nw_threshold";

// `from` is the place the player stood before the threshold: the position the
// server has saved for them while they stand here.
// `invite` marks the invitation this page started under; `active` the one
// in use now. Every tab shares the stored invitation, so when another tab has
// changed it, nothing is written: this page's threshold must not be marked
// as the other viewer's, and their copy is not this page's to remove.
export function rememberThreshold(storage, notice, address, from = "", invite = "", active = invite) {
  if (active !== invite) return;
  try {
    if (notice && !notice.opened) storage.setItem(KEY, JSON.stringify({ room: notice.room, keeper: notice.keeper || "", beyond: notice.beyond || "", address: address || "", from: from || "", invite: invite || "" }));
    else storage.removeItem(KEY);
  } catch { /* memory only */ }
}

// A duplicated tab copies this storage, and a reopened session can restore
// it, so a remembered threshold may be older than the player's last move.
// It is used only while the saved position (`stoodAt`, when the caller knows
// it) is still the place they stood before the threshold. Two viewers can
// stand at the same place, and another tab can change the invitation in use,
// so it must also carry the mark of the invitation now in use (`invite`).
export function savedThreshold(storage, stoodAt, invite) {
  try {
    const saved = JSON.parse(storage.getItem(KEY));
    if (!saved || typeof saved.room !== "string" || !saved.room) return null;
    if (stoodAt !== undefined && (stoodAt || "") !== (saved.from || "")) return null;
    if (invite !== undefined && (invite || "") !== (saved.invite || "")) return null;
    return { room: saved.room, keeper: saved.keeper || "", beyond: typeof saved.beyond === "string" ? saved.beyond : "", address: saved.address || "", from: saved.from || "" };
  } catch { return null; }
}

// A threshold remembered from before a reload holds only while the room the
// world has just served is still sealed. If it has opened, the room is shown
// as the server now has it.
export function heldAfterReload(notice, place) {
  return notice?.presumed && place?.name === notice.room && place.sealed !== true ? null : notice;
}
