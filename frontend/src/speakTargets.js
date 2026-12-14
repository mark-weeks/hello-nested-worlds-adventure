// Who the Speak panel offers beside the place itself: travelers here now, then
// those whose traces are in this place's history, then travelers the player
// has met walking and who have since moved on. The traveler the player asked
// for is always offered, wherever they have walked on to.
export function speakTargets(agentsHere, traces, requested, met = []) {
  const seen = new Map();
  for (const a of agentsHere) seen.set(a.name, { name: a.name, persona: a.persona || "", here: true });
  for (const t of traces) if (!seen.has(t.name)) seen.set(t.name, { ...t, here: false });
  const list = [...seen.values()].slice(0, 4);
  for (const m of met) {
    if (list.length >= 7) break;
    if (!list.some(p => p.name === m.name)) list.push({ name: m.name, persona: m.persona || "", here: false, met: true });
  }
  if (requested && !list.some(p => p.name === requested)) {
    list.push(seen.get(requested) || { name: requested, persona: "", here: false });
  }
  return list;
}

// Travelers the player has seen walking, remembered so they stay addressable
// after their walk ends. Newest first, bounded, one entry per name.
export function rememberTravelers(met, agents) {
  const walking = Object.values(agents || {}).filter(a => a?.name);
  if (!walking.every(a => met.some(m => m.name === a.name && m.persona === (a.persona || ""))) ) {
    const fresh = walking.map(a => ({ name: a.name, persona: a.persona || "", participant_id: a.participant_id || null }));
    return [...fresh, ...met.filter(m => !fresh.some(f => f.name === m.name))].slice(0, 8);
  }
  return met;
}
