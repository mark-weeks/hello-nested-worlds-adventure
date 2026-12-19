// Rows the text panel derives from served data, kept apart so they can be tested.

// Units belong to the reading. Keep the actual number (including zero)
// and all categorical values intact so an old question can still be solved.
const readings = new Map([
  ["age_billion_years", ["age", "billion years"]],
  ["hum_period_years", ["hum period", "years"]],
  ["vacuum_hum_hz", ["vacuum hum", "Hz"]],
  ["black_hole_mass_solar", ["black hole mass", "solar masses"]],
  ["drift_kmps", ["drift", "km/s"]],
  ["ecliptic_tilt_deg", ["orbital tilt", "degrees"]],
  ["day_length_hours", ["day length", "hours"]],
  ["extent_km", ["extent", "km"]],
  ["ceiling_m", ["ceiling height", "m"]],
  ["weight_kg", ["weight", "kg"]],
  ["age_years", ["age", "years"]],
  ["mass_amu", ["molecular mass", "amu"]],
  ["resonance_nm", ["resonance", "nm"]],
  ["contains_npc", ["resident character"]],
  ["has_settlement", ["settlement"]],
]);

function propertyReading(k, v) {
  const [label, unit] = readings.get(k) ?? [k === "locked" ? "has a seal" : k.replaceAll("_", " ")];
  if (typeof v === "boolean") return [label, v ? "yes" : "no"];
  if (v === null) return [label, "unknown"];
  if (typeof v === "object") return [label, JSON.stringify(v)];
  return [label, unit ? `${v} ${unit}` : String(v)];
}

// Replay History is the one place to read the full state at the chosen step.
export function replayRows(node) {
  return Object.entries(node.properties || {}).map(([k, v]) => propertyReading(k, v));
}

export function conditionRows(node, { snapshot = false } = {}) {
  return Object.entries(node.properties || {})
    .filter(([k, v]) => k !== "aspect" && k !== "has_puzzle" && (v === null || typeof v !== "object"))
    .map(([k, v]) => {
      // A saved lock flag records that this room has a seal. Only a live
      // reading knows whether the seal is currently open.
      if (k === "locked" && !snapshot) return ["seal", node.sealed === false ? "open" : v ? "sealed" : "none"];
      return propertyReading(k, v);
    });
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
