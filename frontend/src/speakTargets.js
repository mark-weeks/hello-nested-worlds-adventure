// Who can be addressed beside the place: travelers standing here now, then
// those whose traces are in this place's history. The traveler the player
// asked for is always offered, wherever they have walked on to.
export function speakTargets(agentsHere, traces, requested) {
  const seen = new Map();
  for (const a of agentsHere) seen.set(a.name, { name: a.name, persona: a.persona || "", here: true });
  for (const t of traces) if (!seen.has(t.name)) seen.set(t.name, { ...t, here: false });
  const list = [...seen.values()].slice(0, 4);
  if (requested && !list.some(p => p.name === requested)) {
    list.push(seen.get(requested) || { name: requested, persona: "", here: false });
  }
  return list;
}
