// Use the server's evidence, never a similarity of wording, to identify one
// action's arrivals. A missing source is a gap in the record, not a shared ID.
const recorded = id => Number.isSafeInteger(id) && id > 0;

export function rippleOf(narration) {
  if (narration?.phase !== "arrival" || !recorded(narration.source_event_id)
      || typeof narration.text !== "string" || !narration.receiver) return null;
  return { key: "#" + narration.source_event_id, receiver: narration.receiver };
}

// Compact only the verified final reference in an authored line. Chat,
// unlinked records and anything within the player's own words stay verbatim.
// A live notice may lack the stored timestamp. Never substitute browser time.
export function eventLine(entry, text) {
  const { narration } = entry;
  if (!narration?.text || !text.endsWith(narration.text)) return { text };
  const id = entry.event_id ?? entry.id;
  const source = narration.source_event_id;
  const prefix = narration.phase === "situation" ? "Source event" : "Source action";
  const suffix = recorded(source) ? ` ${prefix} #${source}.`
    : recorded(id) && ["accepted", "action"].includes(narration.phase) ? ` Action #${id}.` : null;
  const ripple = rippleOf(narration);
  if (!ripple && (!suffix || !text.endsWith(suffix))) return { text };
  const base = suffix && text.endsWith(suffix) ? text.slice(0, -suffix.length) : text;
  return { text: base, ripple, records: [{ id, at: entry.at, text: narration.text, base, receiver: ripple?.receiver }] };
}

// Backfill folds before the feed cap. Rendering can fold again with new live
// arrivals, preferring the reader's place. Keep every individual record, even
// multiple arrivals at one receiver. Only places in the summary are distinct.
export function foldRipples(events, here = null) {
  const first = new Map();
  const out = [];
  for (const event of events) {
    if (!event.ripple) { out.push(event); continue; }
    const key = event.ripple.key;
    let group = first.get(key);
    if (!group) {
      group = { ...event, records: [] };
      first.set(key, group);
      out.push(group);
    }
    group.records.push(...event.records);
  }
  for (const group of first.values()) {
    const places = new Set(group.records.map(record => record.receiver));
    const lead = group.records.find(record => record.receiver === here) || group.records[0];
    const n = places.size - 1;
    group.text = lead.base + (n ? ` It has reached ${n} other place${n === 1 ? "" : "s"} too.` : "");
  }
  return out;
}
