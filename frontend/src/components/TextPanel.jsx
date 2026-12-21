import { useCallback, useEffect, useId, useRef, useState } from "react";
import Chronicle from "./Chronicle.jsx";
import EventLine from "./EventLine.jsx";
import Interact from "./Interact.jsx";
import Wayback from "./Wayback.jsx";
import { causalFeedLine, displayName, nodeAddress } from "../names.js";
import { restoreChatInput } from "../chatDraft.js";
import { inviteMark } from "../auth.js";
import { keepDraft, savedDraft } from "../drafts.js";
import { foldRipples } from "../feed.js";
import { conditionRows, TERMS, uniqueTravelers } from "../panelRows.js";

// A chat message can still be reported by its evidence reference when
// there is no live traveler to block. Keep the reference out of the DOM.
function TravelerMore({ viewer, name, participant, message = false, evidenceRef, onBlock, blockBusy, onReport }) {
  const id = useId();
  if (!viewer || participant === viewer || (!participant && !evidenceRef)) return null;
  const target = name || "this message";
  return <details className="traveler-more">
    <summary aria-label={message && name ? `More for message from ${name}` : `More for ${target}`}>More</summary>
    <p className="quiet traveler-help">
      {participant && <span id={`${id}-block`}>Block hides this traveler’s live chat and presence for you. </span>}
      <span id={`${id}-report`}>Report opens a private form for the operator.</span>
    </p>
    {participant && <button className="block-control" disabled={blockBusy} aria-label={`Block ${target}`}
      aria-describedby={`${id}-block`} onClick={() => onBlock(participant, true)}>Block</button>}
    <button className="report-control" aria-label={`Report ${target}`} aria-describedby={`${id}-report`}
      onClick={() => onReport({participant: participant || null, evidence_ref: evidenceRef || null, name})}>Report</button>
  </details>;
}

export default function TextPanel({ node, players, blocks = [], participantId, onBlock, blockBusy, blockStatus, onReport, community, agents = {}, connected, events, seed, depth, playerName, onChat, chatRestore, onJump, onSolved, onNodeChanged, onEnsurePosition, onWaybackListen, sealed = null, answered = 0, speakDraft, speakTo = null, onSpeakWith, met = [], chatLines: recentChat = [] }) {
  // Unsent chat text returns after a reload of this tab (drafts.js).
  const invite = useRef(null);
  if (invite.current === null) invite.current = inviteMark();
  const [chatInput, setChatInput] = useState(() => savedDraft(sessionStorage, "chat", invite.current));
  useEffect(() => { keepDraft(sessionStorage, "chat", chatInput, invite.current, inviteMark()); }, [chatInput]);
  const [chronicleOpen, setChronicleOpen] = useState(false);
  const [firstStepHidden, setFirstStepHidden] = useState(() => { try { return !!localStorage.getItem("nw_first_step_hidden"); } catch { return false; } });
  const [waybackOpen, setWaybackOpen] = useState(false);
  const agentsHere = Object.entries(agents).filter(([, a]) => a.node === node.name).map(([name, a]) => ({ name, persona: a.persona }));
  const chatLines = [...recentChat].reverse();
  // Follow new lines or opening the conversation, without moving the page
  // or interrupting someone reading earlier chat while they type.
  const followChat = useCallback(log => {
    if (log) log.scrollTop = log.scrollHeight;
  }, [recentChat[0]?.id]);
  // One row per traveler: a second tab or a reconnect is the same person.
  // The viewer is not listed among the travelers. A row under their own name
  // was an earlier connection of theirs (a reconnect, another tab) still held
  // at the place it last reported, which read as the wrong place for them
  // (round 5 playtest).
  const travelers = uniqueTravelers(players).filter(p => !participantId || p.participant_id !== participantId);
  const travelerActions = { viewer: participantId, onBlock, blockBusy, onReport };
  // Refused at a seal, the player is looking at the room from outside it.
  const outside = !!sealed && !sealed.opened;
  const chatAccessibility = globalThis.EnfoldedReporting.chatAccessibility(community);
  // A held or declined line comes back only into an empty input.
  useEffect(() => chatRestore?.attach(
    (line) => setChatInput(current => line === null ? "" : restoreChatInput(current, line))), [chatRestore]);
  const handleChat = () => {
    const text = chatInput.trim();
    if (!text || !connected || !community?.chat.enabled) return;
    if (onChat(text)) setChatInput("");
  };
  // A roster jump keeps the group audience. Only the separate Speak
  // shortcut asks to address an individual AI traveler.
  const follow = traveler => {
    if (traveler.node !== node.name) onSpeakWith?.(null, traveler);
  };
  const groupChat = (
    <section className="group-chat" aria-label="Group chat">
      <strong>Everyone online</strong>
      <p id="chat-availability" className="community-notice" role="status" hidden={!chatAccessibility.showUnavailable}>Traveler chat is currently unavailable.</p>
      <p className="quiet">
        <span id="chat-recording-notice" role="status">{community ? globalThis.EnfoldedReporting.chatNoticeLine(community) : 'Loading chat recording information…'}</span>{" "}
        {community && globalThis.EnfoldedReporting.chatTerms(community) &&
          <a href="/privacy#chat" target="_blank" rel="noreferrer">Recording terms</a>}
      </p>
      {/* The last few lines beside the box they were typed in, so a sent line is seen to arrive. History keeps the full feed and its controls. */}
      <div ref={followChat} id="chat-log" className="chat-log ph-no-capture" role="log" aria-label="Recent chat">
        {chatLines.length ? chatLines.map(ev=><p className="quiet" key={ev.id}>{ev.type==='chat' ? `${ev.name}: ${ev.text}` : ev.text}</p>) : <p className="quiet">No lines in this tab yet. Lines you send appear here.</p>}
      </div>
      <div className="chat-row">
        <input aria-label="Message to travelers" aria-describedby={chatAccessibility.describedBy} maxLength={256} placeholder={!community ? "Loading chat…" : !community.chat.enabled ? "Chat unavailable" : connected ? "Say something…" : "Not connected"} value={chatInput} onChange={e=>setChatInput(e.target.value)} onKeyDown={e=>e.key==='Enter' && handleChat()} disabled={!connected || !community?.chat.enabled} />
        <button onClick={handleChat} disabled={!connected || !community?.chat.enabled || !chatInput.trim()}>Send</button>
      </div>
      <div className="roster" role="group" aria-label="Travelers">
        {travelers.map(p => <div className="traveler-controls" key={p.session_id}>
          <button className="traveler" disabled={!p.node} onClick={() => follow(p)}>
            <span>◈ {p.name}</span><span>{p.node === node.name ? "Here" : p.node ? displayName(p.node) : "Arriving"}</span>
          </button>
          <TravelerMore {...travelerActions} name={p.name} participant={p.participant_id} />
        </div>)}
        {Object.entries(agents).map(([name, a]) => <div className="traveler-controls" key={name}>
          <button className="traveler" disabled={!a.node} onClick={() => follow(a)}>
            <span>✦ {name}{a.persona ? ` · ${a.persona}` : ""}</span><span>{a.node === node.name ? "Here" : a.node ? displayName(a.node) : "Arriving"}</span>
          </button>
          <button disabled={!a.node} onClick={() => onSpeakWith?.(name, a)} aria-label={`Speak to ${name}`}>Speak</button>
          <TravelerMore {...travelerActions} name={name} participant={a.participant_id} />
        </div>)}
        {met.map(m=><div className="traveler-controls" key={`met-${m.name}`}><span className="traveler"><span>✦ {m.name}{m.persona ? ` · ${m.persona}` : ""}</span><span>Met earlier</span></span><button onClick={()=>onSpeakWith?.(m.name, m)} aria-label={`Speak to ${m.name}`}>Speak</button></div>)}
        {!travelers.length && !Object.keys(agents).length && !met.length && <p className="quiet">No one is walking right now. Travelers pass through every few minutes. Where one has left a trace, you can address them from Speak.</p>}
        {participantId && <>
          {!!blocks.length && <details className="blocked-travelers"><summary>Blocked travelers ({blocks.length})</summary>{blocks.map(b=><div className="traveler-controls" key={b.id}><span>{b.name}</span><button disabled={blockBusy} onClick={()=>onBlock(b.id,false)} aria-label={`Unblock ${b.name}`}>Unblock</button></div>)}</details>}
          <p className="quiet" role="status">{blockStatus}</p>
        </>}
      </div>
    </section>
  );
  return <div className="world-panel">
    <section className="node-identity" aria-labelledby="node-name">
      <div id="node-level">{node.level}{outside ? " · sealed · you are outside" : ""}</div>
      <h1 id="node-name" tabIndex={-1} title={node.name}>{displayName(node.name)}</h1>
      <div id="node-address" title="Position: path from the root of the multiverse">{nodeAddress(node) ? `⌖ ${nodeAddress(node)}` : ""}</div>
      <p id="node-description">{outside ? "You stand at its threshold. What is inside stays out of reach until the seal opens." : node.senses?.description || node.properties?.aspect}</p>
    </section>
    {/* The introduction gives a first step once. A returning player lands here without it (round 5 playtest), so it stays offered until dismissed. */}
    {!firstStepHidden && !outside && <p id="first-step" className="quiet">
      A first step, if you want one: open <b>Puzzle</b> below and answer this place's question, or follow a passage to another place. Nothing has to be done in order.{" "}
      <button onClick={() => { try { localStorage.setItem("nw_first_step_hidden", "1"); } catch { /* this visit only */ } setFirstStepHidden(true); }}>Hide this</button>
    </p>}
    <Interact participantId={participantId} groupChat={groupChat} speakDraft={speakDraft} met={met} node={node} seed={seed} depth={depth} playerName={playerName} onSolved={onSolved} onNodeChanged={onNodeChanged} onJump={onJump} onEnsurePosition={onEnsurePosition} sealed={sealed} answered={answered} speakTo={speakTo} agentsHere={agentsHere} />
    <details className="secondary">
      <summary>Conditions here</summary>
      {/* From outside a sealed room its readings are part of what the seal withholds. */}
      {outside ? <>
        <div className="prop"><span>seal</span><span>sealed</span></div>
        <p id="sealed-conditions" className="quiet">Its other readings can be taken from inside, once the seal opens.</p>
      </> : <>
        {globalThis.EnfoldedInterface.cue(node) && <p className="quiet">{globalThis.EnfoldedInterface.cue(node)}</p>}
        {conditionRows(node).map(([label,value])=><div className="prop" key={label}><span>{label}</span><span>{value}</span></div>)}
        {node.ripple_score>0 && <div className="prop"><span>Causal pressure</span><span>{node.ripple_score.toFixed(2)} / 1</span></div>}
      </>}
      {/* Folded inside a folded panel: there for the player who asks, out of the way otherwise. */}
      <details id="terms" className="terms"><summary>What these words mean</summary>
        <dl>{TERMS.map(([term, meaning]) => <div key={term}><dt>{term}</dt><dd>{meaning}</dd></div>)}</dl>
      </details>
    </details>
    <details className="secondary">
      <summary>History</summary>
      <div className="control-row">
        {/* Replay draws the place and its readings, which a seal withholds from outside. */}
        {!outside && <button onClick={()=>setWaybackOpen(true)}>Replay History</button>}
        <button onClick={()=>setChronicleOpen(true)}>View full chronicle</button>
      </div>
      <div className="feed" aria-label="Recent events">
        {events.length ? foldRipples(events, node?.name).map(ev => ev.type === "chat" ? (
          <div className="traveler-controls quiet" key={ev.id}>
            <span className="ph-no-capture">{ev.name}: {ev.text}</span>
            <TravelerMore {...travelerActions} message name={ev.name} participant={ev.liveParticipant} evidenceRef={ev.evidenceRef} />
          </div>
        ) : ev.records ? (
          <div className="quiet" key={ev.ripple?.key ?? ev.id}>
            <EventLine event={ev}>{ev.text}</EventLine>
          </div>
        ) : (
          <p className="quiet" key={ev.id}>{ev.text || causalFeedLine(ev.kind, ev.node, ev.strength)}</p>
        )) : <p className="quiet">No events yet.</p>}
      </div>
    </details>
    <p className="quiet" role="status">{connected ? "● Connected to the shared world" : "○ Reconnecting to the shared world"}</p>
    {chronicleOpen && <Chronicle seed={seed} onClose={()=>setChronicleOpen(false)} />}
    {waybackOpen && !outside && <Wayback seed={seed} node={node} onListen={onWaybackListen} onClose={()=>setWaybackOpen(false)} />}
  </div>;
}
