// Who the Speak panel offers beside the place itself: travelers here now, then
// those whose traces are in this place's history, then travelers the player
// has met walking and who have since moved on. The traveler the player asked
// for is always offered, wherever they have walked on to. Nobody is dropped
// for want of room: the picker scrolls and filters.
export function speakTargets(agentsHere, traces, requested, met = []) {
  const seen = new Map();
  for (const a of agentsHere) seen.set(a.name, { name: a.name, persona: a.persona || "", here: true });
  for (const t of traces) if (!seen.has(t.name)) seen.set(t.name, { ...t, here: false });
  for (const m of met) {
    if (!seen.has(m.name)) seen.set(m.name, { name: m.name, persona: m.persona || "", here: false, met: true });
  }
  if (requested && !seen.has(requested)) seen.set(requested, { name: requested, persona: "", here: false });
  return [...seen.values()];
}

// The picker's sections, in the order they are read. A traveler asked for
// from elsewhere, with no trace here and no meeting remembered, is "Elsewhere".
export function speakGroups(targets, traces = []) {
  const traced = new Set(traces.map(t => t.name));
  const groups = [
    ["Here now", targets.filter(p => p.here)],
    ["Left a trace here", targets.filter(p => !p.here && !p.met && traced.has(p.name))],
    ["Met earlier", targets.filter(p => p.met)],
    ["Elsewhere", targets.filter(p => !p.here && !p.met && !traced.has(p.name))],
  ];
  return groups.filter(([, people]) => people.length).map(([label, people]) => ({ label, people }));
}

// Travelers the player has seen walking, remembered so they stay addressable
// after their walk ends. Newest first, bounded, one entry per name.
export function rememberTravelers(met, agents) {
  const walking = Object.values(agents || {}).filter(a => a?.name);
  if (!walking.every(a => met.some(m => m.name === a.name && m.persona === (a.persona || ""))) ) {
    const fresh = walking.map(a => ({ name: a.name, persona: a.persona || "" }));
    return [...fresh, ...met.filter(m => !fresh.some(f => f.name === m.name))].slice(0, 8);
  }
  return met;
}
