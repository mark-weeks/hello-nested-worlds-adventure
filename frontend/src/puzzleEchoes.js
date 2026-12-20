// Keep the latest Resonant Word's replies in this tab. A reply repeats
// guessed letters, so restore only after the server confirms the viewer.
// Never persist the input field, an answer, or another player's guesses.
const KEY = "nw_puzzle_echoes";

export function forgetEchoes(node) {
  try {
    if (!node || JSON.parse(sessionStorage.getItem(KEY))?.node === node) sessionStorage.removeItem(KEY);
  } catch { /* browser storage may be unavailable */ }
}

export function readEchoes(viewer, seed, node, puzzle) {
  if (!viewer) return [];
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY));
    if (!saved) return [];
    if (saved.viewer !== viewer || saved.seed !== seed) {
      forgetEchoes();
      return [];
    }
    if (saved.node !== node) return [];
    if (puzzle.solved || puzzle.mode !== "resonance" || saved.epoch !== puzzle.epoch ||
        saved.name !== puzzle.name || saved.attempt > puzzle.attempt) {
      forgetEchoes();
      return [];
    }
    return saved.lines.filter(line => typeof line === "string").slice(0, puzzle.attempt);
  } catch { return []; }
}

export function saveEchoes(viewer, seed, node, puzzle, attempt, lines) {
  if (!viewer) return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({viewer, seed, node, name: puzzle.name, epoch: puzzle.epoch, attempt, lines}));
  } catch { /* the replies still show in memory */ }
}
