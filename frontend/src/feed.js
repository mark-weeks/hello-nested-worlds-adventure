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

// Folding twice gives the same rows: a folded row keeps its own words and,
// for each other place already counted, that place's own line. So rows folded
// at backfill fold again with the live arrivals that come after them, and a
// later fold that knows where the reader stands (`here`) can still show the
// arrival at that place, whichever arrival the earlier fold had shown.
export function foldRipples(events, here = null) {
  const first = new Map();
  const out = [];
  const count = (shown, receiver, text) => { if (receiver && !shown.others.has(receiver)) shown.others.set(receiver, text); };
  for (const event of events) {
    const ripple = event.ripple;
    if (!ripple) { out.push(event); continue; }
    let shown = first.get(ripple.key);
    if (!shown) {
      shown = { event, base: ripple.base ?? event.text, others: new Map() };
      first.set(ripple.key, shown);
      out.push(shown);
    } else {
      count(shown, ripple.receiver, ripple.base ?? event.text);
    }
    for (const [place, text] of ripple.also || []) count(shown, place, text);
  }
  return out.map(row => {
    if (!row.others) return row;
    const { event, others } = row;
    let { base } = row;
    let receiver = event.ripple.receiver;
    if (here && receiver !== here && others.has(here)) {
      if (receiver) others.set(receiver, base);
      base = others.get(here);
      receiver = here;
    }
    others.delete(receiver);
    const n = others.size;
    return { ...event,
      text: n ? `${base} It has reached ${n} other place${n === 1 ? "" : "s"} too.` : base,
      ripple: { ...event.ripple, receiver, base, also: [...others] } };
  });
}
