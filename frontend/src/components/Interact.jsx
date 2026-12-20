import { useCallback, useEffect, useRef, useState } from "react";
import "../../../static/intents.js";
import "../../../static/clientlogic.js";
import { betaKey, withKey } from "../auth.js";
import Interventions from "./Interventions.jsx";
import PuzzleBoard from "./PuzzleBoard.jsx";
import { isBoard } from "../board.js";
import { changeLine, conditionRows } from "../panelRows.js";
import { displayName } from "../names.js";
import { speakGroups, speakTargets } from "../speakTargets.js";

// The rule both clients use for what a player reads after speaking: the
// server's reply, or an authored line in place of a raw refusal or error.
const { hearSpeech } = globalThis.EnfoldedClient;

// Node interaction panel: the two core-loop mechanics the /app client was
// missing — talk to a node (/speak) and solve its puzzle
// (/puzzle + /puzzle/attempt). Kept in its own component so TextPanel stays
// small; mirrors the request shapes the D3 explorer already uses.

export default function Interact({ node, seed, depth, playerName, onSolved, onNodeChanged, onJump, onEnsurePosition, sealed = null, answered = 0, speakDraft, speakTo = null, agentsHere = [], met = [] }) {
  const [tab, setTab] = useState("speak");
  // A refused entry is answered where the player is looking: the puzzle that
  // opens the seal comes forward, under a line that says so.
  useEffect(() => { if (sealed && !sealed.opened) setTab("puzzle"); }, [sealed]);
  // Choosing to speak with a traveler opens Speak with them addressed.
  // Focus follows to the panel, also when the place had to be loaded first.
  useEffect(() => {
    if (!speakTo) return;
    setTab("speak");
    requestAnimationFrame(() => document.getElementById("interactions")?.focus());
  }, [speakTo]);

  // Reset the sub-panels whenever the player moves to a different node.
  const nodeKey = node?.name;
  // Whom the player chose to speak to at this place, kept while they look at
  // another tab here (round 5 playtest: it returned to "this place" after a
  // visit to Puzzle). Another place starts from the place itself.
  // A different viewer in the tab starts a new session and inherits nothing.
  // A traveler's Speak shortcut sets the recipient once, for that request; a
  // choice made by hand after it stands until the next shortcut.
  const chosen = useRef({ node: null, session: null, request: null, target: "node" });
  const speakRequest = speakTo?.request ?? null;
  const keepTarget = useCallback(target => { chosen.current = { node: nodeKey, session: speakDraft.session, request: speakRequest, target }; }, [nodeKey, speakDraft.session, speakRequest]);
  const keptTarget = chosen.current.node === nodeKey && chosen.current.session === speakDraft.session ? chosen.current.target : undefined;
  const speakTarget = speakTo && chosen.current.request !== speakTo.request ? speakTo.name : (keptTarget ?? speakTo?.name);
  const verb = node?.verb; // the scale-native act, from /world

  return (
    <section id="interactions" aria-label="Interact here" tabIndex={-1} style={s.wrap}>
      {sealed && <p id="seal-notice" role="status" style={s.seal}>
        {sealed.opened ? "The seal has opened. You are inside." : <>{displayName(sealed.room)} is sealed. {tab === "puzzle" ? "Type its key in the answer box below to enter." : "Choose Puzzle to type its key and enter. Anything typed under Speak is spoken, not tried as the key."} Its key is a code, worked out from the tries its question lists.{sealed.beyond ? ` ${displayName(sealed.beyond)} lies beyond the seal.` : ""}</>}
      </p>}
      <div className="interface-tabs" role="group" aria-label="Interaction mode">
        <button
          aria-pressed={tab === "speak"}
          onClick={() => setTab("speak")}
        >Speak</button>
        <button
          aria-pressed={tab === "puzzle"}
          onClick={() => setTab("puzzle")}
        >Puzzle</button>
        {verb && (
          <button
            aria-pressed={tab === "act"}
            onClick={() => setTab("act")}
          >Act</button>
        )}
      </div>
      {tab === "speak" &&
        <Speak draft={speakDraft} key={`sp-${speakDraft.session}-${seed}-${nodeKey}-${speakTo?.request ?? 0}`} node={node} seed={seed} playerName={playerName} agentsHere={agentsHere} met={met} initialTarget={speakTarget} onTarget={keepTarget} />}
      {tab === "puzzle" &&
        <Puzzle key={`pz-${nodeKey}`} outside={!!sealed && !sealed.opened} node={node} seed={seed} depth={depth} playerName={playerName} onSolved={onSolved} answered={answered} />}
      {tab === "act" && verb &&
        <Interventions key={`act-${nodeKey}`} node={node} seed={seed} onJump={onJump} onNodeChanged={notice => onNodeChanged?.(node.name, notice)} onEnsurePosition={onEnsurePosition} />}
    </section>
  );
}

// The conditions a question was asked about, shown beside it. A question
// keeps the conditions it opened with, so what the place shows now can
// differ; the answer is read from these.
function Evidence({ seed, node, epoch, outside = false }) {
  const [state, setState] = useState(null);   // null | "loading" | "failed" | rows
  const read = useCallback(async (event) => {
    if (!event.currentTarget.open || Array.isArray(state) || state === "loading") return;
    setState("loading");
    try {
      const r = await fetch(withKey(`/puzzle/evidence?format=json&seed=${seed}&epoch=${epoch}&node_name=${encodeURIComponent(node.name)}`));
      if (!r.ok) throw new Error("unread");
      setState((await r.json()).conditions || []);
    } catch { setState("failed"); }
  }, [seed, node.name, epoch, state]);
  const place = row => (
    <div key={row.node}>
      <strong>{displayName(row.node)}</strong>
      {conditionRows(row, { snapshot: true }).map(([label, value]) =>
        <div className="prop" key={label}><span>{label}</span><span>{value}</span></div>)}
    </div>
  );
  // From outside a sealed room, its own readings are part of what the seal
  // withholds; the places that hold it stay shown.
  const rows = Array.isArray(state) ? state.filter(row => !(outside && row.node === node.name)) : null;
  return (
    <details id="question-evidence" onToggle={read} style={{fontSize: ".875rem"}}>
      <summary>Conditions when this question opened</summary>
      <p className="quiet">The world may have changed since. This question still uses these conditions.</p>
      {state === "loading" && <p className="quiet" role="status">Reading…</p>}
      {state === "failed" && <p className="quiet" role="status">These conditions could not be read. Close and open this again to retry.</p>}
      {/* This place and the one that holds it come first; the wider lineage folds away. */}
      {rows && outside && <p id="evidence-sealed" className="quiet">The room's own conditions stay out of reach until the seal opens.</p>}
      {rows && rows.slice(0, 2).map(place)}
      {rows && rows.length > 2 && <details><summary>Farther out ({rows.length - 2} places)</summary>{rows.slice(2).map(place)}</details>}
    </details>
  );
}

// ── Speak to a place or a traveler (POST /speak, /agent/voice) ─────────────────────────────────────────────

function Speak({ draft, node, seed, playerName, agentsHere = [], met = [], initialTarget, onTarget }) {
  const {message, setMessage, exchange} = draft;
  const [response, setResponse] = useState(null);
  const [said, setSaid] = useState("");
  const loading = response?.kind === "loading";
  // Who can be addressed here: the place itself, plus any agents whose
  // traces are in this node's history — the presences you found evidence of.
  const [target, setTarget] = useState(initialTarget || "node");
  // The panel is rebuilt when the player looks at Puzzle or Act and comes
  // back; the addressee they chose is reported so it can be offered again.
  useEffect(() => { onTarget?.(target); }, [target, onTarget]);
  const [traces, setTraces] = useState([]);
  // The list of addressees stays folded until asked for, so the panel keeps
  // one height however many travelers are in reach.
  const [picking, setPicking] = useState(false);
  const [filter, setFilter] = useState("");
  // Once the filter box has shown in an open list it stays until the list
  // folds, so a shrinking roster never removes the box from under the keyboard.
  const [filterShown, setFilterShown] = useState(false);
  const box = useRef(null);
  const change = useRef(null);
  // The traveler being addressed stays offered after they walk on, so the
  // player can see who the line goes to and switch back without losing it.
  const presences = speakTargets(agentsHere, traces, target !== "node" ? target : undefined, met);

  useEffect(() => {
    fetch(withKey(`/history?seed=${seed ?? 0}&node_name=${encodeURIComponent(node.name)}`))
      .then(r => r.json())
      .then(d => {
        const seen = new Map();
        for (const m of d.mutations || []) {
          const a = m.data?.agent;
          if (a && !seen.has(a)) seen.set(a, m.data?.persona || "");
        }
        setTraces([...seen].map(([name, persona]) => ({ name, persona })));
      })
      .catch(() => {});
  }, [node?.name, seed]);

  function chooseTarget(nextTarget) {
    // The choice is made: the list folds away and the keyboard returns to the line.
    setPicking(false); setFilter("");
    box.current?.focus();
    if (nextTarget === target) return;
    setTarget(nextTarget);
    setResponse(null); setSaid(""); exchange.current = null;
  }

  const send = useCallback(async () => {
    const text = message.trim();
    if (!text || loading) return;
    const waiting = { kind: "loading", line: "…" };
    setResponse(waiting); exchange.current = waiting;
    // The line has left the box: what was said stays above the reply, and
    // the box is free for the next line with the keyboard still in it.
    setSaid(text); setMessage("");
    const addressingAgent = target !== "node";
    // Never rejects: a failed request resolves to an authored line.
    const heard = await hearSpeech(url => fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(addressingAgent ? {
        agent_name: target,
        node_name: node.name,
        message: text,
        seed: seed ?? 0,
        player_name: playerName || undefined,
      } : {
        node_name: node.name,
        message: text,
        seed: seed ?? 0,
        player_name: playerName || undefined,
      }),
    }), withKey(addressingAgent ? "/agent/voice" : "/speak"), !!betaKey());
    // A target change ends the exchange, even if the player later switches back.
    setResponse(current => current === waiting ? heard : current);
    // Travel can unmount Speak. Only the latest send may refill the draft,
    // and an explicit recipient change, edit or viewer change cancels it.
    if (exchange.current !== waiting) return;
    exchange.current = null;
    if (heard.kind !== "reply") setMessage(current => current || text);
  }, [message, node, seed, playerName, loading, target, setMessage, exchange]);

  useEffect(() => {
    if (!picking) setFilterShown(false);
    else if (presences.length > 8) setFilterShown(true);
  }, [picking, presences.length]);

  const addressed = presences.find(p => p.name === target);
  const wanted = filter.trim().toLowerCase();
  const groups = speakGroups(wanted ? presences.filter(p => `${p.name} ${p.persona}`.toLowerCase().includes(wanted)) : presences, traces);

  return (
    <div style={s.panel}>
      {presences.length > 0 && (
        <div style={s.addressee}>
          <span style={s.hint}>Speaking to</span>
          <strong id="speak-addressee" style={s.addressed}>{target === "node" ? "this place" : `${target}${addressed?.persona ? ` · ${addressed.persona}` : ""}`}</strong>
          <button ref={change} style={s.target} aria-label="Change who you are speaking to" aria-expanded={picking} aria-controls={picking ? "speak-targets" : undefined}
            onKeyDown={e => { if (e.key === "Escape" && picking) { e.stopPropagation(); setPicking(false); setFilter(""); } }}
            onClick={() => { setPicking(open => !open); setFilter(""); }}>Change</button>
        </div>
      )}
      {presences.length > 0 && picking && (
        <div id="speak-targets" style={s.targets} role="group" aria-label="Speak to"
          onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); setPicking(false); setFilter(""); change.current?.focus(); } }}>
          {filterShown && (
            <input aria-label="Find a traveler" placeholder="Find a traveler" value={filter} onChange={e => setFilter(e.target.value)} />
          )}
          <div style={s.targetList}>
            <button
              style={target === "node" ? s.targetActive : s.targetItem}
              aria-pressed={target === "node"}
              onClick={() => chooseTarget("node")}
            >This place</button>
            {groups.map(group => (
              <div key={group.label} role="group" aria-label={group.label} style={s.targetGroup}>
                <span style={s.hint}>{group.label}</span>
                {group.people.map(p => (
                  <button
                    key={p.name}
                    style={target === p.name ? s.targetActive : s.targetItem}
                    aria-pressed={target === p.name}
                    onClick={() => chooseTarget(p.name)}
                  >{p.name}{p.persona ? <span style={s.persona}> · {p.persona}</span> : null}</button>
                ))}
              </div>
            ))}
            {wanted && !groups.length && <span style={s.hint}>No traveler by that name is in reach.</span>}
          </div>
        </div>
      )}
      <textarea
        ref={box}
        aria-label={target === "node" ? "Message to this place" : `Message to ${target}`}
        style={s.textarea}
        maxLength={1024}
        value={message}
        onChange={e => { exchange.current = null; setMessage(e.target.value); }}
        onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(); }}
        placeholder="Ask something, for example: describe yourself."
      />
      {/* Never disabled while waiting: a disabled button drops keyboard focus to the page. */}
      <button style={s.btn} onClick={send} aria-disabled={loading}>
        {loading ? "…" : (target === "node" ? "Speak to this place" : `Speak to ${target}`)}
      </button>
      {/* What was sent stays readable above its reply, outside the announced reply itself. */}
      {response && said && <p id="speak-said" className="quiet ph-no-capture" style={{margin: 0}}>You: {said}</p>}
      <div role="status" style={response && !loading && response.kind !== "reply" ? s.respError : s.resp}>
        {response?.disclosure && <p className="metadata">{response.disclosure}</p>}
        {response && <span>{response.line || "(no response)"}</span>}
      </div>
    </div>
  );
}

// ── Puzzle (GET /puzzle, POST /puzzle/attempt) ──────────────────────────────

function Puzzle({ node, seed, depth, playerName, onSolved, answered = 0, outside = false }) {
  const nodeName = node?.name;
  const [puzzle, setPuzzle] = useState(null);
  const [status, setStatus] = useState("");
  const [answer, setAnswer] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null); // {correct,result,hint,solver}
  const [busy, setBusy] = useState(false);
  const [retryable, setRetryable] = useState(false);
  // What the Resonant Word answered to each miss, kept while the question is open.
  const [echoes, setEchoes] = useState([]);

  // Only the newest read of the question may write what is shown: an older
  // one answering late, with a result or an error, is ignored.
  const reads = useRef(0);
  const find = useCallback(async () => {
    const read = ++reads.current;
    setStatus("Searching…"); setResult(null); setPuzzle(null); setRetryable(false);
    try {
      const url = `/puzzle?seed=${seed}&depth=${depth}&node_name=${encodeURIComponent(nodeName)}`;
      const r = await fetch(withKey(url));
      const data = await r.json();
      if (read !== reads.current) return;
      if (!r.ok || data.error) { setStatus(data.error || "The question could not be reached. Try again."); setRetryable(true); return; }
      if (!data.found) { setStatus("No puzzle at this place."); return; }
      setPuzzle(data);
      setAnswer(""); setEchoes([]);
      setAttempt(data.attempt ?? 0);
      setResult(data.solved ? {
        correct: true,
        result: "SOLVED",
        solver: data.solver,
        contributors: data.contributors,
        changed: null,
        persisted: true,
      } : null);
      setStatus("");
    } catch (e) { if (read === reads.current) { setStatus("The question could not be reached. Try again."); setRetryable(true); } }
  }, [nodeName, seed, depth]);

  // The Puzzle tab is itself the player's request to see the puzzle. Because
  // this component mounts only while that tab is active, loading on mount
  // removes the redundant "Find puzzle here" gate.
  useEffect(() => { find(); }, [find]);

  // Someone else answered while this question was open: read it again, so it
  // is not left looking answerable. The player's own correct answer already
  // shows its outcome. Whether a seal opened is the gate's to say, not this.
  // A notice that arrives while the player's own attempt is in flight is
  // owed a read when that attempt ends, unless the attempt itself was right.
  const state = useRef({});
  state.current = { busy, solved: !!(result && result.correct) };
  const owed = useRef(false);
  useEffect(() => {
    if (!answered || state.current.solved) return;
    if (state.current.busy) owed.current = true; else find();
  }, [answered, find]);

  const submit = useCallback(async () => {
    const a = answer.trim();
    if (!a || busy || (result && (result.correct || result.result === "FAILED"))) return;
    setBusy(true);
    let right = false;
    try {
      const r = await fetch(withKey("/puzzle/attempt"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          seed, depth, node_name: node.name, answer: a, puzzle_name: puzzle.name,
          player_name: playerName || undefined,
        }),
      });
      const data = await r.json();
      if (!r.ok || data.error) { setStatus(data.error || "The question has changed. Reopen it."); return; }
      setStatus("");
      setResult(data);
      right = !!data.correct;
      if (!right && puzzle.mode === "resonance" && data.hint) setEchoes(heard => [...heard, { guess: a, echo: data.hint }]);
      setAttempt(data.attempt ?? attempt + 1);
      // If this node was sealed, the solve IS the key: tell App to walk
      // through the now-open door off the HTTP response itself — the same
      // trigger the D3 explorer uses — instead of relying only on the WS
      // puzzle_solved broadcast, which an evicted or reconnecting socket
      // can miss. (A harmless re-move anywhere else.)
      if (data.correct) onSolved?.(node.name, data.changed);
    } catch (e) {
      setStatus("The question could not be reached. Try again.");
    } finally {
      setBusy(false);
      // Someone else answered while this attempt was on its way.
      if (owed.current) { owed.current = false; if (!right) find(); }
    }
  }, [answer, busy, result, seed, depth, node, playerName, attempt, onSolved, puzzle, find]);

  if (!puzzle) {
    return (
      <div style={s.panel}>
        <div style={s.hint} role="status">{status || "Searching…"}</div>
        {retryable && <button onClick={find}>Retry question</button>}
      </div>
    );
  }

  const done = result && (result.correct || result.result === "FAILED");
  const solved = !!(result && result.correct);
  const remaining = Math.max(0, puzzle.max_attempts - attempt);
  const difficulty = Math.min(4, Math.max(1, puzzle.difficulty ?? 2));
  const board = isBoard(puzzle);
  const resonant = puzzle.mode === "resonance";
  return (
    <div style={s.panel}>
      <div style={s.pKind}>
        {puzzle.kind.replace(/_/g, " ")}
        {/* The stars are decoration; the words carry the meaning for every reader. */}
        <span style={s.pDiff} aria-hidden="true">
          {" "}{"★".repeat(difficulty)}{"☆".repeat(4 - difficulty)}
        </span>
        <span id="puzzle-difficulty" style={s.pDiffWords}> Difficulty {difficulty} of 4</span>
      </div>
      <div style={s.pName}>{puzzle.name}</div>
      {/* A solved question is shown as what was asked, not as a standing claim. */}
      {solved && <div id="puzzle-solved-line" style={s.correct}>{node.sealed === false ? "This seal is open. " : ""}This question is answered. It asked:</div>}
      <div style={solved ? s.pAsked : s.pPrompt}>{puzzle.prompt}</div>
      {/* Only a forecast reads the world's conditions; the other questions carry all they need. */}
      {puzzle.kind === "PREDICTION" && <Evidence key={`${node.name}-${puzzle.epoch}`} seed={seed} node={node} epoch={puzzle.epoch} outside={outside} />}
      {status && <div role="status">{status} <button onClick={find}>Reopen question</button></div>}
      {/* A board is worked by its cells; the moves made are the answer. */}
      {board && !solved && <PuzzleBoard key={`board-${node.name}-${puzzle.epoch}`} board={puzzle.board} limit={puzzle.max_moves || 400} disabled={!!done || busy} onMoves={setAnswer} />}
      {echoes.length > 0 && !solved && <ol id="puzzle-echoes" aria-label="What the word answered" style={s.echoes}>
        {echoes.map((heard, i) => <li key={i}>{heard.echo}</li>)}
      </ol>}
      {/* An answered question offers no box to type in. */}
      <input
        aria-label="Puzzle answer"
        aria-describedby={done ? undefined : "puzzle-attempts"}
        style={s.input}
        value={answer}
        maxLength={128}
        disabled={done}
        hidden={solved || board}
        placeholder="Your answer…"
        onChange={e => setAnswer(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") submit(); }}
      />
      {!done && <div id="puzzle-attempts" style={s.attempts}>{remaining} of {puzzle.max_attempts} attempt{puzzle.max_attempts !== 1 ? "s" : ""} left.</div>}
      {!done && <button style={s.btn} onClick={submit} disabled={busy || (board && !answer)}>{board ? "Submit these moves" : "Submit"}</button>}
      {result && result.correct && (
        <div style={s.correct}>
          {result.persisted ? "Already resolved" : "Correct"}
          {result.solver ? ` — solved by ${result.solver}` : ""}.
          <div style={s.reward}>
            {result.changed && Object.keys(result.changed).length
              ? changeLine(result.changed)
              : "Its change remains part of this world."}
          </div>
        </div>
      )}
      {result && !result.correct && result.result === "FAILED" && (
        <div style={s.failed}>The question keeps its answer.</div>
      )}
      {result && !result.correct && result.result === "UNSOLVED" && (
        <div style={s.wrong}>
          {board ? "These moves do not reach the goal." : resonant ? "Not the word." : "Wrong."} {remaining} attempt{remaining !== 1 ? "s" : ""} left.
          {result.hint && !resonant ? <div style={s.pHint}>Hint: {result.hint}</div> : null}
        </div>
      )}
    </div>
  );
}

const s = {
  wrap: { display:"flex", flexDirection:"column", gap:16 },
  panel: { display:"flex", flexDirection:"column", gap:12 },
  hint: { fontSize:".875rem", color:"var(--muted)" },
  seal: { margin:0, padding:"8px 12px", borderLeft:"3px solid var(--attention)", color:"var(--text)" },
  addressee: { display:"flex", gap:8, alignItems:"baseline" },
  addressed: { flex:1, minWidth:0, overflowWrap:"anywhere" },
  target: { fontSize:".875rem" },
  targets: { display:"flex", flexDirection:"column", gap:8 },
  targetList: { display:"flex", flexDirection:"column", gap:6, maxHeight:"14rem", overflowY:"auto", padding:2 },
  targetGroup: { display:"flex", flexDirection:"column", gap:6 },
  targetItem: { fontSize:".875rem", textAlign:"left" },
  targetActive: { fontSize:".875rem", textAlign:"left", color:"var(--accent)", borderColor:"var(--accent)", fontWeight:650 },
  persona: { color:"var(--muted)", fontWeight:400 },
  textarea: { width:"100%" },
  btn: { width:"100%" },
  resp: { color:"var(--text)", whiteSpace:"pre-wrap", lineHeight:1.6 },
  respError: { color:"var(--attention)", whiteSpace:"pre-wrap" },
  pKind: { fontSize:".875rem", color:"var(--muted)" },
  pDiff: { marginLeft:8, color:"var(--accent)" },
  pDiffWords: { marginLeft:4 },
  pName: { font:"1.25rem/1.3 Georgia,serif" },
  pPrompt: { lineHeight:1.6 },
  pAsked: { lineHeight:1.6, color:"var(--muted)" },
  attempts: { fontSize:".875rem", color:"var(--muted)" },
  input: { width:"100%" },
  correct: { color:"var(--text)" },
  failed: { color:"var(--attention)" },
  wrong: { color:"var(--attention)" },
  pHint: { color:"var(--muted)", marginTop:8 },
  echoes: { margin:0, paddingLeft:"1.25rem", display:"flex", flexDirection:"column", gap:6, fontSize:".875rem" },
  reward: { color:"var(--muted)", marginTop:8 },
};
