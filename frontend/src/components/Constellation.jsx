import { displayName } from "../names.js";

// A light belongs to the whole set and outlasts any of its questions.
// Only the recorded completion names the finisher. Today's solvers can
// be different, even when every question has been answered again.
export default function Constellation({ progress, justCompleted = false, here }) {
  if (!progress?.total) return null;
  const { node, of, solved, total, complete, completed_by, completed_at, members = [] } = progress;
  const when = completed_at && new Date(completed_at.replace(" ", "T") + "Z");
  const name = total === 1 ? of.slice(0, -1) : of;
  return (
    <div style={s.wrap}>
      <div role="status" style={s.status}>
        <strong style={s.title}>{justCompleted ? "Constellation lit!" : "Constellation"}</strong>
        {node && node !== here && <span> · {displayName(node)}</span>}
        <div style={s.count}>
          {members.length > 0 && <span aria-hidden="true" style={s.lights}>
            {members.map(member => member.solved ? "●" : "○").join("─")}
          </span>}
          <span>{solved} of {total} {name} solved now</span>
        </div>
        {!complete && solved === total && <div>
          All current questions are solved. No first lighting was recorded.
          Solving a renewed question can light this set.
        </div>}
        {complete && <div>
          First lit{completed_by && <> by <bdi>{completed_by}</bdi></>}
          {when && Number.isFinite(when.getTime()) && <> on <time dateTime={when.toISOString()}>{when.toLocaleDateString(undefined, {dateStyle: "medium"})}</time></>}.
          {" "}Renewed questions count as solves without lighting the set again.
        </div>}
      </div>
      <details>
        <summary style={s.summary}>{of === "rooms" ? "Rooms" : "Systems"} and credit</summary>
        <div style={s.note}>Solve every current {of === "rooms" ? "room in the region" : "system in the galaxy"} to light the set once. Each solver earns credit for their question. The last solver earns the finish.</div>
        {members.length > 0 && <ul aria-label="Current questions" style={s.members}>
          {members.map(member => <li key={member.node}>
            {displayName(member.node)} — {member.solved
              ? member.solver ? <>solved by <bdi>{member.solver}</bdi></> : "solved"
              : "unanswered"}
          </li>)}
        </ul>}
      </details>
    </div>
  );
}

const s = {
  wrap: { padding:"12px 12px 0", background:"var(--raised)", borderRadius:"var(--contour)", overflowWrap:"anywhere", fontSize:".875rem" },
  status: { color:"var(--text)" },
  title: { color:"var(--accent)" },
  count: { display:"flex", flexWrap:"wrap", alignItems:"center", gap:"0 12px", margin:"4px 0" },
  lights: { color:"var(--accent)", fontSize:"1rem" },
  note: { color:"var(--muted)", paddingBottom:8 },
  summary: { paddingInline:0 },
  members: { margin:0, padding:"0 0 12px 1.25rem", lineHeight:1.7 },
};
