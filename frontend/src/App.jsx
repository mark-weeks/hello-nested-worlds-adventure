import { useState, useEffect, useCallback, useRef } from "react";
import "../../static/interface.js";
import "../../static/interface.css";
import SceneView from "./components/SceneView.jsx";
import TextPanel from "./components/TextPanel.jsx";
import { forgetEchoes } from "./puzzleEchoes.js";
import AccountBar from "./components/AccountBar.jsx";
import { rememberSound, soundWanted } from "./account.js";
import useWorldSocket from "./ws.js";
import { withKey, urlName, betaKey, inviteMark } from "./auth.js";
import { addressDepth, addressPath, entryPath, findNodeByName, findPath, findNodeAddress, destinationAddress, placeUnreachedLine, rememberAddress, resumeDepth, savedAddress } from "./entry.js";
import { describeMutation, scaleActLine, causalNoticeLine } from "./mutations.js";
import { firstWrapCrossing, wrapAffordance } from "./wrap.js";
import { displayName, nodeAddress } from "./names.js";
import { createNodeRefresher } from "./nodeRefresh.js";
import { createChatDraft, createChatRestore } from "./chatDraft.js";
import { useSpeech } from "./speech.js";
import { eventLine, foldRipples } from "./feed.js";
import { rememberTravelers } from "./speakTargets.js";
import { arrivalScreen, openWorld, WORLD_UNREACHED_LINE } from "./arrival.js";
import { readChatLog, restoredFor, writeChatLog } from "./chatLog.js";
import { heldAfterReload, rememberThreshold, savedThreshold, thresholdOn } from "./seal.js";
import { NodeAmbience } from "../../static/score.js";

// Honor the OS-level motion preference: transient overlays (ripples,
// sparkles, encounter glyphs) become no-ops instead of movement.
const REDUCED_MOTION = typeof window !== "undefined" && window.matchMedia
  && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const INITIAL_WORLD_DEPTH = 6;
const MAX_WORLD_DEPTH = 11;
const MAX_EVENTS    = 40;
const MAX_TRANSIENTS = 12;
const MAX_HISTORY   = 12;  // how much of the world's past backfills the feed
// Only these causal events can alter a place's properties at the material
// threshold (multiverse/effects.py). Other ripples are still seen and heard.
const MATERIAL_EVENTS = new Set(["PUZZLE_SOLVED", "DANGER_ALERT", "STRUCTURAL_CHANGE"]);
const EFFECT_THRESHOLD = 0.3;
const PAGE_KEY = betaKey();
const NAME_KEY      = "nw_player_name";
const LAST_NODE_KEY = "nw_last_node";   // resume: the node the player last stood on
const LAST_DEPTH_KEY = "nw_view_depth"; // resume: enough of the prefix to contain it
const INTRO_SEEN    = "nw_seen_intro";  // also read by the no-build pages

// Another tab can open a different invitation while this socket is alive.
function rememberName(name) {
  try {
    if ((localStorage.getItem("nw_beta_key") || "") === PAGE_KEY) localStorage.setItem(NAME_KEY, name);
  } catch { /* the name still changes on screen */ }
}

// The world's recent past is rendered into the event feed on load (via the
// shared mutations.js) so a new arrival sees a world already in motion —
// who solved what, which agents passed through, where danger stirred —
// instead of "No events yet."

// ── Cross-device resume ─────────────────────────────────────────────────────
// localStorage remembers the last node per browser; the server remembers it per
// invite key, so the position follows the player across devices. On mount we
// pull the server copy (if this browser carries a per-user key) into
// localStorage before the first load; on every move we mirror it back. No key /
// no server row → the local cache stands.
async function hydratePositionFromServer() {
  if (!betaKey()) return null;
  try {
    const res = await fetch(withKey("/position"));
    if (!res.ok) return null;
    const { position } = await res.json();
    if (!position || !position.node) return null;
    const depth = resumeDepth(
      position.depth, position.address, INITIAL_WORLD_DEPTH, MAX_WORLD_DEPTH,
    );
    localStorage.setItem(LAST_NODE_KEY, position.node);
    rememberAddress(localStorage, position.node, position.address);
    localStorage.setItem(LAST_DEPTH_KEY, String(depth));
    return { ...position, depth };
  } catch (_) {
    return null;                    // offline / gate off — keep the local cache
  }
}

// A place known only by its name (`?node=` alone, or a position this
// browser saved before it kept addresses): ask the server where it stands,
// so the view opens deep enough to show it. A name says nothing about depth.
// The answer says whether the place was found, is not in this world, or
// could not be asked about; a read the participation notice held is asked
// again once the notice is acknowledged.
function readAddress(name) {
  return findNodeAddress(async url => {
    let response = await fetch(url);
    if (await globalThis.EnfoldedParticipation.recover(response)) response = await fetch(url);
    return response;
  }, withKey(`/node?node_name=${encodeURIComponent(name)}`));
}

async function savePositionToServer(node, seed, depth) {
  if (!betaKey() || !node || !Number.isFinite(seed)) return;
  try {
    const response = await fetch(withKey("/position"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ node, seed, depth }),
    });
    const data = await response.json();
    if (response.ok && data.saved) return;
  } catch (_) { /* Keep a failed arrival retryable from the action surface. */ }
  throw new Error("Your arrival has not settled here. Try your action again.");
}

export default function App() {
  // The server owns world selection. The seed arrives with /world and is then
  // carried as canonical identity for WebSocket, persistence, art, and sound.
  const [seed, setSeed]           = useState(null);
  const [worldDepth, setWorldDepth] = useState(INITIAL_WORLD_DEPTH);
  const [wholeStatus, setWholeStatus] = useState("idle"); // idle | loading | error
  // The wrap passage's landings and authored lines (server-owned, /world).
  const [wrapInfo, setWrapInfo]   = useState(null);
  const [nodeStack, setNodeStack] = useState([]);
  const [players, setPlayers]     = useState([]);
  const [blocks, setBlocks] = useState([]);
  const [participantId, setParticipantId] = useState(null);
  const [blockBusy, setBlockBusy] = useState(false);
  const [blockStatus, setBlockStatus] = useState('');
  const [community, setCommunity] = useState(null);
  const [reporting] = useState(() => globalThis.EnfoldedReporting.createController({withKey, onPolicy: setCommunity}));
  useEffect(() => { reporting.load(); }, [reporting]);
  const blockIds = useRef(new Set());
  const blockRevision = useRef(0);
  const mySessionId = useRef(null);
  const liveViewerId = useRef(null);
  const [agents, setAgents]       = useState({});  // name → { node, persona }
  const [events, setEvents]       = useState([]);
  // The fetched world tree, shared by the map, passages and traveler jumps:
  // a real ancestry stack is rebuilt from a place's name or, outside the
  // tree, the address the server sent beside it.
  const worldRootRef = useRef(null);
  // A node whose seal we just opened: walk through once the solve lands.
  const [walkThrough, setWalkThrough] = useState(null);
  // The traveler the player chose to speak with, and the place they stand.
  // Held here because reaching a deeper place reloads the world, which
  // unmounts the panel. Each choice is a new request, so choosing the same
  // traveler twice opens Speak again.
  const [speakTo, setSpeakTo] = useState(null);
  // Loading a deeper place can unmount the interaction panel mid-send.
  const speech = useSpeech();
  // Travelers seen walking stay addressable after their walk ends.
  const [met, setMet] = useState(() => {
    try { const saved = JSON.parse(localStorage.getItem("nw_met_travelers")); return Array.isArray(saved) ? saved.filter(m => typeof m?.name === "string").slice(0, 8) : []; }
    catch { return []; }
  });
  // Hidden until the viewer's blocks are known, so a blocked traveler never shows.
  const [blocksKnown, setBlocksKnown] = useState(false);
  useEffect(() => {
    setMet(prior => {
      const next = rememberTravelers(prior, agents);
      if (next !== prior) { try { localStorage.setItem("nw_met_travelers", JSON.stringify(next)); } catch { /* memory only */ } }
      return next;
    });
  }, [agents]);
  // The sealed room the server last refused us at.
  const [sealNotice, setSealNotice] = useState(null);
  // The last place whose question was announced as answered, so an open
  // Puzzle panel there reads its question again.
  const [answered, setAnswered] = useState({ node: null, count: 0 });
  const [transients, setTransients] = useState([]);
  const [loading, setLoading]     = useState(true);
  // Why the world did not open, while it has not: { kind, line } from the
  // shared rule (an invite to open, a refused invitation, or a retry).
  const [unopened, setUnopened]   = useState(null);
  // Changing a display name must not reconnect the socket or repeat a join.
  // For invited players the server resolves the current name on every join.
  const [joinName, setJoinName] = useState(() => localStorage.getItem(NAME_KEY) || urlName() || "");
  const [registeredName, setRegisteredName] = useState("");
  const playerName = registeredName || joinName;
  function showRegisteredName(name) {
    if (!PAGE_KEY || !name) return;
    setRegisteredName(name);
    rememberName(name);
  }
  const [introSeen, setIntroSeen] = useState(() => !!localStorage.getItem(INTRO_SEEN));
  const [soundOn, setSoundOn] = useState(false);
  // The chosen volume is kept with the browser, like the pause choice.
  const [scoreVolume, setScoreVolume] = useState(() => {
    try { const saved = localStorage.getItem("nw_score_volume"); const v = saved === null ? NaN : Number(saved); return v >= 0 && v <= 1 ? v : .55; } catch { return .55; }
  });
  useEffect(() => { try { localStorage.setItem("nw_score_volume", String(scoreVolume)); } catch { /* memory only */ } }, [scoreVolume]);
  // Sound is the intended default. Browsers still require a user gesture
  // before WebAudio can start; the first gesture activates this preference.
  // Only a mute made with the corner button opts out, and that choice
  // survives reloads.
  const [soundPreferred, setSoundPreferred] = useState(() => soundWanted(localStorage));
  const [waybackSoundPreview, setWaybackSoundPreview] = useState(false);
  const [passageLoadStatus, setPassageLoadStatus] = useState("idle");
  const [passageRetry, setPassageRetry] = useState(0);
  const ambienceRef = useRef(null);

  // A feed row keeps one identity for its lifetime: its controls must not
  // become another traveler's when a newer event arrives above it.
  const eventIds = useRef(0);
  // The last chat lines and replies, kept apart from the capped feed so
  // unrelated events cannot push them out from beside the chat box.
  // They survive a reload of this tab (chatLog.js).
  // Lines saved before a reload wait here, unseen, until the welcome names
  // the same viewer and that viewer's blocks are known (chatLog.js).
  const savedChat = useRef(null);
  if (!savedChat.current) savedChat.current = { ...readChatLog(sessionStorage), confirmed: null };
  const [chatLines, setChatLines] = useState([]);
  const [chatReady, setChatReady] = useState(false);
  const pushEvent = useCallback((evt) => {
    const row = { ...evt, id: ++eventIds.current };
    setEvents(ev => [row, ...ev].slice(0, MAX_EVENTS));
    if (evt.type === "chat" || evt.chatReply) setChatLines(lines => [row, ...lines].slice(0, 5));
  }, []);

  function applyBlocks(list) {
    blockRevision.current += 1;
    blockIds.current = new Set(list.map(b => b.id));
    setBlocks(list);
    setPlayers(roster => roster.filter(p => !blockIds.current.has(p.participant_id)));
    setAgents(roster => Object.fromEntries(Object.entries(roster).filter(([, a]) => !blockIds.current.has(a.participant_id))));
    setEvents(feed => globalThis.EnfoldedClient.withoutBlockedLiveEvents(feed, list));
    setChatLines(lines => globalThis.EnfoldedClient.withoutBlockedLiveEvents(lines, list));
    // Handles are minted per server process, so a remembered traveler is
    // matched to a block by name; a blocked one is forgotten.
    setBlocksKnown(true);
    setMet(prior => {
      const next = prior.filter(m => !list.some(b => b.name === m.name));
      if (next.length === prior.length) return prior;
      try { localStorage.setItem("nw_met_travelers", JSON.stringify(next)); } catch { /* memory only */ }
      return next;
    });
    setTransients(effects => globalThis.EnfoldedClient.withoutBlockedLiveEvents(effects, list));
  }

  async function changeBlock(participant, blocked) {
    if (blockBusy) return;
    setBlockBusy(true);
    setBlockStatus('Saving your choice…');
    const revision = blockRevision.current;
    try {
      const list = await globalThis.EnfoldedClient.savePersonalBlock(withKey('/blocks'), participant, blocked);
      // A newer private socket update (possibly from another tab) wins.
      if (revision === blockRevision.current) applyBlocks(list);
      setBlockStatus(blockIds.current.has(participant) ? 'Blocked. Their live chat and presence are hidden.' : 'Unblocked.');
    } catch (error) {
      setBlockStatus(error.message || 'Your block could not be saved. Try again.');
    } finally {
      setBlockBusy(false);
    }
  }

  // Transients are short-lived visual overlays in SceneView (ripples,
  // encounter glyphs, solve sparkles). Only the ones whose node matches
  // the currently-rendered scene are pushed; when the player navigates,
  // a separate effect drops them all so a stray ripple from the previous
  // node never bleeds into the new one.
  const pushTransient = useCallback((t) => {
    if (REDUCED_MOTION) return;
    const id = (typeof crypto !== "undefined" && crypto.randomUUID)
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random()}`;
    const entry = { ...t, id, startedAt: performance.now() };
    setTransients(prev => [...prev, entry].slice(-MAX_TRANSIENTS));
    setTimeout(() => {
      setTransients(prev => prev.filter(x => x.id !== id));
    }, t.duration ?? 1500);
  }, []);

  // What a journey starts from: the places already entered, and the seal the
  // player is standing outside of.
  const stackRef = useRef(nodeStack);
  stackRef.current = nodeStack;
  const sealRef = useRef(sealNotice);
  sealRef.current = sealNotice;
  // The place before the current one: the position the server keeps while
  // the player stands at a threshold.
  const places = useRef({ here: "", before: "" });
  // The invitation this page started under. Another tab can change the
  // stored one while this page is open (seal.js).
  const startedUnder = useRef(null);
  if (startedUnder.current === null) startedUnder.current = inviteMark();

  const loadWorld = useCallback(async ({
    depth = INITIAL_WORLD_DEPTH,
    targetNode = null,
    targetAddress = null,
    preserveSession = false,
    background = false,
    journey = false,
    standing = null,
    signal,
  } = {}) => {
    // The address comes from the same source as the node it describes.
    const link = new URLSearchParams(location.search);
    const savedNode = targetNode || link.get("node") || localStorage.getItem(LAST_NODE_KEY);
    const resumeAddress = targetNode ? targetAddress
      : link.get("node") ? link.get("at") : savedAddress(localStorage);
    const requestedDepth = resumeDepth(
      depth, resumeAddress, INITIAL_WORLD_DEPTH, MAX_WORLD_DEPTH,
    );
    if (!background) {
      setLoading(true);
      setUnopened(null);
    }
    if (!preserveSession) {
      setPlayers([]);
      setEvents([]);
    }
    const startedAt = refreshSerial.current;
    // Whether this read put a place in hand before anything after it failed.
    let placed = false;
    try {
      const opened = await openWorld(
        async url => {
          let response = await fetch(url, { signal });
          if (await globalThis.EnfoldedParticipation.recover(response)) response = await fetch(url, { signal });
          return response;
        }, withKey(`/world?depth=${requestedDepth}`), !!betaKey(),
      );
      // A player can leave a horizon while its wider tree is being read.
      if (signal?.aborted) return false;
      if (opened.unopened) {
        // The arrival screens show this only while no place is in hand; a
        // horizon read keeps its own retry beside the scene.
        if (!background) setUnopened(opened.unopened);
        return false;
      }
      const data = opened.data;
      setSeed(data.seed);
      setWorldDepth(requestedDepth);
      setWrapInfo(data.wrap || null);
      // Non-linear entry: resume the last node if it's in this world, else
      // drop a first-time player in at a mid-world node. The returned path is
      // the nav stack, so "back" walks the real ancestry.
      const name = localStorage.getItem(NAME_KEY) || urlName() || "";
      worldRootRef.current = data.world;
      // Any node refreshed while this tree was in flight is newer than the tree.
      const path = entryPath(data.world, savedNode || data.entry_node, name).map(node => {
        const fresh = refreshed.current.get(node.name);
        if (!fresh || fresh.order <= startedAt) return node;
        Object.assign(node, fresh.node);
        return node;
      });
      // A jump that had to read a deeper tree stops at a seal on its way
      // like any other journey (travel, below).
      const outside = sealRef.current && !sealRef.current.opened ? sealRef.current.room : null;
      // An arrival by link starts from the saved position (`standing`): a
      // player already inside a sealed room is not stopped at its door.
      const from = stackRef.current.length ? stackRef.current
        : standing ? findPath(data.world, standing) || [] : [];
      const stop = journey ? thresholdOn(path, from, outside) : null;
      if (stop) {
        setSealNotice(stop.notice);
        setNodeStack(stop.stack);
        nodeRefresher.current(data.seed, stop.notice.room).catch(() => {});
      } else {
        setNodeStack(path);
        // A threshold remembered from before a reload holds only while the
        // room just served is still sealed.
        setSealNotice(notice => heldAfterReload(notice, path.at(-1)));
      }
      placed = true;
      // A deep link selects this arrival once; later reloads resume actual travel.
      if (new URLSearchParams(location.search).has("node")) {
        const url = new URL(location.href);
        url.searchParams.delete("node");
        url.searchParams.delete("at");
        history.replaceState(null, "", url);
      }

      // Backfill the canonical world's recent past into the feed.
      if (!preserveSession) {
        const historyResponse = await fetch(withKey(`/history?seed=${data.seed}`));
        if (historyResponse.ok) {
          const history = await historyResponse.json();
          // Folded before the cut, so one action's ripple does not use up
          // the whole backfill.
          const past = foldRipples((history.mutations || [])
            .map(m => ({ type: "history", ...eventLine(m, describeMutation(m)) })))
            .slice(0, MAX_HISTORY).map(row => ({ ...row, id: ++eventIds.current }));
          if (past.length) setEvents(ev => [...ev, ...past].slice(0, MAX_EVENTS));
        }
      }
    } catch (_) {
      // A failure after the world opened. A world that answered but could not
      // be drawn (no tree, no entry path) leaves no place in hand, so it gets
      // the retry line instead of the loading shell with nothing in flight.
      // After a place is in hand (the history backfill), the scene stays.
      if (!background && !placed) {
        setUnopened({ kind: "retry", line: WORLD_UNREACHED_LINE });
      }
      return false;
    } finally {
      if (!background) setLoading(false);
    }
    return true;
  }, []);

  const currentNodeName = nodeStack[nodeStack.length - 1]?.name;
  // Where the player stands now, for work that finishes after a wait.
  const currentNodeNameRef = useRef(currentNodeName);
  // Counts every change of place, so a wait can tell "still here" from
  // "left and came back".
  const movesRef = useRef(0);
  if (currentNodeNameRef.current !== currentNodeName) movesRef.current += 1;
  currentNodeNameRef.current = currentNodeName;
  const jumpSerial = useRef(0);
  const currentAddress = nodeAddress(nodeStack[nodeStack.length - 1]);
  const redirectedThreshold = useRef(null);
  const positionQueue = useRef(Promise.resolve());
  const latestPosition = useRef(null);
  const queuePosition = useCallback((node, world, depth) => {
    // Preserve navigation order even when an earlier request is slow or fails.
    const promise = positionQueue.current.catch(() => {}).then(() => savePositionToServer(node, world, depth));
    positionQueue.current = promise;
    const arrival = {node, seed: world, promise, failed: false};
    latestPosition.current = arrival;
    promise.catch(() => { arrival.failed = true; });
    return promise;
  }, []);
  const ensurePosition = useCallback((node) => {
    const arrival = latestPosition.current;
    if (arrival?.node === node && arrival.seed === seed && !arrival.failed) return arrival.promise;
    return queuePosition(node, seed, worldDepth);
  }, [queuePosition, seed, worldDepth]);

  const seedRef = useRef(seed);
  seedRef.current = seed;
  // Node refreshes are ordered against world reloads: a background deepening
  // requested before a refresh must not put the older tree state back on top
  // of the fresher node when its (larger) reply lands later.
  const refreshSerial = useRef(0);
  const refreshed = useRef(new Map());
  const nodeRefresher = useRef(null);
  if (!nodeRefresher.current) {
    nodeRefresher.current = createNodeRefresher(async (worldSeed, name) => {
      const response = await fetch(withKey(`/node?seed=${worldSeed}&node_name=${encodeURIComponent(name)}`));
      if (!response.ok) throw new Error("Node read failed");
      return (await response.json()).node;
    }, (node, worldSeed, name) => {
      if (!node || seedRef.current !== worldSeed) return;
      // Refresh substance in the retained tree; preserve its passages and
      // the current navigation path, including when a response arrives late.
      const cached = findNodeByName(worldRootRef.current, name);
      if (cached) Object.assign(cached, node);
      // The gate's own answer, not a broadcast, says the seal has opened.
      if (node.sealed === false) setSealNotice(notice => notice?.room === name ? { ...notice, opened: true } : notice);
      // A room refreshed from its parent (a seal opening) redraws its passage.
      setNodeStack(stack => stack.at(-1)?.children?.some(c => c.name === name)
        ? [...stack.slice(0, -1), { ...stack.at(-1), children: stack.at(-1).children.map(c => c.name === name ? { ...c, ...node } : c) }] : stack);
      refreshed.current.set(name, { order: ++refreshSerial.current, node });
      setNodeStack(stack => stack.at(-1)?.name === name
        ? [...stack.slice(0, -1), { ...stack.at(-1), ...node }] : stack);
    });
  }
  const refreshCurrentNode = useCallback((name = currentNodeName, notice) => {
    if (!name) return Promise.resolve();
    return nodeRefresher.current(seed, name, notice).catch(() => {});
  }, [currentNodeName, seed]);
  // A pump batch can land many times at the same place. Read its current
  // state once for the burst, and only if the viewer is still there.
  const causalRefresh = useRef(null);
  useEffect(() => () => {
    clearTimeout(causalRefresh.current);
    causalRefresh.current = null;
  }, [currentNodeName, seed]);
  const scheduleRefresh = () => {
    if (causalRefresh.current !== null) return;
    causalRefresh.current = setTimeout(() => {
      causalRefresh.current = null;
      refreshCurrentNode();
    }, 250);
  };
  // The composer reports its own acceptance; keyed on the same event as the
  // broadcast, the two refreshes become one read.
  const onComposerChanged = useCallback((name, notice) => refreshCurrentNode(name, notice), [refreshCurrentNode]);

  // The player's most recent chat line, kept until its verdict. A line the
  // screen holds or declines goes back into an empty chat input; TextPanel
  // owns the input and attaches how to refill it. A line that comes back
  // while TextPanel is unmounted (the loading shell) waits for it.
  const [chatDraft] = useState(createChatDraft);
  const [chatRestore] = useState(createChatRestore);

  const { connected, sendMessage } = useWorldSocket(seed, joinName, {
    // The welcome roster: everyone already present when we connect. Without
    // this, a joining player sees an empty world until someone acts.
    onWelcome: (msg) => {
      const previousViewer = liveViewerId.current;
      const viewer = msg.participant_id || null;
      if (viewer && msg.session_id) {
        const self = msg.players?.find(p => p.session_id === msg.session_id && p.participant_id === viewer);
        showRegisteredName(self?.name);
      }
      setEvents(feed => globalThis.EnfoldedClient.liveEventsAfterWelcome(feed, previousViewer, viewer));
      setChatLines(lines => globalThis.EnfoldedClient.liveEventsAfterWelcome(lines, previousViewer, viewer));
      // The first welcome says whose tab this is; saved lines are for that viewer only.
      if (savedChat.current.confirmed === null) {
        savedChat.current.confirmed = viewer || "";
        setChatReady(true);
      }
      // Another viewer in this tab does not inherit the travelers the last one met.
      if (previousViewer && viewer && previousViewer !== viewer) {
        setMet([]);
        try { localStorage.removeItem("nw_met_travelers"); } catch { /* memory only */ }
      }
      setTransients(effects => globalThis.EnfoldedClient.liveEventsAfterWelcome(effects, previousViewer, viewer));
      liveViewerId.current = viewer;
      mySessionId.current = msg.session_id;
      if (previousViewer && previousViewer !== viewer) {
        forgetEchoes();
        // A second welcome may arrive before the restore effect runs.
        savedChat.current.confirmed = "";
        chatDraft.clear();
        chatRestore.clear();
        speech.clear();
        setSpeakTo(null);
      }
      setParticipantId(viewer);
      reporting.setViewer(viewer);
      reporting.load();
      applyBlocks(msg.blocks || []);
      const others = (msg.players || [])
        .filter(p => p.session_id !== msg.session_id && !blockIds.current.has(p.participant_id));
      setPlayers(others);
      const cast = {};
      for (const a of (msg.agents || [])) {
        if (!blockIds.current.has(a.participant_id)) cast[a.name] = { ...a, node: a.node || "" };
      }
      setAgents(cast);
      if (others.length) {
        pushEvent({ type: "system",
                    text: `${others.length} traveler${others.length > 1 ? "s" : ""} already here` });
      }
    },
    onBlocksChanged: (msg) => {
      applyBlocks(msg.blocks || []);
      setPlayers((msg.players || []).filter(p => p.session_id !== mySessionId.current && !blockIds.current.has(p.participant_id)));
      setAgents(Object.fromEntries((msg.agents || []).filter(a => !blockIds.current.has(a.participant_id)).map(a => [a.name, a])));
    },
    onAgentEnter: (msg) => !blockIds.current.has(msg.participant_id) && setAgents(a => ({ ...a, [msg.name]: { ...msg, node: "" } })),
    onAgentMove:  (msg) => !blockIds.current.has(msg.participant_id) && setAgents(a => ({ ...a, [msg.name]: { ...(a[msg.name] || {}), ...msg } })),
    onAgentLeave: (msg) => setAgents(a => {
      const next = { ...a };
      delete next[msg.name];
      return next;
    }),
    onMoveDenied: (msg) => {
      if (msg.reason === "sealed") {
        if (msg.node !== currentNodeName) return;
        const room = msg.sealed_by || msg.node;
        // A jump can target anything below a seal. Show the room whose
        // puzzle opens it, using the ancestry already in the current view.
        if (room !== currentNodeName) {
          const threshold = nodeStack.findIndex(place => place.name === room);
          if (threshold >= 0) {
            redirectedThreshold.current = room;
            setNodeStack(nodeStack.slice(0, threshold + 1));
          }
        }
        // The refusal is the server's word. A place the player was heading
        // for beyond this room stays named.
        setSealNotice(prior => ({ room,
          beyond: msg.node !== room ? msg.node : prior?.room === room && !prior.opened ? prior.beyond || "" : "" }));
        pushEvent({ type: "system",
                    text: `▦ ${displayName(room)} is sealed — its question lists the tries that give its code` });
        // The tree in hand may still call this room open (a seal renewed
        // since it was served): read the room again so its passage and its
        // seal reading say what the refusal just said.
        refreshCurrentNode(room);
      } else {
        pushEvent({ type: "system", text: `✕ no way to ${displayName(msg.node)} — ${msg.reason}` });
      }
    },
    onPlayerJoin: (msg) => {
      if (blockIds.current.has(msg.participant_id)) return;
      setPlayers(p => [...p.filter(x => x.session_id !== msg.session_id), { ...msg, node: msg.node || "" }]);
      pushEvent({ type: "system", liveParticipant: msg.participant_id, text: `${msg.name} joined` });
    },
    onPlayerRenamed: ({ participant_id, name }) => {
      if (!participant_id || !name || blockIds.current.has(participant_id)) return;
      if (participant_id === liveViewerId.current) showRegisteredName(name);
      // Rename existing live sessions only. A name is neither an arrival
      // nor a reason to rewrite the attribution on an earlier message.
      setPlayers(roster => roster.map(player =>
        player.participant_id === participant_id ? { ...player, name } : player));
    },
    onPlayerLeave: (msg) => {
      setPlayers(p => {
        const leaving = p.find(x => x.session_id === msg.session_id);
        if (leaving) pushEvent({ type: "system", liveParticipant: leaving.participant_id, text: `${leaving.name} left` });
        return p.filter(x => x.session_id !== msg.session_id);
      });
    },
    // Upsert on move: a mover we don't know yet (raced past the roster)
    // must appear, not be silently dropped.
    onPlayerMove: (msg) => !blockIds.current.has(msg.participant_id) && setPlayers(p =>
      p.some(x => x.session_id === msg.session_id)
        ? p.map(x => x.session_id === msg.session_id ? { ...x, node: msg.node, address: msg.address } : x)
        : [...p, msg]),
    onChat: (msg) => {
      if (!blockIds.current.has(msg.participant_id)) pushEvent({ type: "chat", name: msg.name, text: msg.text, liveParticipant: msg.participant_id, evidenceRef: msg.evidence_ref });
    },
    // Moderation hold or decline restores only the sender's own draft.
    onChatDeclined: (msg) => {
      pushEvent({ type: "system", chatReply: true, text: `✕ ${msg.text}` });
      chatRestore.deliver(chatDraft.declined(msg));
    },
    onCausalEvent:  (msg) => {
      const text = causalNoticeLine(msg);
      if (text) pushEvent({ type: "causal", ...eventLine(msg, text), kind: msg.kind, node: msg.node, strength: msg.strength });
      if (msg.node === currentNodeName) {
        // Staged arrivals and heartbeat actions carry a recorded event ID.
        // A player's puzzle solve has its own refresh and an unnumbered echo.
        if (msg.event_id != null && MATERIAL_EVENTS.has(msg.kind) && msg.strength >= EFFECT_THRESHOLD) {
          scheduleRefresh();
        }
        pushTransient({ kind: "ripple", strength: msg.strength ?? 1.0,
                        eventKind: msg.kind, duration: 1500 });
      }
    },
    onPuzzleSolved: (msg) => {
      forgetEchoes(msg.node);
      const credit = msg.contributors?.length > 1
        ? ` (with ${msg.contributors.filter(c => c !== msg.solver).join(", ")})`
        : "";
      const by = msg.solver ? ` by ${msg.solver}${credit}` : "";
      setAnswered(prior => ({ node: msg.node, count: prior.count + 1, parent: msg.parent_constellation }));
      pushEvent({ type: "puzzle",
                  text: msg.entangled_with
                    ? `⇄ ${displayName(msg.node)} resolves — entangled with ${displayName(msg.entangled_with)}`
                    : `Puzzle solved: ${msg.puzzle} at ${displayName(msg.node)}${by}` });
      // Only the gate says a seal opened: an agent's or an entangled
      // resolution opens no door, so the served state is read again.
      if (msg.node !== currentNodeName) refreshCurrentNode(msg.node);
      if (msg.node === currentNodeName) {
        pushTransient({ kind: "solve", duration: 2000 });
        refreshCurrentNode();
        // If we were standing at a sealed threshold, the solve is the key —
        // walk through (the effect below re-sends the move once connected).
        setWalkThrough(msg.node);
      }
    },
    onConstellation: (msg) => {
      pushEvent({ type: "puzzle",
                  text: `✦✦ CONSTELLATION — every one of ${displayName(msg.node)}'s ` +
                        `${msg.children} ${msg.of || "children"} is resolved` +
                        (msg.by ? ` (completed by ${msg.by})` : "") });
      if (msg.node === currentNodeName) {
        scheduleRefresh();
        pushTransient({ kind: "solve", duration: 2500 });
      }
    },
    onAgentDone: (msg) => {
      if (!blockIds.current.has(msg.participant_id)) pushEvent({ type: "system", liveParticipant: msg.participant_id, text: `A traveler visited ${msg.nodes_visited} places from ${displayName(msg.node)}` });
    },
    onIntervention: (msg) => {
      pushEvent({type: 'system', text: msg.flavor || 'A new arrangement arrives.'});
      globalThis.EnfoldedInterventions?.announce(msg);
      // Like scale acts: only the place this client stands on is re-read.
      if (msg.node === currentNodeName) {
        refreshCurrentNode(msg.node, msg);
        pushTransient({kind:'ripple',strength:.9,duration:2500});
      }
    },
    onScaleAct: (msg) => {
      pushEvent({ type: "system", ...eventLine(msg, `✦ ${scaleActLine(msg)}`) });
      if (msg.node === currentNodeName) {
        pushTransient({ kind: "ripple", strength: 0.8,
                        eventKind: "SCALE_ACT", duration: 1500 });
        refreshCurrentNode(msg.node, msg);
      }
    },
    onAgentTalk: (msg) => {
      // Two wanderers in conversation — surface the lines like chat, the
      // closing stage direction as ambience.
      for (const l of msg.lines || []) {
        if (l.speaker) {
          if (!blockIds.current.has(l.participant_id)) pushEvent({ type: "chat", name: l.speaker, text: l.line, liveParticipant: l.participant_id, evidenceRef: l.evidence_ref });
        } else if (!(msg.participant_ids || []).some(id => blockIds.current.has(id))) {
          pushEvent({ type: "system", text: l.line, liveParticipants: msg.participant_ids });
        }
      }
    },
    onAgentEncounter: (msg) => {
      if ((msg.participant_ids || []).some(id => blockIds.current.has(id))) return;
      pushEvent({ type: "system", liveParticipants: msg.participant_ids, text: `⚡ ${msg.agent1} meets ${msg.agent2} at ${displayName(msg.node)}` });
      if (msg.node === currentNodeName) {
        pushTransient({ kind: "encounter",
                        agent1: msg.agent1, agent2: msg.agent2,
                        liveParticipants: msg.participant_ids,
                        duration: 1800 });
      }
    },
  });

  // First pull any server-side (cross-device) resume into localStorage, then
  // load — so the position follows the player across devices, falling back to
  // this browser's cache when there's no server row.
  const arrive = useCallback(async (cancelled = () => false) => {
    // The loading shell shows at once, so a retry answers its click before
    // the position hydrate and cannot be pressed again while it runs.
    setLoading(true);
    const position = await hydratePositionFromServer();
    if (cancelled()) return;
    const link = new URLSearchParams(location.search);
    const linked = link.get("node");
    // A threshold this tab stood at is not a saved position (the server
    // keeps none at a seal), so it is asked for here, ahead of the place
    // before it. A link names its own destination.
    // If the position read failed, keep the threshold so the served room
    // can still tell us whether the gate is open.
    // Only while the saved position is still the place before it: a copied
    // or restored tab may hold a threshold older than the player's last move.
    const threshold = linked ? null : savedThreshold(sessionStorage, position ? position.node : undefined, inviteMark());
    const targetNode = linked || threshold?.room || position?.node || localStorage.getItem(LAST_NODE_KEY);
    // The address travels with the node it describes: the link's own, the
    // threshold's, the server's saved position, or this browser's cache.
    const known = linked ? link.get("at")
      : threshold ? threshold.address || null
      : position?.node ? position.address : savedAddress(localStorage);
    const destination = await destinationAddress(targetNode, known, readAddress);
    if (cancelled()) return;
    if (destination.status === "retry") {
      // The place may well exist; its address could not be read just now. It
      // stays the destination: no other place is shown in its stead, so the
      // link is kept and nothing is saved over it. Opening the view again
      // asks once more.
      setUnopened({ kind: "retry", line: WORLD_UNREACHED_LINE });
      setLoading(false);
      return;
    }
    const targetAddress = destination.address || null;
    const targetDepth = resumeDepth(
      position?.depth ?? localStorage.getItem(LAST_DEPTH_KEY),
      targetAddress,
      INITIAL_WORLD_DEPTH,
      MAX_WORLD_DEPTH,
    );
    // Drawn as a threshold from the first paint. The tree about to be read
    // says whether the room is still sealed (loadWorld).
    // A link that stops at a seal is remembered as reached from the saved
    // position, so a reload returns to that threshold too.
    if (linked) places.current = { here: position?.node || "", before: "" };
    if (threshold) {
      places.current = { here: threshold.from, before: "" };
      setSealNotice({ room: threshold.room, keeper: threshold.keeper, beyond: threshold.beyond, presumed: true });
    }
    // A link is a journey from the saved position, so it stops at a seal on its way.
    loadWorld({ depth: targetDepth, targetNode, targetAddress, journey: !!linked, standing: position?.node || null });
  }, [loadWorld]);

  // Mount once.
  useEffect(() => {
    let cancelled = false;
    arrive(() => cancelled);
    return () => { cancelled = true; };
  }, [arrive]);

  // Broadcast our position whenever it changes or we (re)connect, so other
  // players see us where we actually are — including the initial drop-in /
  // resume node, which may arrive through a restored position.
  useEffect(() => {
    // Showing the threshold after a refusal is the result of the original
    // move. Solving its puzzle or reconnecting will try the move again.
    const threshold = redirectedThreshold.current;
    redirectedThreshold.current = null;
    if (connected && currentNodeName && currentNodeName !== threshold) {
      sendMessage({ type: "move", node: currentNodeName });
    }
  }, [connected, currentNodeName, sendMessage]);

  // A threshold is only a destination. Entry changes our position even
  // though the room's name and address stay the same. Save this move through
  // the normal queue, independently of the live presence announcement.
  const outsideSeal = !!sealNotice && sealNotice.room === currentNodeName && !sealNotice.opened;
  useEffect(() => {
    if (currentNodeName && !outsideSeal && betaKey() === PAGE_KEY) {
      localStorage.setItem(LAST_NODE_KEY, currentNodeName);
      rememberAddress(localStorage, currentNodeName, currentAddress);
      localStorage.setItem(LAST_DEPTH_KEY, String(worldDepth));
      queuePosition(currentNodeName, seed, worldDepth);
    }
  }, [currentNodeName, currentAddress, seed, worldDepth, outsideSeal, queuePosition]);

  // Drop all transients when the player navigates — a leftover ripple from
  // the previous node is meaningless in the new scene.
  useEffect(() => { setTransients([]); }, [currentNodeName]);
  // A choice to speak with a traveler lasts until the player has been to
  // their place and left it, or has gone somewhere else instead.
  useEffect(() => {
    setSpeakTo(choice => {
      if (!choice || !currentNodeName) return choice;
      if (currentNodeName === choice.node) return choice.arrived ? choice : { ...choice, arrived: true };
      return choice.arrived || currentNodeName !== choice.from ? null : choice;
    });
  }, [currentNodeName]);
  // Saved lines join the page once the viewer is confirmed and their blocks
  // are applied. Nothing is written over the saved copy before that.
  const [chatRestored, setChatRestored] = useState(false);
  useEffect(() => {
    if (chatRestored || !chatReady || !blocksKnown) return;
    setChatLines(lines => restoredFor(savedChat.current, savedChat.current.confirmed, blockIds.current, lines));
    setChatRestored(true);
  }, [chatRestored, chatReady, blocksKnown]);
  useEffect(() => { if (chatRestored) writeChatLog(sessionStorage, participantId, chatLines); }, [chatRestored, participantId, chatLines]);
  // A reload returns to the threshold the player was standing at.
  useEffect(() => {
    if (!currentNodeName) return;
    if (places.current.here !== currentNodeName) places.current = { here: currentNodeName, before: places.current.here };
    const notice = sealNotice?.room === currentNodeName ? sealNotice : null;
    const remember = () => rememberThreshold(sessionStorage, notice, currentAddress, places.current.before, startedUnder.current, inviteMark());
    // A reload into an open room retires the notice before the new save.
    // Keep the same tab's matching threshold through every failed retry.
    const resuming = !notice && savedThreshold(sessionStorage, places.current.before, startedUnder.current)?.room === currentNodeName;
    if (!notice?.opened && !resuming) { remember(); return; }
    // A late acknowledgement must never clear a subsequent threshold.
    let here = true;
    const arrival = latestPosition.current;
    if (arrival?.node === currentNodeName) {
      arrival.promise.then(() => { if (here) remember(); }, () => {});
    }
    return () => { here = false; };
  }, [sealNotice, currentNodeName, currentAddress]);
  // The seal line belongs to the refused room; walking away retires it, and
  // a later refusal there raises it again.
  useEffect(() => { setSealNotice(notice => notice && notice.room !== currentNodeName ? null : notice); }, [currentNodeName]);

  // A solve at the current node may have opened its seal — re-announce the
  // move so the server's position walks through the now-open door. (The
  // position-broadcast effect won't refire on its own: the node name
  // didn't change.)
  useEffect(() => {
    if (walkThrough && connected && walkThrough === currentNodeName) {
      sendMessage({ type: "move", node: walkThrough });
      setWalkThrough(null);
    }
  }, [walkThrough, connected, currentNodeName, sendMessage]);

  // Go where a path leads, stopping at the threshold of a room the map
  // already shows as sealed (seal.js). The move for that room is still sent
  // and the server's answer stands; the room is read again in case the seal
  // opened since the tree was served.
  const travel = useCallback((path) => {
    const outside = sealRef.current && !sealRef.current.opened ? sealRef.current.room : null;
    const stop = thresholdOn(path, stackRef.current, outside);
    if (!stop) {
      setNodeStack(path);
      // Travel immediately on the cached path. A peer's action or delayed
      // arrival while we were away can have changed the destination.
      const destination = path.at(-1)?.name;
      if (destination && destination !== currentNodeNameRef.current) {
        nodeRefresher.current(seedRef.current, destination).catch(() => {});
      }
      return;
    }
    setSealNotice(stop.notice);
    setNodeStack(stop.stack);
    nodeRefresher.current(seedRef.current, stop.notice.room).catch(() => {});
  }, []);

  // Jump to a place or a traveler: rebuild the real ancestry stack. A place
  // in the fetched tree is found by its name. One outside it is reached by
  // the address the server sent beside the name ("1121" lies under 1→1→2→1):
  // below the fetched horizon, progressively deepen the canonical view.
  const jumpTo = useCallback(async (nodeName, address) => {
    const root = worldRootRef.current;
    if (!root || !nodeName) return;
    // Every request to go somewhere supersedes a jump still waiting.
    const serial = ++jumpSerial.current;
    const inView = findPath(root, nodeName);
    if (inView) {
      travel(inView);
      return;
    }
    // A place named without its address (a frame that carried only the
    // name): ask the server where it stands. A name says nothing of position.
    // The answer can take a while. A player who has gone elsewhere, or asked
    // for another jump, by then stays where they went, also when they have
    // since come back to where they started.
    const moves = movesRef.current;
    const destination = await destinationAddress(nodeName, address, readAddress);
    if (serial !== jumpSerial.current || movesRef.current !== moves) return;
    if (destination.status === "retry") {
      // Not answered, so not refused: stay here and say so.
      pushEvent({ type: "system", text: placeUnreachedLine(nodeName) });
      return;
    }
    address = destination.address;
    const needed = addressDepth(address);
    if (!needed) return;
    if (needed > worldDepth) {
      const targetDepth = Math.min(MAX_WORLD_DEPTH, needed);
      pushEvent({ type: "system", text: `… deepening the view toward ${displayName(nodeName)}` });
      await loadWorld({ depth: targetDepth, targetNode: nodeName, targetAddress: address, preserveSession: true, journey: true });
      return;
    }
    const path = addressPath(worldRootRef.current, address);
    const cur = path[path.length - 1];
    if (cur.name !== nodeName) {
      pushEvent({ type: "system",
                  text: `▼ ${displayName(nodeName)} lies enfolded beneath ${displayName(cur.name)}` });
    }
    travel(path);
  }, [loadWorld, pushEvent, travel, worldDepth]);

  const speakRequests = useRef(0);
  const speakWith = useCallback((name, traveler) => {
    // A traveler who has walked on is addressed from where the player stands.
    if (!traveler.node) traveler = { ...traveler, node: currentNodeName };
    const here = traveler.node === currentNodeName;
    // Each shortcut has its own number for the life of the page: Speak keeps
    // a recipient chosen by hand under the shortcut it followed, and a number
    // used again after `speakTo` was cleared would pass for that shortcut.
    const request = ++speakRequests.current;
    setSpeakTo({ name, node: traveler.node, from: currentNodeName, arrived: here, request });
    if (!here) jumpTo(traveler.node, traveler.address);
  }, [currentNodeName, jumpTo]);

  // A rendered horizon is a payload boundary, not a game mechanic. As soon as
  // the player stands there, extend the canonical prefix automatically. A
  // failed network read leaves a retry affordance; normal play needs no extra
  // "look within" click.
  const horizonChildren = nodeStack[nodeStack.length - 1]?.children?.length ?? 0;
  useEffect(() => {
    // While the whole world is being read for the map, that read covers the horizon too.
    if (loading || !currentNodeName || horizonChildren > 0 || worldDepth >= MAX_WORLD_DEPTH || wholeStatus === "loading") {
      setPassageLoadStatus("idle");
      return undefined;
    }
    const read = new AbortController();
    setPassageLoadStatus("loading");
    loadWorld({
      depth: worldDepth + 1,
      targetNode: currentNodeName,
      targetAddress: currentAddress,
      preserveSession: true,
      background: true,
      signal: read.signal,
    }).then(ok => {
      if (!read.signal.aborted) setPassageLoadStatus(ok ? "idle" : "error");
    });
    return () => read.abort();
  }, [currentNodeName, currentAddress, horizonChildren, loading, loadWorld, passageRetry, worldDepth, wholeStatus]);

  // The map's "Whole world" needs every place, not only the depth the player
  // has reached. Read the full tree where they stand; travelling meanwhile
  // starts the read again from the new place and never moves the player back.
  useEffect(() => {
    if (wholeStatus !== "loading") return undefined;
    if (worldDepth >= MAX_WORLD_DEPTH) { setWholeStatus("idle"); return undefined; }
    const read = new AbortController();
    loadWorld({
      depth: MAX_WORLD_DEPTH,
      targetNode: currentNodeName,
      targetAddress: currentAddress,
      preserveSession: true,
      background: true,
      signal: read.signal,
    }).then(ok => {
      if (!read.signal.aborted) setWholeStatus(ok ? "idle" : "error");
    });
    return () => read.abort();
  }, [wholeStatus, currentNodeName, currentAddress, loadWorld, worldDepth]);

  const sendChat = useCallback(
    (text) => community?.chat.enabled && sendMessage({ type: "chat", text, ref: chatDraft.sent(text) }),
    [chatDraft, sendMessage, community?.chat.enabled]);

  // Cross the wrap: the loop's landing is a real node, so the crossing IS
  // a jump to it (jumpTo rebuilds the true ancestry stack, deepening the
  // view when the hinge lies below the fetched horizon). The first
  // crossing in each direction speaks its authored line.
  const crossWrap = useCallback((affordance) => {
    if (!affordance?.target) return;
    if (affordance.line && firstWrapCrossing(affordance.direction)) {
      pushEvent({ type: "system", text: affordance.line });
    }
    jumpTo(affordance.target, affordance.targetAddress);
  }, [jumpTo, pushEvent]);

  const currentNode = nodeStack[nodeStack.length - 1] ?? null;

  const handleSolved = useCallback((nodeName) => {
    setSealNotice(notice => notice?.room === nodeName ? { ...notice, opened: true } : notice);
    setWalkThrough(nodeName);
    refreshCurrentNode();
  }, [refreshCurrentNode]);

  const enablePreferredSound = useCallback(() => {
    if (!soundPreferred || !currentNode) return;
    // The handle on window is read by the browser tests of the score; nothing in the app uses it.
    if (!ambienceRef.current) ambienceRef.current = window._nwAmbience = new NodeAmbience();
    const amb = ambienceRef.current;
    if (!amb.enabled) amb.enable(seed, currentNode);
    setSoundOn(amb.enabled);
  }, [currentNode, seed, soundPreferred]);

  // A returning player may bypass both onboarding buttons. Their first click,
  // tap or keypress in the app is the browser-approved activation gesture.
  // A press alone does not unlock audio on a touch screen (the release
  // does), so the app keeps listening until the audio clock is running.
  const [audioRunning, setAudioRunning] = useState(false);
  useEffect(() => {
    if (!soundPreferred || !currentNode || (soundOn && audioRunning)) return undefined;
    const activate = () => {
      enablePreferredSound();
      const ctx = ambienceRef.current?.ctx;
      if (!ctx) return;
      const settle = () => setAudioRunning(ctx.state === "running");
      if (ctx.state === "running") settle();
      else ctx.resume().then(settle, () => {});
    };
    const gestures = ["pointerdown", "pointerup", "keydown", "click"];
    for (const kind of gestures) document.addEventListener(kind, activate, true);
    return () => { for (const kind of gestures) document.removeEventListener(kind, activate, true); };
  }, [audioRunning, currentNode, enablePreferredSound, soundOn, soundPreferred]);

  // Wayback never owns a second audio engine. A deliberate "listen" gesture
  // enables (or retunes) the existing ambience with reconstructed state; when
  // the archive closes, the same graph returns to the live node.
  const previewWaybackSound = useCallback((historicalNode) => {
    if (historicalNode) {
      setWaybackSoundPreview(true);
      if (!ambienceRef.current) ambienceRef.current = window._nwAmbience = new NodeAmbience();
      const amb = ambienceRef.current;
      if (amb.enabled) amb.setNode(seed, historicalNode);
      else amb.enable(seed, historicalNode);
      setSoundOn(amb.enabled);
      return;
    }
    setWaybackSoundPreview(false);
    if (!soundPreferred && ambienceRef.current?.enabled) {
      ambienceRef.current.disable();
      setSoundOn(false);
    } else if (ambienceRef.current?.enabled && currentNode) {
      ambienceRef.current.setNode(seed, currentNode);
    }
  }, [currentNode, seed, soundPreferred]);

  // Ambient sound: each scale plays its own sampled musical form, directed
  // by the node's served senses (static/score.js). The toggle click is the
  // activation gesture browsers require for audio.
  const toggleSound = useCallback(() => {
    if (!ambienceRef.current) ambienceRef.current = window._nwAmbience = new NodeAmbience();
    const amb = ambienceRef.current;
    const node = nodeStack[nodeStack.length - 1];
    if (amb.enabled) {
      amb.disable();
      rememberSound(localStorage, false);
      setSoundPreferred(false);
      setSoundOn(false);
    } else {
      amb.enable(seed, node);
      rememberSound(localStorage, true);
      setSoundPreferred(true);
      setSoundOn(amb.enabled);
    }
  }, [seed, nodeStack]);

  useEffect(() => {
    if (soundOn && !waybackSoundPreview && ambienceRef.current && currentNode) {
      ambienceRef.current.setNode(seed, currentNode);
    }
  }, [soundOn, waybackSoundPreview, seed, currentNode]);

  useEffect(() => { ambienceRef.current?.setVolume(scoreVolume); }, [scoreVolume, soundOn]);

  const screen = arrivalScreen({
    loading, hasNode: !!currentNode, unopened, introSeen, named: !!playerName,
    hasKey: !!betaKey(),
  });

  if (screen === "gate") {
    return <Unopened line={unopened.line} />;
  }

  if (screen === "intro") {
    return <Intro onBegin={() => {
      enablePreferredSound();
      localStorage.setItem(INTRO_SEEN, "1");
      setIntroSeen(true);
    }} />;
  }

  if (screen === "name") {
    return <NameEntry onSubmit={(name) => {
      enablePreferredSound();
      rememberName(name);
      setJoinName(name);
    }} />;
  }

  if (screen === "retry") {
    return <Unopened line={unopened.line} onRetry={() => arrive()} />;
  }

  if (screen === "loading") {
    return <div style={s.loading}>Opening the shared world…</div>;
  }

  return (
    <main className="world-layout" style={globalThis.EnfoldedInterface.resolve(currentNode)}>
      <a className="skip-link" href="#interactions">Skip to interactions</a>
      <AccountBar
        playerName={playerName} participantId={participantId} seed={seed} node={currentNode}
        soundOn={soundPreferred} onToggleSound={toggleSound}
        scoreVolume={scoreVolume} onScoreVolume={setScoreVolume}
      />
      <SceneView
        world={worldRootRef.current}
        outside={outsideSeal}
        node={currentNode}
        transients={transients}
        parent={nodeStack.at(-2)}
        onJump={jumpTo}
        passageLoadStatus={passageLoadStatus}
        onPassageRetry={() => setPassageRetry(n => n + 1)}
        wrapPassage={wrapAffordance(currentNode, wrapInfo)}
        onWrapCross={crossWrap}
        seed={seed}
        worldComplete={worldDepth >= MAX_WORLD_DEPTH}
        wholeStatus={wholeStatus}
        onLoadWhole={() => setWholeStatus("loading")}
      />
      <TextPanel
        node={currentNode}
        players={players}
        blocks={blocks} participantId={participantId} onBlock={changeBlock} blockBusy={blockBusy} blockStatus={blockStatus}
        onReport={target => reporting.open(target)} community={community}
        agents={agents}
        connected={connected}
        events={events}
        seed={seed}
        depth={worldDepth}
        playerName={playerName}
        onChat={sendChat}
        chatRestore={chatRestore}
        onJump={jumpTo}
        onSolved={handleSolved}
        onNodeChanged={onComposerChanged}
        onEnsurePosition={ensurePosition}
        onWaybackListen={previewWaybackSound}
        sealed={sealNotice?.room === currentNode.name ? sealNotice : null}
        answered={answered}
        speakDraft={speech}
        speakTo={speakTo?.node === currentNode.name ? speakTo : null}
        onSpeakWith={speakWith}
        met={blocksKnown ? met.filter(m => !agents[m.name] && !blocks.some(b => b.name === m.name)) : []}
        chatLines={chatLines}
      />
    </main>
  );
}

function Intro({ onBegin }) {
  return (
    <div style={s.nameWrap}>
      <div style={{ ...s.nameBox, maxWidth: 420, textAlign: "left" }}>
        <div style={s.nameTitle}>Enfolded</div>
        <div style={s.introBody}>
          A living multiverse of eleven nested scales — from the whole cosmos
          down to a single particle. It was here before you arrived, and it
          will keep moving after you leave.
        </div>
        <ul style={s.introList}>
          <li style={s.introItem}><b style={s.introVerb}>Explore</b> — step through the passages; every place contains worlds.</li>
          <li style={s.introItem}><b style={s.introVerb}>Speak</b> — speak to a place or a traveler. AI can write the reply.</li>
          <li style={s.introItem}><b style={s.introVerb}>Act</b> — change what matters to you. Each scale offers different possibilities; combine actions and follow their consequences.</li>
          <li style={s.introItem}><b style={s.introVerb}>Solve</b> — crack a place's puzzle; the ripple settles places far above and below.</li>
        </ul>
        <p id="intro-first-step" style={s.introBody}>A first step, if you want one: open <b>Puzzle</b> where you arrive and answer the place's question. Nothing here has to be done in order.</p>
        <p style={s.introBody}>Some travelers you meet are AI. You won't always be able to tell, but if you ask one, it will tell you the truth.</p>
        <button onClick={onBegin} style={{ ...s.nameButton, alignSelf: "flex-start" }}>Begin</button>
      </div>
    </div>
  );
}

// The world did not open. The line comes from the shared rule; only a
// failure that asking again can mend offers to ask again.
function Unopened({ line, onRetry }) {
  return (
    <div style={s.nameWrap}>
      <div style={{ ...s.nameBox, textAlign: "left" }}>
        <div style={s.nameTitle}>Enfolded</div>
        <div role="alert" style={s.introBody}>{line}</div>
        {onRetry && (
          <button onClick={onRetry} style={s.nameButton}>Open the view again</button>
        )}
      </div>
    </div>
  );
}

function NameEntry({ onSubmit }) {
  const [value, setValue] = useState("");
  const submit = () => {
    const trimmed = value.trim().slice(0, 32);
    if (trimmed) onSubmit(trimmed);
  };
  return (
    <div style={s.nameWrap}>
      <div style={s.nameBox}>
        <div style={s.nameTitle}>Enfolded</div>
        <div style={s.nameDesc}>Choose a name for your traveler</div>
        <input
          autoFocus
          type="text"
          maxLength={32}
          placeholder="Your name"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
          style={s.nameInput}
        />
        <button onClick={submit} style={s.nameButton}>Enter</button>
      </div>
    </div>
  );
}

const s = {
  loading: { display: "flex", alignItems: "center", justifyContent: "center", height: "100vh", fontSize: "1.1rem", color: "var(--muted)", fontFamily: "system-ui, sans-serif" },
  nameWrap: { display: "flex", alignItems: "center", justifyContent: "center", height: "100vh", background: "var(--canvas)", fontFamily: "system-ui, sans-serif" },
  nameBox: { background: "var(--surface)", border: "1px solid var(--line)", padding: "32px 28px", width: "min(420px, calc(100vw - 32px))", textAlign: "center" },
  nameTitle: { fontSize: "1.1rem", color: "var(--accent)", letterSpacing: "2px", marginBottom: 8 },
  nameDesc: { fontSize: "0.85rem", color: "var(--muted)", marginBottom: 18 },
  nameInput: { width: "100%", background: "var(--canvas)", border: "1px solid var(--line)", color: "var(--text)", padding: "8px 10px", fontFamily: "inherit", fontSize: "0.9rem", marginBottom: 12 },
  nameButton: { background: "var(--raised)", border: "1px solid var(--accent)", color: "var(--text)", padding: "8px 22px", fontFamily: "inherit", fontSize: "0.9rem", cursor: "pointer" },
  introBody: { fontSize: "0.85rem", color: "var(--text)", lineHeight: 1.6, marginBottom: 14 },
  introList: { listStyle: "none", margin: "0 0 18px", padding: 0, display: "flex", flexDirection: "column", gap: 8 },
  introItem: { fontSize: ".875rem", color: "var(--muted)", lineHeight: 1.5 },
  introVerb: { color: "var(--text)" },
};
