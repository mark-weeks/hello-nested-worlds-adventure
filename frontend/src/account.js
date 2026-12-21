// The corner controls: what the avatar button shows, how the account menu
// moves under the keyboard, and where this browser keeps the mute choice.

// The menu starts with a four-column picker when a profile is available.
// Up and down leave the grid at its edges. Left and right visit each icon.
export function menuStep(count, index, key, avatars = 0) {
  if (!count) return -1;
  if (index >= 0 && index < avatars) {
    if (key === "ArrowLeft") return (index + avatars - 1) % avatars;
    if (key === "ArrowRight") return (index + 1) % avatars;
    if (key === "ArrowDown") return Math.min(index + 4, avatars) % count;
    if (key === "ArrowUp") return index < 4 ? count - 1 : index - 4;
  }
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
