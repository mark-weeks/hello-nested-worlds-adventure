import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { betaKey, inviteMark } from "../auth.js";
import { joinedTurns } from "../speech.js";
import { displayName } from "../names.js";
import { EventTime } from "./EventLine.jsx";

// Keyed by the recipient. History belongs to the current viewer, never
// fetched by a display name. Switching recipients cancels an old read.
export default function SpeechThread({viewer, draft, node, seed, playerName, target, box}) {
  const place = target === "node";
  const name = place ? "this place" : target;
  const thread = JSON.stringify([seed, place ? "place" : "agent", place ? node : target]);
  const [history, setHistory] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  const transcript = useRef(null);
  // A send still in flight when the player returns remains live.
  const [answered] = useState(() => new Set(draft.turns.filter(t => t.reply).map(t => t.key)));
  const rows = joinedTurns(history, draft.turns.filter(t => t.thread === thread), answered);
  const latest = rows.at(-1);
  const loading = latest?.reply === null;
  const active = draft.invite === inviteMark();

  useEffect(() => {
    // A saved position alone does not establish a participant. Wait for
    // the authenticated welcome before asking for personal exchanges.
    if (!active || !viewer || !betaKey()) return;
    const request = new AbortController();
    const recipient = place ? "node_name=" + encodeURIComponent(node) : "agent_name=" + encodeURIComponent(target);
    fetch(`/speech/history?seed=${seed ?? 0}&${recipient}`, {
      headers: {"X-Beta-Key": betaKey()}, signal: request.signal, cache: "no-store",
    })
      .then(async r => {
        if (!r.ok) throw new Error("unavailable");
        const {turns} = await r.json();
        if (!Array.isArray(turns) || turns.some(t => !Number.isSafeInteger(t?.id)
            || typeof t.message !== "string" || typeof t.response !== "string")) throw new Error("unavailable");
        if (!request.signal.aborted && inviteMark() === draft.invite) setHistory(turns);
      })
      .catch(() => { if (!request.signal.aborted) setUnavailable(true); });
    return () => request.abort();
  }, [active, draft.invite, node, place, seed, target, viewer]);

  useLayoutEffect(() => {
    const log = transcript.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [latest?.key, latest?.reply?.line, history]);

  function send() {
    if (!loading && active) draft.send({target, thread, node, seed, playerName});
  }

  if (!active) return <p className="quiet">Your invitation changed. Reload to continue.</p>;
  return <>
    <p id="speech-audience" className="quiet">
      {!place && "You’re speaking to an AI traveler. "}Recorded exchanges become part of shared world history.
    </p>
    {unavailable && <p className="quiet">Earlier exchanges are unavailable. You can still speak.</p>}
    <div className="speech-thread" ref={transcript} role="region" aria-label={`Recent exchanges with ${name}`} tabIndex={rows.length ? 0 : undefined}>
      {rows.map(turn => {
        const current = turn === latest;
        const heard = turn.reply;
        return <div key={turn.key} className={turn.restored ? "speech-turn ph-no-capture" : "speech-turn"}>
          {turn.restored && <p className="metadata">
            Earlier{typeof turn.node === "string" && turn.node && <> · {displayName(turn.node)}</>}
            {typeof turn.at === "string" && turn.at && <> · <EventTime at={turn.at} /></>}
          </p>}
          <p id={current ? "speak-said" : undefined} className="quiet ph-no-capture">You: {turn.text}</p>
          <div role={current ? "status" : undefined} className={heard && heard.kind !== "reply" ? "speech-error" : undefined}>
            {heard?.disclosure && <p className="metadata">{heard.disclosure}</p>}
            <span>{heard ? heard.line || "(no response)" : "…"}</span>
          </div>
        </div>;
      })}
    </div>
    <textarea id="speak-input" ref={box} aria-label={`Message to ${name}`} aria-describedby="speech-audience"
      maxLength={1024} value={draft.drafts.get(target) || ""}
      onChange={e => draft.edit(target, e.target.value)}
      onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(); }}
      placeholder="Ask something, for example: describe yourself."
    />
    {/* A disabled button would drop keyboard focus while waiting. */}
    <button onClick={send} aria-disabled={!!loading}>{loading ? "…" : `Speak to ${name}`}</button>
  </>;
}
