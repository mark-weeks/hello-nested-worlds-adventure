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
  // Readings the round 5 playtest could not place: a bare number with no
  // unit or scale, and a count of worlds beside a shorter list of passages.
  ["gravity", ["gravity", "g"]],
  // Density is born between 50 and 500 and acts move it past either end,
  // so the range is given as where galaxies begin, not as a fixed scale.
  ["star_density", ["stellar density", "(galaxies begin between 50 and 500)"]],
  ["planet_count", ["worlds in orbit"]],
  ["contains_npc", ["resident character"]],
  ["has_settlement", ["settlement"]],
]);

// A whole number of six digits or more is grouped, as the place's own
// sentence groups it ("572,084,853 people live here"). The digits are the
// same; fractions and shorter numbers are shown exactly as served.
function plain(v) {
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (v === null || v === undefined) return "unknown";
  if (typeof v === "number" && Number.isInteger(v) && Math.abs(v) >= 100000) return v.toLocaleString("en-US");
  return String(v);
}

// Nested state (a resonance, a list of echoes) in words, not as stored JSON.
function nested(v) {
  if (Array.isArray(v)) return v.length ? v.map(item => item !== null && typeof item === "object" ? nested(item) : plain(item)).join(", ") : "none";
  const parts = Object.entries(v).map(([k, item]) =>
    `${k.replaceAll("_", " ")} ${item === null || typeof item !== "object" ? plain(item) : Array.isArray(item) ? nested(item) : `(${nested(item)})`}`);
  return parts.length ? parts.join(" · ") : "none";
}

function propertyReading(k, v) {
  const [label, unit] = readings.get(k) ?? [k === "locked" ? "has a seal" : k.replaceAll("_", " ")];
  if (v !== null && typeof v === "object") return [label, nested(v)];
  return [label, unit && typeof v === "number" ? `${plain(v)} ${unit}` : plain(v)];
}

// A solve can settle a disturbance, stabilize the place and lower danger
// together. Tell only the changes the world actually recorded.
export function changeLine(changed) {
  const { disturbed, stabilized, danger_level: danger, ...other } = changed || {};
  const lines = [];
  if (disturbed === false) lines.push("You settled the disturbance here.");
  if (stabilized === true) lines.push("This place is now stable.");
  if (typeof danger === "number") lines.push(`The danger level fell to ${danger}.`);
  // Keep unexpected future fields readable with the same units as Conditions.
  for (const [k, v] of Object.entries(other)) {
    const [label, value] = propertyReading(k, v);
    lines.push(`The ${label} is now ${value}.`);
  }
  return lines.join(" ");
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
  ["Causal pressure", "How strongly actions here and nearby have affected this place, from 0 to 1. A reading of 0 is hidden. A passage marked \u2248 pressure stands at 0.3 or more."],
  ["kindling", "A mark left by the Kindle action in a galaxy."],
  ["retained trace", "A memory of an earlier interaction at this place."],
  ["stabilized", "An answered question, here or nearby, settled this place."],
  ["disturbed", "A consequence roughened this place. Fresh unrest also ends stabilized, and an answered question ends disturbed."],
  ["condition", "The state of its matter: pristine, worn, damaged, then corrupted. Strong consequences wear it down."],
  ["danger level", "From 1 to 10. An answered question lowers it and an alert raises it. A passage shows it from 7."],
  ["\u25c8 and \u2726", "\u25c8 marks a player. \u2726 marks an AI traveler."],
];
