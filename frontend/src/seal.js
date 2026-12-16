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

export function rememberThreshold(storage, notice, address) {
  try {
    if (notice && !notice.opened) storage.setItem(KEY, JSON.stringify({ room: notice.room, keeper: notice.keeper || "", address: address || "" }));
    else storage.removeItem(KEY);
  } catch { /* memory only */ }
}

export function savedThreshold(storage) {
  try {
    const saved = JSON.parse(storage.getItem(KEY));
    return saved && typeof saved.room === "string" && saved.room ? saved : null;
  } catch { return null; }
}

// A threshold remembered from before a reload holds only while the room the
// world has just served is still sealed. If it has opened, the room is shown
// as the server now has it.
export function heldAfterReload(notice, place) {
  return notice?.presumed && place?.name === notice.room && place.sealed !== true ? null : notice;
}
