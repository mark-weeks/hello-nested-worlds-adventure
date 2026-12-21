// Place text follows "this place" across travel. A named traveler's draft
// belongs to that traveler alone. The reply always belongs to the original
// thread. A viewer change invalidates even outstanding requests.
import { useCallback, useEffect, useRef, useState } from "react";
import { betaKey, inviteMark, withKey } from "./auth.js";
import { keepSpeechDrafts, savedSpeechDrafts } from "./drafts.js";

export function useSpeech() {
  const [invite] = useState(inviteMark);
  const [session, setSession] = useState(0);
  const [drafts, setDrafts] = useState(() => savedSpeechDrafts(sessionStorage, invite));
  const [turns, setTurns] = useState([]);
  const serial = useRef(0);
  const restore = useRef(new Map());

  useEffect(() => {
    keepSpeechDrafts(sessionStorage, drafts, invite, inviteMark());
  }, [drafts, invite]);

  const clear = useCallback(() => {
    restore.current.clear();
    setDrafts(new Map());
    setTurns([]);
    setSession(n => n + 1);
  }, []);

  // A different invite can be opened in another tab while this one
  // still shows a conversation. Clear the visible thread immediately.
  useEffect(() => {
    function check() { if (inviteMark() !== invite) clear(); }
    window.addEventListener("storage", check);
    return () => window.removeEventListener("storage", check);
  }, [invite, clear]);

  function edit(target, text) {
    restore.current.delete(target);
    setDrafts(lines => {
      const next = new Map(lines);
      if (text) next.set(target, text);
      else next.delete(target);
      return next;
    });
  }

  async function send({target, thread, node, seed, playerName}) {
    const text = drafts.get(target)?.trim();
    if (!text || inviteMark() !== invite) return;
    const key = ++serial.current;
    edit(target, "");
    restore.current.set(target, key);
    const sent = {key, thread, text, reply: null};
    // A busy recipient stays busy even if other conversations fill the log.
    setTurns(lines => [...lines, sent].filter((line, i, all) => !line.reply || i >= all.length - 20));
    const agent = target !== "node";
    const heard = await globalThis.EnfoldedClient.hearSpeech(url => fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(agent && { agent_name: target }),
        node_name: node, message: text, seed: seed ?? 0,
        player_name: playerName || undefined, include_turn_id: true,
      }),
    }), withKey(agent ? "/agent/voice" : "/speak"), !!betaKey());
    if (inviteMark() !== invite) return;
    // Never append here. The matching send may have been cleared by a
    // change of viewer, or overtaken by another question.
    setTurns(lines => lines.map(line => line.key === key ? {...line, reply: heard} : line));
    if (restore.current.get(target) !== key) return;
    restore.current.delete(target);
    if (heard.kind !== "reply") edit(target, text);
  }

  return {invite, session, drafts, turns, clear, edit, send};
}

// Only a fresh authenticated read restores recorded text. Pending sends
// can overlap that read, so one recorded turn must get just one row.
export function joinedTurns(history, sent, answered) {
  const live = sent.filter(turn => !answered.has(turn.key));
  if (!history) return live.slice(-20);
  const posted = new Set(live.map(turn => turn.reply?.turnId).filter(id => id != null));
  const restored = history.filter(row => !posted.has(row.id)).map(row => ({
    key: "event-" + row.id, text: row.message, restored: true, node: row.node, at: row.at,
    reply: {kind: "reply", line: row.response, disclosure: row.ai === true ? "AI-generated reply" : null},
  }));
  // Insert temporary answers before the next confirmed turn in this
  // thread. A missing receipt row (e.g. redaction) stays missing.
  let before = restored.length;
  for (let i = sent.length - 1; i >= 0; i--) {
    const turn = sent[i];
    if (!answered.has(turn.key)) continue;
    if (turn.reply.temporary) {
      restored.splice(before, 0, turn);
    } else if (turn.reply.turnId != null) {
      const index = restored.findIndex(row => row.key === "event-" + turn.reply.turnId);
      if (index >= 0) before = index;
    }
  }
  return [...restored, ...live].slice(-20);
}
