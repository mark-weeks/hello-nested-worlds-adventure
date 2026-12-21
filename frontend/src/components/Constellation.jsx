import { displayName } from "../names.js";

// A light belongs to the whole set and outlasts any of its questions.
// Only the recorded completion names the finisher. Today's solvers can
// be different, even when every question has been answered again.
export default function Constellation({ progress, justCompleted = false, here, onVisit }) {
  if (!progress?.total) return null;
  const { node, of, solved, total, complete, completed_by, completed_at, members = [] } = progress;
  const when = completed_at && new Date(completed_at.replace(" ", "T") + "Z");
  const name = total === 1 ? of.slice(0, -1) : of;
  const rooms = of === "rooms";
  const canVisit = member => !member.solved && member.node !== here.name;
  return (
    <div style={s.wrap}>
      <div role="status" style={s.status}>
        <strong style={s.title}>{justCompleted ? "Constellation lit!" : "Constellation"}</strong>
        {node && node !== here.name && <span> · {displayName(node)}</span>}
        <div style={s.count}>
          {members.length > 0 && <span aria-hidden="true" style={s.lights}>
            {members.map(member => member.solved ? "●" : "○").join("─")}
          </span>}
          <span>{solved} of {total} {name} solved now</span>
        </div>
        {node === here.name && <div>This {rooms ? "region" : "galaxy"}’s puzzle earns separate credit.</div>}
        {!complete && solved < total && <div>
          Solve every {rooms ? "room" : "planetary system"} puzzle to light this constellation.
        </div>}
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
        <summary style={s.summary}>{rooms ? "Rooms" : "Systems"} and credit{members.some(canVisit) && " · Travel"}</summary>
        <div style={s.note}>Each solver earns credit for their question. The first time the set lights, the last solver earns the finish.</div>
        {members.length > 0 && <ul role="list" aria-label="Current questions" style={s.members}>
          {members.map(member => {
            const label = displayName(member.node);
            if (canVisit(member)) {
              const child = here.children?.find(place => place.name === member.node);
              return <li key={member.node}>
                <button type="button" style={s.visit} onClick={() => onVisit(member.node)}>
                  Visit {label} — unanswered
                  {child?.sealed && <span style={s.seal}>Sealed · solve its puzzle to enter</span>}
                </button>
              </li>;
            }
            return <li key={member.node}>
              {label} — {member.solved
                ? member.solver ? <>solved by <bdi>{member.solver}</bdi></> : "solved"
                : "unanswered"}
            </li>;
          })}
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
  members: { display:"grid", gap:8, listStyle:"none", margin:0, padding:"0 0 12px" },
  visit: { width:"100%", textAlign:"left", overflowWrap:"anywhere" },
  seal: { display:"block", color:"var(--muted)" },
};
