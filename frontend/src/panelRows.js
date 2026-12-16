// Rows the text panel derives from served data, kept apart so they can be tested.

// What a place shows of itself. Two generated flags are told in the world's
// terms: `locked` as the state of its seal, and `has_puzzle` not at all,
// because every place can ask a question and the Puzzle tab is where it does.
export function conditionRows(node) {
  return Object.entries(node.properties || {})
    .filter(([k, v]) => k !== "aspect" && k !== "has_puzzle" && (v === null || typeof v !== "object"))
    .map(([k, v]) => k === "locked"
      ? ["seal", node.sealed === false ? "open" : v ? "sealed" : "none"]
      : [k.replaceAll("_", " "), String(v)]);
}

// The first row for each participant wins, preferring one that has arrived.
export function uniqueTravelers(players) {
  const rows = new Map();
  for (const p of players) {
    const id = p.participant_id || `session:${p.session_id}`;
    if (!rows.has(id) || (!rows.get(id).node && p.node)) rows.set(id, p);
  }
  return [...rows.values()];
}

// The words and marks a place shows without explaining them, each with one
// plain sentence. The Player's Guide carries the same sentences
// (static/guide.html, "Words on the screen"); a test keeps the two in step.
export const TERMS = [
  ["Causal pressure", "How much the consequences of acts here and nearby have pressed on this place. A passage marked \u2248 pressure stands at 0.3 or more."],
  ["stabilized", "An answered question, here or nearby, settled this place."],
  ["disturbed", "A consequence roughened this place. Fresh unrest also ends stabilized."],
  ["condition", "The state of its matter: pristine, worn, damaged, then corrupted. Strong consequences wear it down."],
  ["danger level", "From 1 to 10. An answered question lowers it and an alert raises it. A passage shows it from 7."],
  ["\u25c8 and \u2726", "\u25c8 marks a player. \u2726 marks an AI traveler."],
];
