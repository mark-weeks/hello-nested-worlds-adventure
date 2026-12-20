// Shared by the bounded feed and the paginated Chronicle. The summary is
// compact, the disclosure retains the complete recorded lines in time order.
export default function EventLine({ event, children }) {
  if (!event.records) return children;
  return <details>
    <summary>{children}</summary>
    {event.records.map((record, i) => <p key={i}>
      {record.at && <span>{record.at} UTC · </span>}
      {record.id && <span>Event #{record.id} · </span>}
      {record.text}
    </p>)}
  </details>;
}
