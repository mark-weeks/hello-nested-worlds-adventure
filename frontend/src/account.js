// The corner controls: what the avatar button shows, how the account menu
// moves under the keyboard, and where this browser keeps the mute choice.

// The four preset avatars a profile can hold (persistence/participants.py).
export const AVATARS = [
  ["lantern", "🏮", "Lantern"],
  ["leaf", "🍃", "Leaf"],
  ["star", "✦", "Star"],
  ["river", "≋", "River"],
];

// Before the profile is read, or where it cannot be, the button shows the
// first letter of the traveler's name.
export function avatarGlyph(avatar, name = "") {
  const found = AVATARS.find(([id]) => id === avatar);
  if (found) return found[1];
  return [...name.trim()][0]?.toUpperCase() || "◈";
}

// Arrow keys walk the menu and wrap; Home and End jump to its ends. Any
// other key leaves the position alone.
export function menuStep(count, index, key) {
  if (!count) return -1;
  if (key === "ArrowDown") return (index + 1) % count;
  if (key === "ArrowUp") return (index - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return index;
}

const MUTED_KEY = "nw_sound_muted";
// The folded "Sound & help" control kept a pause under this key for good,
// with nothing on screen to show it. That choice is dropped once.
const LEGACY_KEY = "nw_sound_preference";

// Sound is on unless this browser muted it with the corner button.
export function soundWanted(storage) {
  try {
    storage.removeItem(LEGACY_KEY);
    return storage.getItem(MUTED_KEY) !== "1";
  } catch {
    return true;
  }
}

export function rememberSound(storage, on) {
  try {
    if (on) storage.removeItem(MUTED_KEY);
    else storage.setItem(MUTED_KEY, "1");
  } catch { /* the choice lasts for this visit only */ }
}
