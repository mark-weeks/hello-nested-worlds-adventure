// ── Beta invite-key plumbing ───────────────────────────────────────────────
// The static shell loads ungated; every data / WS call is gated behind the
// invite key. Read `?key=` from the URL, stash it, and forward it on every
// request. No-op when the gate is off (no key present).
const _betaParams = new URLSearchParams(location.search);
const _inviteName = window.EnfoldedClient.rememberInvite(_betaParams, localStorage);
if (_betaParams.get('key')) {
  const address = new URL(location.href);
  address.searchParams.delete('key');
  address.searchParams.delete('name');
  history.replaceState(null, '', address);
}

// Honor the OS-level motion preference: causal flashes and animated zooms
// become instant state changes instead of movement.
const REDUCED_MOTION = window.matchMedia
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Browser crashes were invisible to operators (Sentry is server-side only);
// forward them so a broken deploy shows up in the server logs.
window.addEventListener('error', e => {
  try {
    fetch(withKey('/client-error'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: String(e.message || '').slice(0, 512),
                             source: `${e.filename || ''}:${e.lineno || 0}` }),
    }).catch(() => {});
  } catch (_) {}
});
window.addEventListener('unhandledrejection', e => {
  try {
    fetch(withKey('/client-error'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: `unhandled rejection: ${String(e.reason).slice(0, 480)}`,
                             source: 'explorer' }),
    }).catch(() => {});
  } catch (_) {}
});
function betaKey() { return localStorage.getItem('nw_beta_key') || _betaParams.get('key') || ''; }
function withKey(url) {
  const k = betaKey();
  if (!k) return url;
  return url + (url.includes('?') ? '&' : '?') + 'key=' + encodeURIComponent(k);
}

const LEVEL_R = {
  Multiverse: 18, Universe: 14, Galaxy: 12, 'Planetary System': 11,
  Planet: 10, Region: 9, Room: 8, Object: 7, Molecule: 6,
  Atom: 5, SubatomicParticle: 4,
};

let selected    = null;
let worldParams = { seed: null, depth: 6 };
let puzzleState = { attempt: 0, maxAttempts: 3, solved: false };
let observeES   = null;
let nodeG       = null;
let hierLayout  = null;   // the laid-out d3 hierarchy, for centring on a node

// ── Non-linear entry (drop-in + resume) ────────────────────────────────────
// There is no "start at the root": a first-time player is dropped in at a node
// in the middle of the world (one with places to go up AND down), seeded from
// their name so it's stable; a returning player resumes their last node. Both
// persist across sessions via localStorage.
const LAST_NODE_KEY  = 'nw_last_node';
const LAST_DEPTH_KEY = 'nw_view_depth';
const {
  causalFeedLine,
  createChatDraft,
  createNodeRefresher,
  describeChronicleEntry,
  describeMutation,
  scaleActLine,
  causalNoticeLine,
  displayName,
  dropInNode,
  findNodeByName,
  createSocketKeepalive,
  firstWrapCrossing,
  hearSpeech,
  nodeAddress,
  nodeMark,
  observationRow,
  openWorld,
  restoreChatInput,
  resumeDepth,
  WORLD_UNREACHED_LINE,
  wrapAffordance,
  addressDepth,
  findNodeAddress,
  destinationAddress,
  placeUnreachedLine,
  rememberAddress,
  savedAddress,
} = window.EnfoldedClient;

// The player's most recent chat line, kept until its verdict. A line the
// screen holds or declines goes back into an empty chat input.
const chatDraft = createChatDraft();
let community = EnfoldedReporting.normalizeMetadata(null);
const reporting = EnfoldedReporting.createController({withKey, onPolicy(metadata) {
  community = metadata;
  const input = document.getElementById('chat-input');
  const send = document.getElementById('chat-btn');
  const chatAccessibility = EnfoldedReporting.chatAccessibility(metadata);
  document.getElementById('chat-availability').hidden = !chatAccessibility.showUnavailable;
  input.setAttribute('aria-describedby', chatAccessibility.describedBy);
  document.getElementById('chat-recording-notice').textContent =
    EnfoldedReporting.chatNoticeLine(metadata);
  const terms = document.getElementById('chat-recording-terms');
  terms.querySelector('p').textContent = EnfoldedReporting.chatTerms(metadata);
  terms.hidden = !EnfoldedReporting.chatTerms(metadata);
  input.disabled = !metadata.chat.enabled;
  send.disabled = !metadata.chat.enabled;
  input.placeholder = metadata.chat.enabled ? 'Say something…' : 'Chat unavailable';
}});
reporting.load();

// The wrap passage's landings and authored lines — server-owned, arriving
// with /world (ADR-008).
let wrapInfo = null;
let investigationEntry = null;

function resolveEntryNode(root) {
  const saved = localStorage.getItem(LAST_NODE_KEY);
  if (saved) {
    const hit = findNodeByName(root, saved);
    if (hit) return hit;              // resume where the player left off
  }
  const investigation = investigationEntry && findNodeByName(root, investigationEntry);
  return investigation || dropInNode(root, playerName); // first-time drop-in (or saved world gone)
}

// ── Cross-device resume ─────────────────────────────────────────────────────
// localStorage remembers the last node per browser; the server remembers it per
// invite key, so the position follows the player across devices. On boot we pull
// the server copy (if this browser carries a per-user key) into localStorage so
// the existing resume path uses it; on every move we mirror the new position
// back. A no-key (ungated local dev) session has no server row — the fetch
// returns null and we silently keep the local cache.
async function hydrateFromServer() {
  if (!betaKey()) return;
  try {
    const res = await fetch(withKey('/position'));
    if (!res.ok) return;
    const { position } = await res.json();
    if (!position || !position.node) return;
    const depth = resumeDepth(position.depth, position.address);
    localStorage.setItem(LAST_NODE_KEY, position.node);
    rememberAddress(localStorage, position.node, position.address);
    localStorage.setItem(LAST_DEPTH_KEY, String(depth));
  } catch (_) { /* offline or gate off — keep whatever this browser cached */ }
}

// A place known only by its name: ask the server where it stands. The
// answer says whether it was found, is not in this world, or could not be
// asked about; a read the participation notice held is asked again once
// the notice is acknowledged.
function readAddress(name) {
  return findNodeAddress(async url => {
    let response = await fetch(url);
    if (await globalThis.EnfoldedParticipation.recover(response)) response = await fetch(url);
    return response;
  }, withKey('/node?node_name=' + encodeURIComponent(name)));
}

// A position this browser saved by name alone (before it kept addresses):
// ask the server where that place stands, so the view opens deep enough.
// False while the question is unanswered: the place may well exist, so the
// world is not drawn (drawing it would select, and save, another place in
// its stead) until a later read answers. It is unanswered from the start,
// so a view asked for before or during the first lookup waits for the same
// answer; callers that overlap share one round of reads.
let savedPlacePending = true;
let savedPlaceLookup = null;
function recoverSavedAddress() {
  if (!savedPlaceLookup) {
    savedPlaceLookup = (async () => {
      try {
        const saved = localStorage.getItem(LAST_NODE_KEY);
        const found = await destinationAddress(saved, savedAddress(localStorage), readAddress);
        savedPlacePending = found.status === 'retry';
        if (savedPlacePending) return false;
        if (saved) rememberAddress(localStorage, saved, found.address);
        return true;
      } finally {
        savedPlaceLookup = null;
      }
    })();
  }
  return savedPlaceLookup;
}

function savePositionToServer(name) {
  if (!betaKey()) return;
  const { seed, depth } = worldParams;
  if (!Number.isFinite(seed)) return;
  try {
    fetch(withKey('/position'), {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ node: name, seed, depth }),
    }).catch(() => {});           // fire-and-forget; localStorage is the backstop
  } catch (_) {}
}

const container = document.getElementById('graph');
const svg       = d3.select(container).append('svg');
const root_g    = svg.append('g');
const zoom      = d3.zoom().scaleExtent([0.05, 6]).on('zoom', e => root_g.attr('transform', e.transform));
svg.call(zoom);
new ResizeObserver(() => {
  if(!selected || !hierLayout)return;
  const d=hierLayout.descendants().find(d=>d.data.name===selected.name);
  if(!d)return;
  const t=d3.zoomTransform(svg.node()), [x,y]=t.apply([d.y,d.x]);
  const w=container.clientWidth,h=container.clientHeight,margin=32;
  if(x>=margin && x<=w-margin && y>=margin && y<=h-margin)return;
  // Preserve the chosen zoom. Reposition only a selection lost to the resize.
  svg.interrupt().call(zoom.transform,d3.zoomIdentity.translate(w/2-d.y*t.k,h/2-d.x*t.k).scale(t.k));
}).observe(container);

let statusSource = null;
function setStatus(msg, source = null) {
  document.getElementById('status').textContent = msg;
  statusSource = source;
}

// The line of a world that has not opened while nothing is drawn (the invite
// line, a refused invitation or a retry). No place can be chosen until the
// world opens, so a control that needs one leaves this line in place.
let worldClosedLine = null;
function needPlace() { setStatus(worldClosedLine || 'Select a place first.'); }

// The depth of the tree on screen, or null before one is drawn. A read that
// does not open (refused, paced or unreachable) leaves the view at this
// depth, so asking again for the deeper view makes a new read.
let drawnDepth = null;
function keepDrawnDepth() {
  if (drawnDepth === null) return;
  worldParams.depth = drawnDepth;
  try { localStorage.setItem(LAST_DEPTH_KEY, String(drawnDepth)); } catch (_) {}
  document.getElementById('depth').value = drawnDepth;
}

// A refused entry is answered where the player is looking: the puzzle that
// opens the seal comes forward, under a line that says so. The line belongs
// to the refused room and is retired on leaving it or opening it.
let sealNoticeRoom = null;
// The level and description of the selected place. Refused at its seal, the
// player reads that they are outside it, not what is inside.
function paintIdentity(data) {
  const outside = sealNoticeRoom === data.name;
  document.getElementById('node-level').textContent = data.level + (outside ? ' · sealed · you are outside' : '');
  document.getElementById('node-description').textContent = outside
    ? 'You stand at its threshold. What is inside stays out of reach until the seal opens.'
    : data.senses?.description || data.properties?.aspect || '';
}
function showSealNotice(room, keeper) {
  if (!selected || selected.name !== room) return;
  sealNoticeRoom = room;
  paintIdentity(selected);
  const line = document.getElementById('seal-notice');
  line.textContent = 'This place is sealed. Type its key in the answer box below to enter.' +
    (keeper ? ` The key is written in ${displayName(keeper)}.` : '');
  line.hidden = false;
  setMode('puzzle');
}
function clearSealNotice(room) {
  if (room && room !== sealNoticeRoom) return;
  sealNoticeRoom = null;
  document.getElementById('seal-notice').hidden = true;
  if (selected) paintIdentity(selected);
}

function setMode(mode) {
  ['speak', 'puzzle', 'act'].forEach(m => {
    document.getElementById('panel-' + m).classList.toggle('active', m === mode);
    document.getElementById('btn-'   + m).classList.toggle('active', m === mode);
    document.getElementById('btn-' + m).setAttribute('aria-pressed',String(m===mode));
  });
  if(mode==='puzzle' && selected && puzzleState.nodeName!==selected.name) fetchPuzzle();
}

async function loadWorld() {
  if (savedPlacePending) {
    // The saved place is still the destination; ask for it again first.
    document.getElementById('gen-btn').disabled = true;
    setStatus('Opening the shared world…');
    const found = await recoverSavedAddress();
    document.getElementById('gen-btn').disabled = false;
    if (!found) return savedPlaceUnreached();
    restoreWorldInputs();
  }
  const previousSeed = worldParams.seed;
  worldParams = {
    seed:  worldParams.seed,
    depth: +document.getElementById('depth').value,
  };
  try { localStorage.setItem(LAST_DEPTH_KEY, String(worldParams.depth)); } catch (_) {}
  document.getElementById('gen-btn').disabled = true;
  setStatus('Opening the shared world…');
  try {
    const { depth } = worldParams;
    // The server chooses the world. Its returned seed is carried only as the
    // identity needed by subsequent requests and deterministic senses.
    const opened = await openWorld(async url => {
      let response = await fetch(url);
      if (await globalThis.EnfoldedParticipation.recover(response)) response = await fetch(url);
      return response;
    }, withKey(`/world?depth=${depth}`), !!betaKey());
    if (opened.unopened) {
      keepDrawnDepth();
      setStatus(opened.unopened.line);
      if (!selected) worldClosedLine = opened.unopened.line;
      // Before any place is in hand the map is empty; say it where a place
      // would be described, not only in the status bar.
      if (!selected) document.getElementById('node-description').textContent = opened.unopened.line;
      return;
    }
    const data = opened.data;
    worldClosedLine = null;
    worldParams.seed = data.seed;
    wrapInfo = data.wrap || null;
    investigationEntry = data.entry_node || null;
    const sameWorld = previousSeed !== null && previousSeed === data.seed;
    setStatus(`${data.node_count} places · shared world · depth ${depth}`);
    renderTree(data.world, { preservePresence: sameWorld });
    drawnDepth = depth;
    if (playerName && !sameWorld) wsConnect(data.seed);
    if (!sameWorld) loadHistoryFeed(data.seed);
  } catch (_) {
    // The world arrived but could not be drawn. With no place in hand, keep
    // the retry line where a place would be described and for Speak/Observe.
    keepDrawnDepth();
    setStatus(WORLD_UNREACHED_LINE);
    if (!selected) {
      worldClosedLine = WORLD_UNREACHED_LINE;
      document.getElementById('node-description').textContent = WORLD_UNREACHED_LINE;
    }
  } finally {
    document.getElementById('gen-btn').disabled = false;
  }
}

// The saved place could not be asked about: the retry line, where a world
// that did not open says its own. "Apply view" asks again.
function savedPlaceUnreached() {
  setStatus(WORLD_UNREACHED_LINE);
  worldClosedLine = WORLD_UNREACHED_LINE;
  document.getElementById('node-description').textContent = WORLD_UNREACHED_LINE;
}

function renderTree(worldRoot, { preservePresence = false } = {}) {
  root_g.selectAll('*').remove();
  nodeG   = null;
  if (!preservePresence) {
    players = {};
    agents = {};
  }
  indexAddresses(worldRoot);

  const hier   = d3.hierarchy(worldRoot, d => d.children?.length ? d.children : null);
  const leaves = hier.leaves().length;
  const rowH   = Math.max(20, Math.min(40, (container.clientHeight - 60) / leaves));
  d3.tree().nodeSize([rowH, 200])(hier);
  hierLayout = hier;
  for(const d of hier.descendants())d.accent=window.EnfoldedInterface.resolve(d.data)['--accent'];

  root_g.append('g').selectAll('path')
    .data(hier.links()).join('path')
    .attr('class', 'link')
    .attr('d', d3.linkHorizontal().x(d => d.y).y(d => d.x));

  nodeG = root_g.append('g').selectAll('g')
    .data(hier.descendants()).join('g')
    .attr('class', 'node')
    .attr('transform', d => `translate(${d.y},${d.x})`)
    .on('click', (_, d) => selectNode(d.data));

  nodeG.append('circle').attr('class','node-marker')
    .attr('r',            d => LEVEL_R[d.data.level] || 7)
    .attr('fill',         d => d.accent)
    .attr('fill-opacity', 0.8)
    .attr('stroke',       d => d.accent)
    .attr('stroke-opacity', 0.5);

  // Affordance rings: places worth a detour — danger, corruption, unrest,
  // stabilization, accumulated causal pressure — carry a persistent colored
  // ring, so the map itself shows where the world has been lived in.
  // (Mirrors frontend/src/badges.js; parity is covered by the JS tests.)
  nodeG.filter(d => nodeMark(d.data) !== null)
    .append('circle')
    .attr('class',        'affordance-ring')
    .attr('r',            d => (LEVEL_R[d.data.level] || 7) + 4)
    .attr('fill',         'none')
    .attr('stroke',       d => d.accent)
    .attr('stroke-width', 1.2)
    .attr('stroke-opacity', 0.85)
    .attr('pointer-events', 'none');

  nodeG.append('text')
    .attr('dy',               d => d.children ? '-14px' : '0')
    .attr('dx',               d => d.children ? '0' : '14px')
    .attr('text-anchor',      d => d.children ? 'middle' : 'start')
    .attr('dominant-baseline',d => d.children ? 'auto' : 'middle')
    .text(d => displayName(d.data.name));
  // Keep the hover identity separate so selection can change the visible label.
  nodeG.append('title').text(d => d.data.name);

  fitView();
  // Non-linear entry: resume the player's last node, or drop a first-timer into
  // the middle of the world — not always the root. Centre the view on it.
  const entry = resolveEntryNode(worldRoot);
  selectNode(entry);
  if (entry.id !== worldRoot.id) centerOnNode(entry);
  renderPlayers();
  updatePresenceRings();
}

// ── The world's past, visible on arrival ───────────────────────────────────
// Backfill recent mutations into the event feed so a new arrival sees a
// world already in motion — who solved what, which agents passed through,
// where danger stirred — instead of an empty feed.
async function loadHistoryFeed(seed) {
  try {
    const res = await fetch(withKey(`/history?seed=${seed}`));
    if (!res.ok) return;
    const { mutations } = await res.json();
    // Oldest first, so the newest history line ends up nearest the live feed.
    for (const m of (mutations || []).slice(0, 12).reverse()) {
      pushFeed(`◦ ${describeMutation(m)}`, { cls: 'history-msg' });
    }
  } catch (_) { /* history is a garnish — never block the load on it */ }
}

function centerOnNode(nodeData, {immediate=false} = {}) {
  if (!hierLayout) return;
  const d = hierLayout.descendants().find(n => n.data.id === nodeData.id
                                           || n.data.name === nodeData.name);
  if (!d) return;
  const W = container.clientWidth, H = container.clientHeight, scale = 0.8;
  // The tree is laid out horizontally: a node sits at screen point (d.y, d.x).
  const view=immediate || REDUCED_MOTION ? svg.interrupt() : svg.transition().duration(600);
  view.call(
    zoom.transform,
    d3.zoomIdentity.translate(W / 2 - d.y * scale, H / 2 - d.x * scale).scale(scale),
  );
}

function fitView() {
  const b = root_g.node().getBBox();
  if (!b.width || !b.height) return;
  const W = container.clientWidth, H = container.clientHeight, pad = 60;
  const scale = Math.min((W - pad) / b.width, (H - pad) / b.height, 1);
  svg.call(zoom.transform, d3.zoomIdentity
    .translate((W - b.width * scale) / 2 - b.x * scale,
               (H - b.height * scale) / 2 - b.y * scale)
    .scale(scale));
}

let stopSensory = null;
function drawSigil(data) {
  const sigil = document.getElementById('node-sigil');
  if (!sigil) return;
  const source = document.getElementById('node-art-source');
  stopSensory?.();
  source.textContent = '';
  if (window.startSensory) {
    stopSensory = window.startSensory(sigil, data, {
      seed: worldParams.seed,
      onArtSource: caption => { source.textContent = caption; },
    });
  } else if (window.NodeArt) {
    try {
      window.NodeArt.drawNodeArt(sigil, worldParams.seed, data);
      if (sigil.getContext('2d')) source.textContent = window.ART_SOURCE.drawn;
    } catch (_) {}
  } else {
    // The art ships as a deferred ES module, so the initial entry selection
    // can beat it; redraw whatever is selected once it announces itself.
    window.addEventListener('nodeart-ready',
      () => { if (selected) drawSigil(selected); }, { once: true });
  }
}

// Counts every change of place, so a waiting jump can tell "still here"
// from "left and came back".
let placeMoves = 0;
function selectNode(data, { refresh = false, announce = true } = {}) {
  if (!selected || selected.name !== data.name) { placeMoves += 1; clearSealNotice(); }
  selected = data;
  // One resolution per selected place, reused for the page tokens and the marker.
  const tokens = window.EnfoldedInterface.resolve(data);
  window.EnfoldedInterface.apply(document.documentElement,data,tokens);
  document.getElementById('visual-cue').textContent=window.EnfoldedInterface.cue(data);

  root_g.selectAll('.node').classed('selected', d => d.data.id === data.id);
  root_g.selectAll('.node .node-marker')
    .attr('fill-opacity',   d => d.data.id === data.id ? 1.0 : 0.8)
    .attr('stroke-opacity', d => d.data.id === data.id ? 1.0 : 0.5);

  // The selected marker follows observed changes without rebuilding the map.
  const selectedMark = root_g.selectAll('.node').filter(d => d.data.id === data.id);
  selectedMark.select('.node-marker').attr('fill', tokens['--accent']).attr('stroke', tokens['--accent']);
  root_g.selectAll('.node text').text(d=>d.data.id===data.id ? 'You are here' : displayName(d.data.name));

  paintIdentity(data);
  // Display layer: the name as it reads, and the address (the server's
  // field) in its own row.
  document.getElementById('node-name').textContent  = displayName(data.name);
  document.getElementById('node-name').title        = data.name;
  const address = nodeAddress(data);
  document.getElementById('node-address').textContent = address ? `⌖ ${address}` : '';
  // `locked` is told as the state of the seal; the generated `has_puzzle`
  // flag is not shown, because the Puzzle tab is where a place asks its question.
  let propsHtml = Object.entries(data.properties || {}).filter(([key, value]) => key !== 'aspect' && key !== 'has_puzzle' && (value === null || typeof value !== 'object')).map(
    ([k, v]) => k === 'locked' ? ['seal', data.sealed === false ? 'open' : v ? 'sealed' : 'none'] : [String(k).replaceAll('_', ' '), String(v)]).map(
    ([k, v]) => `<div class="prop-row"><span class="prop-key">${escHtml(k)}</span><span class="prop-val">${escHtml(v)}</span></div>`
  ).join('');
  if (data.ripple_score > 0) {
    const bars = '▮'.repeat(Math.max(1, Math.round(data.ripple_score * 8)));
    propsHtml += `<div class="prop-row" title="accumulated causal pressure">` +
      `<span class="prop-key">causal pressure</span>` +
      `<span class="prop-val">${bars} ${data.ripple_score.toFixed(2)}</span></div>`;
  }
  document.getElementById('node-props').innerHTML = propsHtml;
  const parent=nodesByAddress[(address || '').slice(0,-1)];
  const horizon=worldParams.depth<11 && data.level!=='SubatomicParticle' && !data.children?.length;
  document.getElementById('navigation').context={node:data,parent,seed:worldParams.seed,jump:jumpTo,
    wrap:wrapAffordance(data,wrapInfo),cross:passage=>crossWrap(passage.direction),
    deepen:horizon?deepenSelected:null,view:'Living scene ↗',href:'/app'};
  document.getElementById('journal-link').href='/journal?seed='+worldParams.seed+'&node='+encodeURIComponent(data.name);

  // The node's own generative art: deterministic in (seed, name), shaped by
  // properties, marked by history (pressure, effects, activity etchings).
  drawSigil(data);

  refreshActPanel(data);
  if (!refresh) {
    clearSpeechResponse();
    document.getElementById('observe-rows').innerHTML = '';
    document.getElementById('puzzle-content').innerHTML = '';
    loadPresences(data.name);
    puzzleState = { attempt: 0, maxAttempts: 3, solved: false };
    if (observeES) { observeES.close(); observeES = null; }
    if(document.getElementById('btn-puzzle').classList.contains('active'))fetchPuzzle();

    // Remember where the player is so they resume here next session — locally for
    // this browser, and on the server so it follows them to other devices.
    localStorage.setItem(LAST_NODE_KEY, data.name);
    rememberAddress(localStorage, data.name, address);
    // A refusal that redirects to the sealing room is not a request to go
    // there: the server already answered, and the position stays outside.
    if (announce) {
      savePositionToServer(data.name);
      wsSend({ type: 'move', node: data.name });
    }
  }

  // If the ambience is on, the new place hums its own tone.
  if (window._nwAmbience && window._nwAmbience.enabled) {
    window._nwAmbience.setNode(worldParams.seed, data);
  }
}

// ── Ambient sound ───────────────────────────────────────────────────────────
// Each scale's sampled musical form, directed by the node's served senses
// (static/score.js) — the audible face of the scene. On by default, as in
// the scene client, and sharing its saved preference: browsers require a
// gesture before audio, so the first click or keypress starts the score.
// Only an explicit pause opts out, and that choice survives reloads.
const SOUND_KEY = 'nw_sound_preference';
function soundPreferred() {
  try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch (_) { return true; }
}
function rememberSound(on) {
  try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch (_) { /* unavailable storage */ }
}
function showSoundState(on) {
  const btn = document.getElementById('btn-sound');
  btn.textContent = on ? 'Pause score' : 'Listen to this world';
  btn.setAttribute('aria-pressed', String(on));
}
function startSound() {
  if (!window.NodeSound || !selected) return false;
  if (!window._nwAmbience) window._nwAmbience = new window.NodeSound.NodeAmbience();
  window._nwAmbience.enable(worldParams.seed, selected);
  showSoundState(window._nwAmbience.enabled);
  return window._nwAmbience.enabled;
}

function toggleSound() {
  if (!window.NodeSound) return;
  if (window._nwAmbience?.enabled) {
    window._nwAmbience.disable();
    rememberSound(false);
    showSoundState(false);
  } else if (startSound()) rememberSound(true);
}

// The gesture stays armed until a place is in hand and the score has started,
// so a click made while the world is still loading is not the one that counts.
function startPreferredSound() {
  if (!soundPreferred() || window._nwAmbience?.enabled || !startSound()) return;
  document.removeEventListener('pointerdown', startPreferredSound, true);
  document.removeEventListener('keydown', startPreferredSound, true);
}
if (soundPreferred()) {
  // The control names what a press will do: the score is about to play.
  showSoundState(true);
  document.addEventListener('pointerdown', startPreferredSound, true);
  document.addEventListener('keydown', startPreferredSound, true);
}

// Act has one shared, scale-native surface in both clients.
function refreshActPanel(data) { configureComposer(data); }

const refreshActNode = createNodeRefresher(async (seed, name) => {
  const response = await fetch(withKey(`/node?seed=${seed}&node_name=${encodeURIComponent(name)}`));
  if (!response.ok) throw new Error('Node read failed');
  return (await response.json()).node;
}, (current, seed, name) => {
  if (current && worldParams.seed === seed && selected?.name === name) {
    Object.assign(selected, current); // /node has no topology to replace.
    selectNode(selected, { refresh: true });
  }
});

// A solve may open a seal; only the gate says so. Read the room again and
// redraw it, or the parent whose passage names it.
async function refreshSeal(name) {
  try {
    const response = await fetch(withKey(`/node?seed=${worldParams.seed}&node_name=${encodeURIComponent(name)}`));
    if (!response.ok) return;
    const node = (await response.json()).node;
    const cached = Object.values(nodesByAddress).find(n => n.name === name);
    if (!node || !cached) return;
    Object.assign(cached, node); // /node has no topology to replace.
    if (selected && (selected === cached || selected.children?.includes(cached))) selectNode(selected, { refresh: true, announce: false });
  } catch (_) { /* The next world read carries the seal state. */ }
}

function refreshPendingAct(name, notice) {
  // Notifications refresh shared state, never the player's own response.
  return refreshActNode(worldParams.seed, name, notice)
    .catch(() => { /* A later reload recovers the committed result. */ });
}

// ── World chronicle ─────────────────────────────────────────────────────────
// The permanent record: everything every player and agent has done in this
// world, paginated backward in time and grouped into named eras. This is
// how a new arrival perceives the history they're building on.

let chronicleCursor = null;   // next_before id, null = start from newest
let chronicleLastEra = null;  // last era header rendered, to group across pages

async function loadChroniclePage(reset) {
  const box = document.getElementById('chronicle-entries');
  const meta = document.getElementById('chronicle-meta');
  if (reset) { box.innerHTML = ''; chronicleCursor = null; chronicleLastEra = null; }
  try {
    const cursor = chronicleCursor ? `&before=${chronicleCursor}` : '';
    const res = await fetch(withKey(
      `/chronicle?seed=${worldParams.seed}&limit=40${cursor}`));
    const data = await res.json();
    meta.textContent = `${data.total} recorded events` +
      (data.began ? ` since ${data.began.slice(0, 10)}` : '') +
      ` · now: ${data.era_now}`;
    for (const e of data.entries || []) {
      if (e.era && e.era !== chronicleLastEra) {
        chronicleLastEra = e.era;
        const h = document.createElement('div');
        h.style.cssText = 'font-size:.875rem;letter-spacing:2px;text-transform:uppercase;color:var(--muted);margin:10px 0 4px;border-bottom:1px solid var(--muted);padding-bottom:3px';
        h.textContent = e.era;
        box.appendChild(h);
      }
      const row = document.createElement('div');
      row.style.cssText = 'font-size:.875rem;color:var(--muted);line-height:1.5';
      const when = (e.at || '').slice(5, 16).replace(' ', ' · ');
      row.textContent = `${when}  ${describeChronicleEntry(e)}`;
      box.appendChild(row);
    }
    chronicleCursor = data.next_before;
    document.getElementById('chronicle-older').style.display =
      chronicleCursor ? '' : 'none';
    if (!data.entries || (!data.entries.length && reset)) {
      const empty = document.createElement('div');
      empty.style.cssText = 'font-size:.875rem;color:var(--muted)';
      empty.textContent = 'Nothing has happened here yet. You would be first.';
      box.appendChild(empty);
    }
  } catch (e) {
    meta.textContent = 'The chronicle is unreadable right now.';
  }
}

function openChronicle() {
  document.getElementById('chronicle-modal').classList.add('visible');
  document.getElementById('chronicle-close').focus();
  loadChroniclePage(true);
}
function closeChronicle(){document.getElementById('chronicle-modal').classList.remove('visible');document.getElementById('btn-chronicle').focus();}

// ── Wayback (ADR-011) ─────────────────────────────────────────────────────
// A node-local event step is the exact cursor: 0 is birth, N is immediately
// after its Nth recorded interaction. Each selected state is fed to the SAME
// art and sound functions as the present. Viewing leaves no trace.

const waybackReducedMotion = window.matchMedia
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let waybackSnapshot = null;
let waybackController = null;
let waybackPlaying = false;
let waybackTimer = null;
let waybackScrubTimer = null;
let waybackListening = false;
let waybackReturnFocus = null;

function _waybackHistoricalNode() {
  return waybackSnapshot && selected
    ? EnfoldedClient.waybackNode(selected, waybackSnapshot.node)
    : null;
}

function _scheduleWayback() {
  clearTimeout(waybackTimer);
  waybackTimer = null;
  if (!waybackPlaying || !waybackSnapshot || waybackReducedMotion) return;
  const { step, total } = waybackSnapshot.timeline;
  if (!total) { waybackPlaying = false; return; }
  waybackTimer = setTimeout(
    () => loadWaybackStep(step >= total ? 0 : step + 1), 850);
}

function _resetWaybackView() {
  waybackSnapshot = null;
  const canvas = document.getElementById('wayback-preview');
  canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
  canvas.removeAttribute('aria-label');
  document.getElementById('wayback-art-source').textContent = '';
  document.getElementById('wayback-title').textContent = selected
    ? `Wayback · ${displayName(selected.name)}` : 'Wayback';
  document.getElementById('wayback-meta').textContent = '';
  document.getElementById('wayback-lens').textContent =
    "the node as it was, seen with today's eyes";
  document.getElementById('wayback-moment').textContent =
    'Opening the remembered fold…';
  document.getElementById('wayback-properties').replaceChildren();
  const range = document.getElementById('wayback-range');
  range.max = '0';
  range.value = '0';
  range.disabled = true;
  document.getElementById('wayback-play').disabled = true;
  document.getElementById('wayback-listen').disabled = true;
}

let stopWaybackSensory = null;
function renderWayback(data) {
  waybackSnapshot = data;
  const historical = _waybackHistoricalNode();
  const timeline = data.timeline;
  const canvas = document.getElementById('wayback-preview');
  const source = document.getElementById('wayback-art-source');
  stopWaybackSensory?.();
  source.textContent = '';
  stopWaybackSensory = window.startSensory?.(canvas, historical, {
    seed: worldParams.seed,
    onArtSource: caption => { source.textContent = caption; },
  });
  canvas.setAttribute('aria-label',
    `${displayName(historical.name)} at ${timeline.step === 0 ? 'birth' :
      timeline.present ? 'present' : `trace ${timeline.step}`}`);

  document.getElementById('wayback-title').textContent =
    `Wayback · ${displayName(historical.name)}`;
  const witness = timeline.first_witness?.at
    ? `first witnessed ${timeline.first_witness.at.slice(0, 10)}`
    : 'not yet witnessed';
  const stepLabel = timeline.step === 0 ? 'birth'
    : timeline.present ? 'present' : `trace ${timeline.step} of ${timeline.total}`;
  document.getElementById('wayback-meta').textContent = `${witness} · ${stepLabel}`;
  document.getElementById('wayback-lens').textContent = data.lens;
  document.getElementById('wayback-moment').textContent =
    EnfoldedClient.waybackMomentLine(timeline);

  const range = document.getElementById('wayback-range');
  range.max = String(timeline.total);
  range.value = String(timeline.step);
  range.disabled = timeline.total === 0;

  const rows = Object.entries(historical.properties || {}).map(([key, value]) =>
    `<div class="prop-row"><span class="prop-key">${escHtml(key.replace(/_/g, ' '))}</span>` +
    `<span class="prop-val">${escHtml(String(value))}</span></div>`);
  rows.push(`<div class="prop-row"><span class="prop-key">causal pressure</span>` +
    `<span class="prop-val">${historical.ripple_score.toFixed(2)}</span></div>`);
  rows.push(`<div class="prop-row"><span class="prop-key">recorded traces</span>` +
    `<span class="prop-val">${historical.activity}</span></div>`);
  document.getElementById('wayback-properties').innerHTML = rows.join('');

  if (waybackListening && window._nwAmbience?.enabled) {
    window._nwAmbience.setNode(worldParams.seed, historical);
  }
  document.getElementById('wayback-play').textContent =
    waybackPlaying ? 'pause' : 'play evolution';
  document.getElementById('wayback-play').disabled = timeline.total === 0;
  document.getElementById('wayback-listen').disabled = false;
  _scheduleWayback();
}

async function loadWaybackStep(at = null) {
  if (!selected) return;
  const requestedNode = selected.name;
  waybackController?.abort();
  const controller = new AbortController();
  waybackController = controller;
  const cursor = at === null ? '' : `&at=${at}`;
  try {
    const response = await fetch(withKey(
      `/wayback?seed=${worldParams.seed}&node_name=${encodeURIComponent(requestedNode)}${cursor}`),
    { signal: controller.signal });
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error || 'archive unavailable');
    if (controller !== waybackController
        || selected?.name !== requestedNode
        || !document.getElementById('wayback-modal').classList.contains('visible')) return;
    renderWayback(data);
  } catch (error) {
    if (error.name !== 'AbortError') {
      waybackPlaying = false;
      document.getElementById('wayback-play').textContent = 'play evolution';
      document.getElementById('wayback-moment').textContent =
        'The archive is unreadable right now.';
    }
  }
}

function queueWaybackStep(at) {
  if (!waybackSnapshot) return;
  clearTimeout(waybackScrubTimer);
  waybackController?.abort();
  waybackPlaying = false;
  document.getElementById('wayback-play').textContent = 'play evolution';
  waybackScrubTimer = setTimeout(() => loadWaybackStep(at), 150);
}

function openWayback() {
  if (!selected) return;
  waybackController?.abort();
  clearTimeout(waybackScrubTimer);
  waybackReturnFocus = document.activeElement;
  _resetWaybackView();
  document.getElementById('wayback-modal').classList.add('visible');
  document.getElementById('wayback-x').focus();
  loadWaybackStep(null);
}

function closeWayback() {
  stopWaybackSensory?.(); stopWaybackSensory = null;
  waybackController?.abort();
  clearTimeout(waybackTimer);
  clearTimeout(waybackScrubTimer);
  waybackPlaying = false;
  if (waybackListening && window._nwAmbience?.enabled && selected) {
    window._nwAmbience.setNode(worldParams.seed, selected);
  }
  waybackListening = false;
  waybackSnapshot = null;
  document.getElementById('wayback-listen').textContent = 'listen to this moment';
  document.getElementById('wayback-modal').classList.remove('visible');
  if (waybackReturnFocus?.isConnected) waybackReturnFocus.focus();
  waybackReturnFocus = null;
}

function handleWaybackKeydown(event) {
  const modal = document.getElementById('wayback-modal');
  if (!modal.classList.contains('visible')) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closeWayback();
    return;
  }
  if (event.key !== 'Tab') return;
  const focusable = [...document.getElementById('wayback-dialog').querySelectorAll(
    'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter(element => element.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function toggleWaybackPlay() {
  if (waybackReducedMotion || !waybackSnapshot) return;
  waybackPlaying = !waybackPlaying;
  document.getElementById('wayback-play').textContent =
    waybackPlaying ? 'pause' : 'play evolution';
  if (waybackPlaying && waybackSnapshot.timeline.present) loadWaybackStep(0);
  else _scheduleWayback();
}

function toggleWaybackListen() {
  const historical = _waybackHistoricalNode();
  if (!historical || !window.NodeSound) return;
  if (waybackListening) {
    waybackListening = false;
    if (window._nwAmbience?.enabled && selected) {
      window._nwAmbience.setNode(worldParams.seed, selected);
    }
    document.getElementById('wayback-listen').textContent = 'listen to this moment';
    return;
  }
  if (!window._nwAmbience) window._nwAmbience = new window.NodeSound.NodeAmbience();
  const ambience = window._nwAmbience;
  if (ambience.enabled) ambience.setNode(worldParams.seed, historical);
  else ambience.enable(worldParams.seed, historical);
  waybackListening = true;
  document.getElementById('wayback-listen').textContent = 'return to present sound';
  document.getElementById('btn-sound').textContent = 'Pause score';
  document.getElementById('btn-sound').setAttribute('aria-pressed', 'true');
}

// ── Addressable presences ───────────────────────────────────────────────────
// Agents whose traces sit in the selected node's history can be spoken to —
// "the Tessera who passed through here" — via /agent/voice, which grounds
// the reply in that agent's own persisted memory of this world.

let speakTarget = null;  // null = the node itself; otherwise an agent name

function clearSpeechResponse() {
  const box = document.getElementById('speak-response');
  box.replaceChildren();
  box.className = 'response-box';
  if (statusSource === 'speech') setStatus('Ready');
}

function _setSpeakTarget(name) {
  if (name !== speakTarget) clearSpeechResponse();
  speakTarget = name;
  document.querySelectorAll('#speak-presences .presence-btn').forEach(btn => {
    const active = btn.dataset.target === (name || '');
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  document.getElementById('btn-do-speak').textContent =
    name ? `Speak to ${name}` : 'Speak to this place';
}

async function loadPresences(nodeName) {
  const el = document.getElementById('speak-presences');
  el.innerHTML = '';
  speakTarget = null;
  document.getElementById('btn-do-speak').textContent = 'Speak to this place';
  try {
    const res = await fetch(withKey(
      `/history?seed=${worldParams.seed}&node_name=${encodeURIComponent(nodeName)}`));
    if (!res.ok) return;
    const { mutations } = await res.json();
    const seen = new Map();
    for (const m of mutations || []) {
      const a = m.data && m.data.agent;
      if (a && !seen.has(a)) seen.set(a, (m.data && m.data.persona) || '');
    }
    if (!seen.size) return;
    const mk = (label, target) => {
      const btn = document.createElement('button');
      btn.className = 'presence-btn' + (target ? '' : ' active');
      btn.dataset.target = target || '';
      btn.setAttribute('aria-pressed', String(!target));
      btn.textContent = label;
      btn.addEventListener('click', () => _setSpeakTarget(target));
      el.appendChild(btn);
    };
    mk('This place', null);
    let shown = 0;
    for (const [name, persona] of seen) {
      if (shown++ >= 4) break;
      mk(persona ? `${name} · ${persona}` : name, name);
    }
  } catch (_) { /* presences are a garnish */ }
}

async function speak() {
  if (!selected) { needPlace(); return; }
  const message = document.getElementById('message').value.trim();
  if (!message) return;
  const box = document.getElementById('speak-response');
  const waiting = document.createTextNode('…');
  box.replaceChildren(waiting);
  box.className = 'response-box dim';
  setStatus('Awaiting response…', 'speech');
  const addressingAgent = !!speakTarget;
  // The shared rule keeps a raw refusal or server error out of the place's
  // voice; it never rejects.
  const heard = await hearSpeech(url => fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(addressingAgent
      ? { agent_name: speakTarget, node_name: selected.name, message,
          seed: worldParams.seed }
      : { node_name: selected.name, message,
          seed: worldParams.seed, player_name: playerName }),
  }), withKey(addressingAgent ? '/agent/voice' : '/speak'), !!betaKey());
  // Changing place or addressee, or sending again, replaces the waiting line.
  if (waiting.parentNode !== box) return;
  const line = document.createElement('span');
  line.textContent = heard.line;
  if (heard.disclosure) {
    const label = document.createElement('p');
    label.className = 'metadata';
    label.textContent = heard.disclosure;
    box.replaceChildren(label, line);
  } else {
    box.replaceChildren(line);
  }
  box.className   = heard.kind === 'reply' ? 'response-box' : 'response-box error';
  // The server's own lines (a reply, the pace line, a refused message) stay
  // in the box; a line about the request itself also takes the status bar.
  setStatus(heard.kind === 'reply' || heard.kind === 'server' ? 'Ready' : heard.line, 'speech');
}

function observe() {
  if (!selected) { needPlace(); return; }
  if (observeES) { observeES.close(); observeES = null; }

  document.getElementById('observe-rows').innerHTML = '';
  const { seed, depth } = worldParams;
  const url = `/observe?seed=${seed}&depth=${depth}&node_name=${encodeURIComponent(selected.name)}`;

  setStatus('A traveler is walking…');
  observeES = new EventSource(withKey(url));

  observeES.onmessage = e => {
    const d = JSON.parse(e.data);
    if (d.busy) {
      // Another watcher's walk holds the one Observer presence; nothing
      // walked for this request.
      setStatus('The Observer is already walking. Try again in a moment.');
      observeES.close();
      observeES = null;
      return;
    }
    if (d.done) {
      setStatus(`Observer visited ${d.nodes_visited} node(s).`);
      observeES.close();
      observeES = null;
      return;
    }
    appendObserveRow(d);
  };
  observeES.onerror = () => {
    setStatus('Observe stream ended.');
    observeES.close();
    observeES = null;
  };
}

function appendObserveRow({ node, level, kind, strength }) {
  const color = 'var(--accent)';
  // Shared display-layer row: the observer's table speaks display names
  // like every other narration surface (clientlogic.observationRow).
  const obs = observationRow({ node, kind, strength });
  const row = document.createElement('div');
  row.className = 'obs-row';
  row.innerHTML = `
    <span class="obs-name"  style="color:${color}" title="${escHtml(node)}">${escHtml(obs.name)}</span>
    <span class="obs-event">${escHtml(obs.event)}</span>
    <span class="bar-track"><span class="bar-fill" style="width:${obs.pct}%;background:${color}"></span></span>
    <span class="obs-strength">${strength.toFixed(2)}</span>`;
  const log = document.getElementById('observe-rows');
  log.appendChild(row);
  log.scrollTop = log.scrollHeight;
}

let puzzleRequest = 0;
async function fetchPuzzle() {
  if (!selected) { needPlace(); return; }
  const { seed, depth } = worldParams;
  const nodeName=selected.name, request=++puzzleRequest;
  const current=()=>request===puzzleRequest && selected?.name===nodeName;
  const url = `/puzzle?seed=${seed}&depth=${depth}&node_name=${encodeURIComponent(nodeName)}`;
  puzzleState.nodeName=nodeName;
  document.getElementById('puzzle-content').textContent='Listening for the question…';
  setStatus('Searching for puzzle…');
  try {
    const res  = await fetch(withKey(url));
    const data = await res.json();
    if(!current())return;
    if(!res.ok || data.error)throw Object.assign(new Error(data.error || 'The question could not be reached. Try again.'),{status:res.status});
    if (!data.found) {
      document.getElementById('puzzle-content').innerHTML =
        '<div style="color:var(--muted);font-size:.875rem;margin-top:8px">No puzzle found in this subtree.</div>';
      setStatus('Ready');
      return;
    }
    puzzleState = { nodeName, attempt: data.attempt ?? 0, maxAttempts: data.max_attempts, solved: !!data.solved,
                    name: data.name, kind: data.kind };
    renderPuzzle(data);
    setStatus('Ready');
  } catch (e) {
    if(!current())return;
    const content=document.getElementById('puzzle-content');
    const message=document.createElement('p');message.textContent=e.status ? e.message : 'The question could not be reached. Try again.';
    content.replaceChildren(message);
    const retry=document.createElement('button');retry.textContent='Retry question';retry.onclick=fetchPuzzle;
    content.append(retry);setStatus('The question could not be reached.');
  }
}

function _diffStars(n) {
  // 1..4 filled stars; difficulty is a per-node property, not a scale ramp.
  const d = Math.max(1, Math.min(4, n || 2));
  return '★'.repeat(d) + '☆'.repeat(4 - d);
}

function renderPuzzle(data) {
  const diffLabels = { 1: 'gentle', 2: 'moderate', 3: 'tricky', 4: 'hard' };
  const diff = data.difficulty || 2;
  // Nested progress: a Galaxy completes over its systems, a Region over
  // its rooms — show how much of what this place enfolds is resolved.
  const c = data.constellation;
  const constellationHtml = c
    ? `<div class="attempt-info" style="color:var(--muted)">` +
      (c.complete
        ? `✦ constellation complete — all ${c.total} ${escHtml(c.of)} resolved`
        : `constellation: ${c.solved} of ${c.total} ${escHtml(c.of)} resolved`) +
      `</div>`
    : '';
  const remaining=Math.max(0,puzzleState.maxAttempts-puzzleState.attempt);
  const closed=puzzleState.solved || remaining===0;
  document.getElementById('puzzle-content').innerHTML = `
    <div class="puzzle-kind">${escHtml(data.kind.replace(/_/g, ' '))}
      <span class="puzzle-diff" title="difficulty: ${diffLabels[diff]}">${_diffStars(diff)}</span>
    </div>
    <div class="puzzle-name">${escHtml(data.name)}</div>
    ${constellationHtml}
    ${data.solved ? '<div class="attempt-info" id="puzzle-solved-line">This question is answered. It asked:</div>' : ''}
    <div class="puzzle-prompt"${data.solved ? ' style="color:var(--muted)"' : ''}>${escHtml(data.prompt)}</div>
    <details id="question-evidence" data-epoch="${escHtml(String(data.epoch))}"><summary>Conditions when this question opened</summary><p class="quiet">The world may have changed since. This question still uses these conditions.</p><div id="question-evidence-rows"></div></details>
    <div class="attempt-info" id="attempt-info">
      ${data.solved ? '' : `${remaining} attempt${remaining !== 1 ? 's' : ''} remaining`}
    </div>
    <input class="puzzle-input" id="puzzle-answer" ${closed ? 'disabled' : ''}${data.solved ? ' hidden' : ''} type="text" placeholder="Your answer…" autocomplete="off">
    <button id="puzzle-submit" ${closed ? 'disabled' : ''}${data.solved ? ' hidden' : ''}>Submit</button>
    <div class="puzzle-result" id="puzzle-result" role="status">${data.solved ? 'Solved'+(data.solver ? ' by '+escHtml(data.solver) : '')+'.' : closed ? 'No attempts remain for this question.' : ''}</div>
    <div class="puzzle-hint"   id="puzzle-hint"></div>`;
  document.getElementById('puzzle-answer').addEventListener('keydown', e => {
    if (e.key === 'Enter') submitAnswer();
  });
  document.getElementById('puzzle-submit').addEventListener('click', submitAnswer);
  // The conditions this question opened with, read when first unfolded and
  // shown here, so no page is opened with the reader's key in its address.
  const evidence = document.getElementById('question-evidence'), place = selected.name;
  evidence.addEventListener('toggle', async () => {
    const rows = document.getElementById('question-evidence-rows');
    if (!evidence.open || evidence.dataset.read) return;
    evidence.dataset.read = '1'; rows.textContent = 'Reading…';
    try {
      const response = await fetch(withKey('/puzzle/evidence?format=json&seed=' + worldParams.seed + '&epoch=' + data.epoch + '&node_name=' + encodeURIComponent(place)));
      if (!response.ok) throw new Error('unread');
      const found = (await response.json()).conditions || [];
      const shown = row => `<strong>${escHtml(displayName(row.node))}</strong>` +
        Object.entries(row.properties || {}).filter(([key, value]) => key !== 'aspect' && (value === null || typeof value !== 'object')).map(([key, value]) =>
          `<div class="prop-row"><span class="prop-key">${escHtml(key.replace(/_/g, ' '))}</span><span class="prop-val">${escHtml(String(value))}</span></div>`).join('');
      // This place and the one that holds it come first; the wider lineage folds away.
      rows.innerHTML = found.slice(0, 2).map(shown).join('') + (found.length > 2
        ? `<details><summary>Farther out (${found.length - 2} places)</summary>${found.slice(2).map(shown).join('')}</details>` : '');
    } catch (_) {
      delete evidence.dataset.read;
      rows.textContent = 'These conditions could not be read. Close and open this again to retry.';
    }
  });
  if(document.getElementById('btn-puzzle').classList.contains('active'))document.getElementById('puzzle-answer').focus();
}

async function submitAnswer() {
  if (puzzleState.solved || puzzleState.busy || puzzleState.attempt>=puzzleState.maxAttempts) return;
  const answer = (document.getElementById('puzzle-answer')?.value || '').trim();
  if (!answer) return;

  const { seed, depth } = worldParams;
  const state=puzzleState,nodeName=selected.name;
  state.busy=true;document.getElementById('puzzle-submit').disabled=true;
  try {
    const res  = await fetch(withKey('/puzzle/attempt'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seed, depth,
                             node_name: nodeName, answer, puzzle_name: state.name,
                             player_name: playerName }),
    });
    const data = await res.json();
    if(puzzleState!==state || selected?.name!==nodeName)return;
    const resultEl = document.getElementById('puzzle-result');
    const hintEl   = document.getElementById('puzzle-hint');
    const infoEl   = document.getElementById('attempt-info');

    if (!res.ok || data.error) { resultEl.textContent = data.error || 'Reopen this question.'; return; }

    // Attempts pool across the whole room (co-op), so the server's count is
    // the truth — a local counter drifts the moment anyone else guesses.
    puzzleState.attempt     = data.attempt ?? (puzzleState.attempt + 1);
    puzzleState.maxAttempts = data.max_attempts ?? puzzleState.maxAttempts;

    if (data.correct) {
      puzzleState.solved = true;
      resultEl.textContent = 'Correct.';
      resultEl.className   = 'puzzle-result correct';
      hintEl.textContent   = '';
      // The same answered presentation a later visit reads: no count, a muted prompt.
      infoEl.textContent   = '';
      const prompt = document.querySelector('#puzzle-content .puzzle-prompt');
      if (prompt && !document.getElementById('puzzle-solved-line')) {
        const line = document.createElement('div');
        line.className = 'attempt-info'; line.id = 'puzzle-solved-line';
        line.textContent = 'This question is answered. It asked:';
        prompt.before(line); prompt.style.color = 'var(--muted)';
      }
      document.getElementById('puzzle-answer').hidden = true; document.getElementById('puzzle-submit').hidden = true;
      document.getElementById('puzzle-answer').disabled = true;
      // If this node was sealed, the solve IS the key: walk through the
      // now-open door (a harmless re-move anywhere else — the server
      // validates every move the same way).
      if (selected) { clearSealNotice(selected.name); wsSend({ type: 'move', node: selected.name }); }
    } else if (data.result === 'FAILED') {
      resultEl.textContent = 'The question keeps its answer.';
      resultEl.className   = 'puzzle-result failed';
      hintEl.textContent   = '';
      document.getElementById('puzzle-answer').disabled = true;
    } else {
      const remaining = Math.max(0, puzzleState.maxAttempts - puzzleState.attempt);
      resultEl.textContent = 'Wrong.';
      resultEl.className   = 'puzzle-result wrong';
      hintEl.textContent   = data.hint ? `Hint: ${data.hint}` : '';
      infoEl.textContent   = `${remaining} attempt${remaining !== 1 ? 's' : ''} remaining`;
    }
  } catch (e) {
    if(puzzleState===state && selected?.name===nodeName) {
      document.getElementById('puzzle-result').textContent='Your answer could not be heard. Try again.';
      setStatus('Your answer could not be heard. Try again.');
    }
  } finally {
    state.busy=false;
    if(puzzleState===state && selected?.name===nodeName)document.getElementById('puzzle-submit').disabled=state.solved || state.attempt>=state.maxAttempts;
    // Someone else answered while this attempt was on its way: read the question again.
    if(puzzleState===state && selected?.name===nodeName && state.owed && !state.solved){state.owed=false;fetchPuzzle();}
  }
}

let playerName  = localStorage.getItem('nw_player_name') || _inviteName || null;
let ws          = null;
let mySessionId = null;
let myParticipantId = null;
let personalBlocks = [];
let blockedIds = new Set();
let blockBusy = false;
let blockRevision = 0;
let players     = {};
let agents      = {};   // name → { node, persona } — the ambient cast, live

const PLAYER_COLOR = 'var(--accent)';
const AGENT_RING_COLOR = 'var(--attention)'; // Diamonds/solid rings: players; stars/dashed rings: inhabitants.
let eventFeed = [];

function applyBlocks(list) {
  blockRevision += 1;
  personalBlocks = list;
  blockedIds = new Set(list.map(b => b.id));
  for (const [sid, p] of Object.entries(players)) {
    if (blockedIds.has(p.participant_id)) delete players[sid];
  }
  for (const [name, a] of Object.entries(agents)) {
    if (blockedIds.has(a.participant_id)) delete agents[name];
  }
  eventFeed = EnfoldedClient.withoutBlockedLiveEvents(eventFeed, list);
  nodeG?.selectAll('.live-presence-flash')
    .filter(function () { return JSON.parse(this.dataset.participants || '[]').some(id => blockedIds.has(id)); })
    .interrupt().remove();
  renderFeed();
  renderPlayers();
  updatePresenceRings();
}

async function changeBlock(participant, blocked) {
  if (blockBusy) return;
  blockBusy = true;
  const status = document.getElementById('blocking-status');
  status.textContent = 'Saving your choice…';
  renderPlayers();
  renderFeed();
  const revision = blockRevision;
  try {
    const list = await EnfoldedClient.savePersonalBlock(withKey('/blocks'), participant, blocked);
    if (revision === blockRevision) applyBlocks(list);
    status.textContent = blockedIds.has(participant) ? 'Blocked. Their live chat and presence are hidden.' : 'Unblocked.';
  } catch (error) {
    status.textContent = error.message || 'Your block could not be saved. Try again.';
  } finally {
    blockBusy = false;
    renderPlayers();
    renderFeed();
  }
}

function replacePlayerRoster(roster) {
  players = {};
  for (const p of roster || []) {
    if (p.session_id !== mySessionId && !blockedIds.has(p.participant_id))
      players[p.session_id] = {...p, color: PLAYER_COLOR};
  }
}

function replaceAgentRoster(roster) {
  agents = {};
  for (const a of roster || []) {
    if (!blockedIds.has(a.participant_id)) agents[a.name] = a;
  }
}

// ── Travelers: jump-to-presence ─────────────────────────────────────────────
// The server sends every place's address (its path: "1121" lies under
// 1→1→2→1) beside its name, so the client can find any traveler's enclosing
// RENDERED ancestor, or deepen the view to reach them. It reads the address
// field; a name says nothing about position (ADR-041).
let nodesByAddress = {};

function indexAddresses(root) {
  nodesByAddress = {};
  (function walk(n) {
    const address = nodeAddress(n);
    if (address) nodesByAddress[address] = n;
    for (const c of n.children || []) walk(c);
  })(root);
}

function deepestVisibleAncestor(address) {
  if (!addressDepth(address)) return null;
  for (let i = address.length - 1; i >= 1; i--) {
    const hit = nodesByAddress[address.slice(0, i)];
    if (hit) return hit;
  }
  return null;
}

// A jump that has to wait (for an address, or for a deeper view) is dropped
// when the player has chosen another place, or another jump, by the time
// the wait ends: where they went since is where they stay, also when they
// have since come back to where they started.
let jumpSerial = 0;
async function jumpTo(nodeName, address) {
  if (!nodeName) return;
  const serial = ++jumpSerial;
  const moves = placeMoves;
  const movedOn = () => serial !== jumpSerial || placeMoves !== moves;
  let hit = findNodeByName(hierLayout && hierLayout.data, nodeName);
  if (!hit) {
    // A place named without its address (a frame or a caller that carried
    // only the name): ask the server where it stands. A name says nothing
    // about position.
    const destination = await destinationAddress(nodeName, address, readAddress);
    if (movedOn()) return;
    if (destination.status === 'retry') {
      // Not answered, so not refused: stay here and say so.
      pushFeed(placeUnreachedLine(nodeName));
      return;
    }
    address = destination.address;
    // Below the rendered horizon: the address length IS the needed depth.
    const needed = addressDepth(address);
    if (needed && needed > worldParams.depth) {
      document.getElementById('depth').value = Math.min(11, needed);
      pushFeed(`… deepening the view toward ${displayName(nodeName)}`);
      await loadWorld();
      if (movedOn()) return;
      hit = findNodeByName(hierLayout && hierLayout.data, nodeName);
    }
  }
  if (hit) {
    selectNode(hit);
    centerOnNode(hit);
  } else {
    const anc = deepestVisibleAncestor(address);
    if (anc) {
      selectNode(anc);
      centerOnNode(anc);
      pushFeed(`▼ ${displayName(nodeName)} lies enfolded beneath ${displayName(anc.name)}`);
    }
  }
}

// Cross the wrap: the landing is a real node, so the crossing is a jump to
// it (jumpTo deepens the view when the hinge lies below the rendered
// horizon). The first crossing in each direction speaks its authored line.
async function crossWrap(direction) {
  const passage = wrapAffordance(selected, wrapInfo);
  if (!passage || passage.direction !== direction || !passage.target) return;
  if (passage.line && firstWrapCrossing(direction)) {
    pushFeed(passage.line);
  }
  await jumpTo(passage.target, passage.targetAddress);
}

async function deepenSelected() {
  if (!selected || worldParams.depth >= 11) return;
  const target = selected.name;
  document.getElementById('depth').value = worldParams.depth + 1;
  pushFeed(`↓ looking within ${displayName(target)}`);
  await loadWorld();
  // renderTree resolves LAST_NODE_KEY, which selectNode wrote before the
  // reload, so the same node remains selected with its children now visible.
}

function showJoinModal() {
  document.getElementById('join-modal').classList.add('visible');
  setTimeout(() => document.getElementById('player-name-input').focus(), 50);
}

function hideJoinModal() {
  document.getElementById('join-modal').classList.remove('visible');
}

function joinModal() {
  const input = document.getElementById('player-name-input').value.trim();
  if (!input) return;
  playerName = input;
  localStorage.setItem('nw_player_name', playerName);
  hideJoinModal();
  loadWorld();
}

let wsAttempts = 0;
let wsRetryTimer = null;
// One keepalive for the life of the page. arm() replaces its interval, so a
// reconnect cannot stack timers; stop() runs on every close.
const wsKeepalive = createSocketKeepalive(socket => {
  socket.send(JSON.stringify({ type: "ping" }));
});

function wsConnect(seed) {
  if (ws) { ws.onclose = null; ws.close(); ws = null; }  // intentional close: no retry
  clearTimeout(wsRetryTimer);
  wsKeepalive.stop();
  players  = {};
  colorIdx = 0;
  renderPlayers();
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url   = withKey(`${proto}//${window.location.host}/ws?seed=${seed}&name=${encodeURIComponent(playerName)}`);
  try { ws = new WebSocket(url); } catch (_) { return; }
  // Announce our current position on (re)connect so others see us where we
  // actually are — including the initial drop-in / resume node.
  ws.onopen    = () => {
    wsAttempts = 0;
    wsKeepalive.arm(ws);
    if (selected) wsSend({ type: 'move', node: selected.name });
  };
  ws.onmessage = e => { try { handleWsMsg(JSON.parse(e.data)); } catch (_) {} };
  // Unintentional drop (server deploy, flaky network): reconnect with
  // exponential backoff + jitter, resetting on success.
  ws.onclose   = async () => {
    wsKeepalive.stop();
    ws = null;
    if (globalThis.EnfoldedParticipation) {
      await globalThis.EnfoldedParticipation.recheck();
      if (ws) return;
    }
    wsAttempts += 1;
    const backoff = Math.min(30000, 1000 * 2 ** Math.min(wsAttempts - 1, 5));
    wsRetryTimer = setTimeout(() => wsConnect(seed),
                              backoff * (0.75 + Math.random() * 0.5));
  };
  ws.onerror   = () => {};
}

function wsSend(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}


function handleWsMsg(msg) {
  switch (msg.type) {
    case 'welcome': {
      const viewer = msg.participant_id || null;
      eventFeed = EnfoldedClient.liveEventsAfterWelcome(eventFeed, myParticipantId, viewer);
      if (myParticipantId && viewer && myParticipantId !== viewer) {
        nodeG?.selectAll('.live-presence-flash').interrupt().remove();
      }
      mySessionId = msg.session_id;
      myParticipantId = viewer;
      reporting.setViewer(viewer);
      reporting.load();
      applyBlocks(msg.blocks || []);
      replacePlayerRoster(msg.players);
      replaceAgentRoster(msg.agents);
      renderPlayers();
      updatePresenceRings();
      break;
    }
    case 'blocks_changed':
      applyBlocks(msg.blocks || []);
      replacePlayerRoster(msg.players);
      replaceAgentRoster(msg.agents);
      renderPlayers();
      updatePresenceRings();
      break;
    case 'agent_enter':
      if (blockedIds.has(msg.participant_id)) break;
      agents[msg.name] = { ...msg, node: '' };
      renderPlayers();
      break;
    case 'agent_move':
      if (blockedIds.has(msg.participant_id)) break;
      agents[msg.name] = {...(agents[msg.name] || {}), ...msg};
      renderPlayers();
      updatePresenceRings();
      break;
    case 'agent_leave':
      if (agents[msg.name]) {
        delete agents[msg.name];
        renderPlayers();
        updatePresenceRings();
      }
      break;
    case 'move_denied':
      if (msg.reason === 'sealed') {
        // A refusal for a place the player has since left says nothing here.
        if (!selected || selected.name !== msg.node) break;
        // Position stays outside; SELECTION stays on the sealed node so
        // its puzzle panel is attemptable — the key is spoken from the
        // threshold, and solving re-sends the move (the way opens). A jump
        // can target anything beneath a seal: the room whose puzzle opens it
        // is selected in its place, without asking the server again.
        const room = msg.sealed_by || msg.node;
        if (room !== selected.name) {
          const threshold = findNodeByName(hierLayout && hierLayout.data, room);
          if (threshold) { selectNode(threshold, { announce: false }); centerOnNode(threshold); }
        }
        showSealNotice(room, msg.keeper);
        pushFeed(`▦ ${escHtml(displayName(room))} is sealed — its key is written in ` +
                 `${escHtml(msg.keeper ? displayName(msg.keeper) : 'the scale above')}`);
        if (msg.prompt) pushFeed(`   ${escHtml(msg.prompt)}`);
      } else {
        pushFeed(`✕ no way to ${escHtml(displayName(msg.node))} — ${escHtml(msg.reason)}`);
      }
      break;
    case 'player_join':
      if (msg.session_id !== mySessionId && !blockedIds.has(msg.participant_id)) {
        players[msg.session_id] = { ...msg, node: msg.node || '', color: PLAYER_COLOR };
        pushFeed(`${msg.name} joined`, {liveParticipant: msg.participant_id});
        renderPlayers();
        updatePresenceRings();
      }
      break;
    case 'player_leave':
      if (players[msg.session_id]) {
        pushFeed(`${players[msg.session_id].name} left`, {liveParticipant: players[msg.session_id].participant_id});
        delete players[msg.session_id];
        renderPlayers();
        updatePresenceRings();
      }
      break;
    case 'player_move':
      if (msg.session_id !== mySessionId && !blockedIds.has(msg.participant_id)) {
        players[msg.session_id] = {...msg, color: PLAYER_COLOR};
        renderPlayers();
        updatePresenceRings();
      }
      break;
    case 'puzzle_solved': {
      clearSealNotice(msg.node);
      refreshSeal(msg.node);
      // Someone else answered the question this player has open: read it
      // again, so it is not left looking answerable. The seal is read apart.
      // A notice that arrives while the player's own attempt is in flight is
      // owed a read when that attempt ends.
      if (selected && selected.name === msg.node && puzzleState.nodeName === msg.node && !puzzleState.solved) {
        if (puzzleState.busy) puzzleState.owed = true; else fetchPuzzle();
      }
      const others = (msg.contributors || []).filter(c => c !== msg.solver);
      const credit = others.length ? ` (with ${others.join(', ')})` : '';
      const by = msg.solver ? ` by ${msg.solver}${credit}` : '';
      if (msg.entangled_with) {
        // Locality failed: this node resolved because its twin did.
        pushFeed(`⇄ ${displayName(msg.node)} resolves — entangled with ${displayName(msg.entangled_with)}`);
        flashNode(msg.node, 1.0);
      } else {
        pushFeed(`Puzzle solved: ${msg.puzzle} @ ${displayName(msg.node)}${by}`);
      }
      break;
    }
    case 'agent_done':
      if (!blockedIds.has(msg.participant_id)) pushFeed(`A traveler visited ${msg.nodes_visited} places from ${displayName(msg.node)}`, {liveParticipant: msg.participant_id});
      break;
    case 'chat': {
      if (blockedIds.has(msg.participant_id)) break;
      const nameHtml = `<span class="chat-name">${escHtml(msg.name)}</span>`;
      pushFeed(`${nameHtml} ${escHtml(msg.text)}`, { cls: 'chat-msg', html: true, liveParticipant: msg.participant_id, chatName: msg.name, evidenceRef: msg.evidence_ref });
      break;
    }
    case 'chat_declined': {
      // Moderation hold or decline (sender-only): the message reached
      // nobody and was stored nowhere — surface the world's line so it
      // doesn't just silently vanish, and give the player's own words back
      // to an empty input so they can resend or revise them.
      pushFeed(`✕ ${escHtml(msg.text)}`);
      const input = document.getElementById('chat-input');
      const line = chatDraft.declined(msg);
      if (input) {
        const next = restoreChatInput(input.value, line);
        if (next !== input.value) input.value = next;
      }
      break;
    }
    case 'causal_event': {
      const line = causalNoticeLine(msg);
      if (line) pushFeed(line);
      flashNode(msg.node, msg.strength);
      break;
    }
    case 'intervention_changed':
      pushFeed(msg.flavor || 'A new arrangement arrives.');
      globalThis.EnfoldedInterventions?.announce(msg);
      if (selected?.name === msg.node) refreshPendingAct(msg.node, msg);
      break;
    case 'scale_act': {
      pushFeed(`✦ ${scaleActLine(msg)}`);
      flashNode(msg.node, 0.8);
      if (selected?.name === msg.node) refreshPendingAct(msg.node, msg);
      break;
    }
    case 'constellation_complete':
      pushFeed(`✦✦ CONSTELLATION — every one of ${escHtml(displayName(msg.node))}'s ` +
               `${msg.children} ${escHtml(msg.of || 'children')} is resolved` +
               (msg.by ? ` (completed by ${escHtml(msg.by)})` : ''));
      flashNode(msg.node, 1.0);
      break;
    case 'agent_encounter':
      if ((msg.participant_ids || []).some(id => blockedIds.has(id))) break;
      pushFeed(`⚡ ${escHtml(msg.agent1)} meets ${escHtml(msg.agent2)} @ ${escHtml(displayName(msg.node))}`, {liveParticipants: msg.participant_ids});
      flashNode(msg.node, 0.9, msg.participant_ids);
      break;
    case 'agent_talk':
      // Two wanderers in conversation — the world telling its own story.
      for (const l of msg.lines || []) {
        if (l.speaker) {
          if (blockedIds.has(l.participant_id)) continue;
          pushFeed(`<span class="chat-name">${escHtml(l.speaker)}</span> ${escHtml(l.line)}`,
                   { cls: 'chat-msg', html: true, liveParticipant: l.participant_id, chatName: l.speaker, evidenceRef: l.evidence_ref });
        } else if (!(msg.participant_ids || []).some(id => blockedIds.has(id))) {
          pushFeed(escHtml(l.line), {liveParticipants: msg.participant_ids});
        }
      }
      break;
  }
}

function flashNode(nodeName, strength, liveParticipants = []) {
  if (!nodeG || REDUCED_MOTION) return;
  const target = nodeG.filter(d => d.data.name === nodeName);
  if (target.empty()) return;
  const datum   = target.datum();
  const baseR   = LEVEL_R[datum.data.level] || 7;
  const color = window.EnfoldedInterface.resolve(datum.data)['--accent'];
  const peakR   = baseR + Math.round(strength * 28);
  target.append('circle')
    .attr('class', liveParticipants.length ? 'live-presence-flash' : null)
    .attr('data-participants', liveParticipants.length ? JSON.stringify(liveParticipants) : null)
    .attr('r',              baseR)
    .attr('fill',           'none')
    .attr('stroke',         color)
    .attr('stroke-opacity', Math.min(strength + 0.2, 1))
    .attr('stroke-width',   2)
    .attr('pointer-events', 'none')
    .transition().duration(1400).ease(d3.easeCubicOut)
    .attr('r',              peakR)
    .attr('stroke-opacity', 0)
    .remove();
}

function renderPlayers() {
  const el     = document.getElementById('players-list');
  document.getElementById('blocking-controls').hidden = !myParticipantId;
  const blocked = document.getElementById('blocked-travelers');
  blocked.hidden = !personalBlocks.length;
  blocked.querySelector('summary').textContent = `Blocked travelers (${personalBlocks.length})`;
  document.getElementById('blocked-list').innerHTML = personalBlocks.map(b =>
    `<div class="traveler-controls"><span>${escHtml(b.name)}</span><button data-unblock="${escHtml(b.id)}" aria-label="Unblock ${escHtml(b.name)}"${blockBusy ? ' disabled' : ''}>Unblock</button></div>`).join('');
  const humans = Object.values(players);
  const cast   = Object.entries(agents);
  if (!humans.length && !cast.length) {
    el.innerHTML = '<div style="color:var(--muted);font-size:.875rem">No one is walking right now. Travelers pass through every few minutes. Where one has left a trace, you can address them from Speak.</div>';
    return;
  }
  // Every row is a door: click a traveler to go where they are (below the
  // horizon, the view deepens to reach them).
  const rows = [];
  for (const p of humans) {
    rows.push(
      `<div class="traveler-controls"><button class="player-row traveler-row" data-node="${escHtml(p.node || '')}" data-address="${escHtml(p.address || '')}"${p.node ? '' : ' disabled'} ` +
      `title="go to ${escHtml(p.name)}">` +
      `<span class="player-dot" style="color:${p.color}" aria-label="Player">◆</span>` +
      `<span class="player-name">${escHtml(p.name)}</span>` +
      `<span class="player-node" title="${escHtml(p.node || '')}">${escHtml(p.node ? displayName(p.node) : '—')}</span>` +
      `</button>` + (myParticipantId && p.participant_id && p.participant_id !== myParticipantId ? `<button data-block="${escHtml(p.participant_id)}" aria-label="Block ${escHtml(p.name)}"${blockBusy ? ' disabled' : ''}>Block</button>${reportButton(p.participant_id, null, p.name)}` : '') + `</div>`);
  }
  for (const [name, a] of cast) {
    rows.push(
      `<div class="traveler-controls"><button class="player-row traveler-row" data-node="${escHtml(a.node || '')}" data-address="${escHtml(a.address || '')}"${a.node ? '' : ' disabled'} ` +
      `title="follow ${escHtml(name)}">` +
      `<span class="player-dot" style="color:${AGENT_RING_COLOR}" aria-label="Inhabitant">✦</span>` +
      `<span class="player-name">${escHtml(name)}` +
      (a.persona ? ` <span style="color:var(--muted)">· ${escHtml(a.persona)}</span>` : '') +
      `</span>` +
      `<span class="player-node" title="${escHtml(a.node || '')}">${escHtml(a.node ? displayName(a.node) : '…arriving')}</span>` +
      `</button>` + (myParticipantId && a.participant_id ? `<button data-block="${escHtml(a.participant_id)}" aria-label="Block ${escHtml(name)}"${blockBusy ? ' disabled' : ''}>Block</button>${reportButton(a.participant_id, null, name)}` : '') + `</div>`);
  }
  el.innerHTML = rows.join('');
}

// One delegated listener: traveler rows carry their node in data-node and
// its address in data-address
// (inline handlers are barred by the production CSP).
document.getElementById('players-list').addEventListener('click', (e) => {
  if (openReportControl(e.target)) return;
  const block = e.target.closest('[data-block]');
  if (block) { changeBlock(block.dataset.block, true); return; }
  const row = e.target.closest('[data-node]');
  if (row && row.dataset.node) jumpTo(row.dataset.node, row.dataset.address);
});

document.getElementById('blocked-list').addEventListener('click', e => {
  const button = e.target.closest('[data-unblock]');
  if (button) changeBlock(button.dataset.unblock, false);
});
document.getElementById('event-feed').addEventListener('click', e => {
  if (openReportControl(e.target)) return;
  const button = e.target.closest('[data-block]');
  if (button) changeBlock(button.dataset.block, true);
});

function reportButton(participant, evidence, name) {
  const attr = value => escHtml(value || '').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  return `<button class="report-control" data-report data-participant="${attr(participant)}" data-evidence="${attr(evidence)}" data-name="${attr(name)}" aria-label="Report ${attr(name || 'this message')}">Report</button>`;
}

function openReportControl(target) {
  const button = target.closest('[data-report]');
  if (!button) return false;
  reporting.open({participant: button.dataset.participant || null,
    evidence_ref: button.dataset.evidence || null, name: button.dataset.name || ''});
  return true;
}

function pushFeed(text, { cls = '', html = false, liveParticipant, liveParticipants, chatName, evidenceRef } = {}) {
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const content = html ? text : escHtml(text);
  eventFeed.unshift({ content, time, cls, liveParticipant, liveParticipants, chatName, evidenceRef });
  if (eventFeed.length > 20) eventFeed.pop();
  renderFeed();
}

function renderFeed() {
  const el = document.getElementById('event-feed');
  el.innerHTML = eventFeed.map(e =>
    `<div class="feed-item ${escHtml(e.cls || '')}"><span class="feed-time">${e.time}</span>${e.content}` +
    (e.chatName && myParticipantId && e.liveParticipant && e.liveParticipant !== myParticipantId ? `<button class="block-control" data-block="${escHtml(e.liveParticipant)}" aria-label="Block ${escHtml(e.chatName)}"${blockBusy ? ' disabled' : ''}>Block</button>` : '') +
    (e.chatName && myParticipantId && e.liveParticipant !== myParticipantId && (e.liveParticipant || e.evidenceRef) ? reportButton(e.liveParticipant, e.evidenceRef, e.chatName) : '') + `</div>`
  ).join('');
}

function sendChat() {
  const input = document.getElementById('chat-input');
  if (!input) return;
  const text = input.value.trim();
  if (!text || !community.chat.enabled) return;
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    pushFeed('Not connected to the shared world.');
    return;
  }
  wsSend({ type: 'chat', text, ref: chatDraft.sent(text) });
  input.value = '';
}

function updatePresenceRings() {
  if (!nodeG) return;
  nodeG.selectAll('.presence-ring').remove();
  // Each traveler rings the node they stand at — or, when they're below
  // the rendered horizon, the deepest visible ancestor that enfolds them
  // (dotted sparser: presence sensed THROUGH the enclosing scale).
  const ringsAt = {};  // nodeName → [{color, beneath, agent}]
  const place = (nodeName, address, color, agent=false) => {
    if (!nodeName) return;
    let target = nodeName, beneath = false;
    // A place drawn in this view is ringed where it stands, found by its
    // address or, when the frame carried none, by its name (unique in a
    // world). Only a place outside the view needs the address.
    if (!nodesByAddress[address] && !(nodeG.filter(d => d.data.name === nodeName).size())) {
      const anc = deepestVisibleAncestor(address);
      if (!anc) return;
      target = anc.name;
      beneath = true;
    }
    (ringsAt[target] = ringsAt[target] || []).push({ color, beneath, agent });
  };
  for (const p of Object.values(players)) place(p.node, p.address, p.color);
  for (const a of Object.values(agents))  place(a.node, a.address, AGENT_RING_COLOR, true);
  for (const [nodeName, rings] of Object.entries(ringsAt)) {
    const group = nodeG.filter(d => d.data.name === nodeName);
    rings.forEach(({ color, beneath, agent }, i) => {
      group.insert('circle', ':first-child')
        .attr('class',          'presence-ring')
        .attr('r',              d => (LEVEL_R[d.data.level] || 7) + 6 + i * 5)
        .attr('fill',           'none')
        .attr('stroke',         color)
        .attr('stroke-width',   beneath ? 1 : 1.5)
        .attr('stroke-dasharray', beneath ? (agent ? '4,3,1,3' : '1,5') : (agent ? '4,3' : 'none'))
        .attr('opacity',        beneath ? 0.55 : 0.8)
        .attr('pointer-events', 'none');
    });
  }
}

// Escapes text for HTML text and for double- or single-quoted attribute values.
function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// ── Wire up event listeners (replaces inline onclick/onkeydown handlers) ───
document.getElementById('btn-join').addEventListener('click', joinModal);
document.getElementById('player-name-input').addEventListener('keydown', e => {
  if (e.key === 'Enter') joinModal();
});
document.getElementById('gen-btn').addEventListener('click', loadWorld);
document.getElementById('chat-input').addEventListener('keydown', e => {
  if (e.key === 'Enter') sendChat();
});
document.getElementById('chat-btn').addEventListener('click', sendChat);
document.getElementById('btn-speak'  ).addEventListener('click', () => setMode('speak'));
document.getElementById('btn-puzzle' ).addEventListener('click', () => setMode('puzzle'));
document.getElementById('btn-act'    ).addEventListener('click', () => setMode('act'));
document.getElementById('btn-do-speak'  ).addEventListener('click', speak);
document.getElementById('btn-do-observe').addEventListener('click', observe);
document.getElementById('btn-chronicle' ).addEventListener('click', openChronicle);
document.getElementById('btn-wayback'   ).addEventListener('click', openWayback);
document.getElementById('btn-sound'     ).addEventListener('click', toggleSound);
document.getElementById('btn-advanced').addEventListener('click', () => {
  // An optional presentation control: the world itself never changes here.
  const controls = document.querySelector('.controls');
  const open = controls.classList.toggle('open');
  document.getElementById('btn-advanced').setAttribute('aria-expanded', String(open));
});
document.getElementById('chronicle-older').addEventListener('click', () => loadChroniclePage(false));
document.getElementById('chronicle-close').addEventListener('click',
  closeChronicle);
document.getElementById('chronicle-modal').addEventListener('click', e => {
  if (e.target === document.getElementById('chronicle-modal'))
    closeChronicle();
});
document.getElementById('wayback-range').addEventListener('input', e =>
  queueWaybackStep(Number(e.target.value)));
document.getElementById('wayback-play').addEventListener('click', toggleWaybackPlay);
document.getElementById('wayback-listen').addEventListener('click', toggleWaybackListen);
document.getElementById('wayback-close').addEventListener('click', closeWayback);
document.getElementById('wayback-x').addEventListener('click', closeWayback);
document.getElementById('wayback-modal').addEventListener('click', e => {
  if (e.target === document.getElementById('wayback-modal')) closeWayback();
});
document.addEventListener('keydown', handleWaybackKeydown);
if (waybackReducedMotion) document.getElementById('wayback-play').style.display = 'none';
document.getElementById('message').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); speak(); }
});

// ── First-run intro ────────────────────────────────────────────────────────
// Invited testers arrive with ?name= in the URL and skip the join modal, so
// the onboarding can't live there — it runs here, once per browser, ahead of
// either boot path (auto-join for named users, join modal for anonymous ones).
const INTRO_SEEN = 'nw_seen_intro';

function restoreWorldInputs() {
  // Remember only how much of the canonical world the player chose to render.
  const saved = resumeDepth(
    localStorage.getItem(LAST_DEPTH_KEY),
    savedAddress(localStorage),
  );
  const depth = document.getElementById('depth');
  if (depth) {
    depth.value = saved;
  }
}

async function boot() {
  // "Apply view" waits until the saved place has been asked about once.
  const apply = document.getElementById('gen-btn');
  apply.disabled = true;
  let found = false;
  try {
    await hydrateFromServer();   // cross-device resume takes precedence over the local cache
    found = await recoverSavedAddress();
  } finally {
    apply.disabled = false;
  }
  if (found) restoreWorldInputs();
  if (playerName) {
    // An unanswered lookup was already asked its bounded number of times;
    // "Apply view" asks again.
    if (found) loadWorld();
    else savedPlaceUnreached();
  } else {
    showJoinModal();
  }
}

function beginFromIntro() {
  localStorage.setItem(INTRO_SEEN, '1');
  document.getElementById('intro-modal').classList.remove('visible');
  boot();
}

document.getElementById('btn-begin').addEventListener('click', beginFromIntro);

// A stored onboarding preference does not bypass a changed test notice.
globalThis.EnfoldedParticipation.ensure().then(() => {
  if (!localStorage.getItem(INTRO_SEEN)) {
    document.getElementById('intro-modal').classList.add('visible');
  } else {
    boot();
  }
});

(() => {
  const seq = [38,38,40,40,37,39,37,39,66,65];
  const buf = [];
  const egg   = document.getElementById('egg');
  const close = document.getElementById('close');
  const open  = () => { if (egg) egg.style.display = 'flex'; };
  const hide  = () => { if (egg) egg.style.display = 'none'; };
  window.addEventListener('keydown', e => {
    buf.push(e.keyCode);
    if (buf.length > seq.length) buf.shift();
    if (seq.every((v,i) => buf[i] === v)) open();
  });
  if (egg)   egg.addEventListener('click',   e => { if (e.target === egg) hide(); });
  if (close) close.addEventListener('click', hide);
})();

function configureComposer(data) {
  if (!customElements.get('enfolded-interventions')) return;
  document.getElementById('composer').context = {
    node:{...data},seed:worldParams.seed,key:localStorage.getItem('nw_beta_key') || '',
    jump:(name,address)=>jumpTo(name,address),
    changed:notice=>refreshPendingAct(data.name,notice || {}),
    ensure:async()=>{
      const response=await fetch(withKey('/position'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({node:data.name,seed:worldParams.seed,depth:worldParams.depth})});
      if(!response.ok || !(await response.json()).saved) throw new Error('Your arrival has not settled here. Try again.');
    },
  };
}
window.addEventListener('senses-ready',()=>{if(selected){drawSigil(selected);configureComposer(selected);}});

document.getElementById('score-volume').addEventListener('input',event=>window._nwAmbience?.setVolume(Number(event.target.value)));

document.getElementById('chronicle-modal').addEventListener('keydown',event=>{
  if(event.key==='Escape'){event.preventDefault();closeChronicle();}
  if(event.key==='Tab'){
    const buttons=[...event.currentTarget.querySelectorAll('button')].filter(b=>b.getClientRects().length && !b.disabled);
    const first=buttons[0],last=buttons.at(-1);
    if(event.shiftKey && document.activeElement===first){event.preventDefault();last.focus();}
    if(!event.shiftKey && document.activeElement===last){event.preventDefault();first.focus();}
  }
});
