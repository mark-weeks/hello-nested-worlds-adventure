// Recent events, folded so one action's ripple reads as one line.
//
// Every place a consequence reaches reports its own arrival, so a single act
// filled the feed with twenty near-identical lines (round 5 playtest). The
// arrivals of one source are shown as the newest of them, with a count of
// the other places it has reached. Nothing is dropped from the record: the
// full chronicle lists every arrival.

// What ties an arrival to its source: the recorded source action when the
// server names one, otherwise the origin and the words before "reached".
export function rippleOf(narration) {
  if (!narration || narration.phase !== "arrival" || typeof narration.text !== "string") return null;
  const source = Number.isInteger(narration.source_event_id) ? `#${narration.source_event_id}`
    : `${narration.origin || ""}|${narration.text.split(" reached ")[0]}`;
  return { key: source, receiver: narration.receiver || "" };
}

// Folding twice gives the same rows: a folded row keeps its own words and
// the places already counted, so rows folded at backfill fold again with the
// live arrivals that come after them. Where one of a source's arrivals is at
// the place the reader stands in (`here`), that one is the line shown.
export function foldRipples(events, here = null) {
  const first = new Map();
  const out = [];
  for (const event of events) {
    const ripple = event.ripple;
    if (!ripple) { out.push(event); continue; }
    let shown = first.get(ripple.key);
    if (!shown) {
      shown = { event, base: ripple.base ?? event.text, others: new Set() };
      first.set(ripple.key, shown);
      out.push(shown);
    } else if (here && ripple.receiver === here && shown.event.ripple.receiver !== here) {
      if (shown.event.ripple.receiver) shown.others.add(shown.event.ripple.receiver);
      shown.event = event;
      shown.base = ripple.base ?? event.text;
    } else if (ripple.receiver) {
      shown.others.add(ripple.receiver);
    }
    for (const place of ripple.also || []) shown.others.add(place);
  }
  return out.map(row => {
    if (!row.others) return row;
    const { event, base, others } = row;
    others.delete(event.ripple.receiver);
    const n = others.size;
    return { ...event,
      text: n ? `${base} It has reached ${n} other place${n === 1 ? "" : "s"} too.` : base,
      ripple: { ...event.ripple, base, also: [...others] } };
  });
}
