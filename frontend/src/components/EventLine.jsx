import { localWhen } from "../mutations.js";

// Keep the exact recorded instant, including fractional seconds. Live
// notices that lack a timestamp should not gain one on the client.
export function EventTime({ at, style }) {
  if (!at) return null;
  return <time style={style} dateTime={at.replace(" ", "T") + "Z"} title={`Your local time · ${at} UTC`}>
    {localWhen(at)}
  </time>;
}

// The bounded feed and paginated Chronicle retain each recorded line,
// newest first, behind the same compact summary.
export default function EventLine({ event, children }) {
  if (!event.records) return children;
  return <details>
    <summary>{children}</summary>
    {event.records.map((record, i) => <p key={i}>
      {record.at && <><EventTime at={record.at} /> · </>}
      {record.id && <span>Event #{record.id} · </span>}
      {record.text}
    </p>)}
  </details>;
}
