import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as vendoredD3 from "../../../static/d3.v7.min.js";
import { findPath } from "../entry.js";
import { displayName, nodeAddress } from "../names.js";
import { nodeMark } from "../badges.js";
import "./MapView.css";

// The same vendored UMD file exposes a browser global in Vite's dev server
// and CommonJS exports in its production bundle.
const d3 = globalThis.d3 ?? vendoredD3;

export function mapLayout(world, here, browsing, capacity = Infinity) {
  const path = findPath(world, here) ?? [world];
  const branch = browsing === here ? path : findPath(world, browsing) ?? path;
  // Open both paths, including each destination's children. Other branches
  // unfold on demand so an eleven-scale world never needs thousands of buttons.
  const open = new Set([...path, ...branch]);
  const root = d3.hierarchy(world, place => open.has(place) ? place.children : null);
  // D3 works in grid cells; CSS sizes the rows to the tallest wrapped marker.
  d3.tree().nodeSize([1, 1])(root);
  // A deep tree may need more columns than fit on screen. Show a connected
  // slice around the keyboard cursor. Keep the real parent links so that
  // browsing out of the slice brings the next levels into view.
  const columns = Math.min(capacity, root.height + 1);
  const first = Math.min(root.height + 1 - columns,
    Math.max(0, branch.length - 1 - Math.floor(columns / 2)));
  const start = first ? root.find(node => node.data === branch[first]) : root;
  const nodes = [];
  start.eachBefore(node => {
    if (node.depth < first + columns) nodes.push(node);
  });
  const top = d3.min(nodes, node => node.x);
  for (const node of nodes) {
    node.left = node.y - first + 0.5;
    node.top = node.x - top + 0.5;
  }
  return {
    nodes,
    links: nodes.slice(1).map(target => ({ source: target.parent, target })),
    trail: new Set(path),
    cursor: branch.at(-1).name,
    first, columns, total: root.height + 1,
    rows: Math.ceil(d3.max(nodes, node => node.top) + 0.5),
  };
}

// The whole world at once: every loaded place as a dot, a row to each leaf.
// Positions are in drawing units. A world of thousands of places is far
// taller than it is wide, so the view has two scales: `k` zooms the drawing,
// and `q` squeezes its rows. Fitted, the rows are squeezed until the tree
// takes the frame's shape; zooming in releases them until each leaf has a
// full row, so any place can be reached from the overview.
export const WORLD_ROW = 22, WORLD_COLUMN = 200, CLOSEST = 2;
const DOT_RADIUS = {
  Multiverse: 18, Universe: 14, Galaxy: 12, "Planetary System": 11,
  Planet: 10, Region: 9, Room: 8, Object: 7, Molecule: 6,
  Atom: 5, SubatomicParticle: 4,
};
export function worldLayout(world, here) {
  const root = d3.hierarchy(world, place => place.children?.length ? place.children : null);
  d3.tree().nodeSize([WORLD_ROW, WORLD_COLUMN])(root);
  root.count(); // value: the leaves beneath each place
  const nodes = root.descendants();
  // The height a place has to itself before any squeeze.
  for (const node of nodes) node.span = WORLD_ROW * node.value;
  const path = findPath(world, here) ?? [world];
  // Room for the dots and for the labels beside the outermost leaves.
  const pad = 24, label = 180;
  const top = d3.min(nodes, node => node.x) - pad, bottom = d3.max(nodes, node => node.x) + pad;
  return {
    root, nodes, links: root.links(), trail: new Set(path), leaves: root.leaves().length,
    box: { x: -pad, y: top, width: root.height * WORLD_COLUMN + pad + label, height: bottom - top },
  };
}
// The view that shows the whole box in the frame: as wide as the frame
// allows (never past the closest zoom), rows squeezed to its height.
// `full` is the zoom at which the rows are released again.
export function fitView(box, width, height) {
  const k = Math.min(width / box.width, CLOSEST);
  // A squeezed drawing keeps a margin for the dots at its top and bottom edges.
  const q = Math.min(1, Math.max(height - 28, height / 2) / (box.height * k));
  return {
    k, q, full: Math.min(CLOSEST, Math.max(1, k * 2)),
    x: (width - box.width * k) / 2 - box.x * k,
    y: (height - box.height * q * k) / 2 - box.y * q * k,
  };
}
// The squeeze of the rows at zoom k: the fitted squeeze at the fitted zoom
// and beyond it, none from `full` inward, and a smooth release between.
export function mapSqueeze(k, fit) {
  if (fit.q >= 1) return 1;
  if (fit.full <= fit.k) return fit.q;
  const t = Math.min(1, Math.max(0, Math.log(fit.full / k) / Math.log(fit.full / fit.k)));
  return fit.q ** t;
}
// A dot never outgrows the height its place has on the drawing, so packed
// leaves stay apart while the upper scales keep their size.
export function mapRadius(node, q) {
  return Math.min(DOT_RADIUS[node.data.level] || 7, Math.max(node.span * q * 0.45, 0.02));
}
// In the fitted overview even the largest branches can sit in narrow
// columns. Try their names wherever a row fits. mapNames and drawLabels
// check for collisions across columns before the names reach the screen.
const LABEL_ROOM = 16;
export function mapLabelled(node, view, trail) {
  return trail.has(node.data) || node.span * view.q * view.k >= LABEL_ROOM;
}
// Shortlist names before measuring text. Give the player, keyboard cursor
// and trail first pick, then take upper scales before lower ones. Estimate
// a leaf beside its dot and any other place above it.
const NAME_CHAR = 7.6, NAME_HEIGHT = 15.5, NAME_GAP = 6;
export function mapNames(layout, view, forced = []) {
  const { k, q } = view, shown = new Set(), rows = new Map();
  const box = (node, extra) => {
    const width = displayName(node.data.name).length * NAME_CHAR + extra;
    const x = node.y * k, y = node.x * q * k, radius = mapRadius(node, q) * k;
    return node.children
      ? { left: x - width / 2, right: x + width / 2, top: y - radius - NAME_GAP - NAME_HEIGHT, bottom: y - radius - NAME_GAP }
      : { left: x + radius + NAME_GAP, right: x + radius + NAME_GAP + width, top: y - NAME_HEIGHT / 2, bottom: y + NAME_HEIGHT / 2 };
  };
  const band = at => Math.floor(at / NAME_HEIGHT);
  const take = (node, area) => {
    shown.add(node);
    for (let row = band(area.top); row <= band(area.bottom); row++) {
      if (!rows.has(row)) rows.set(row, []);
      rows.get(row).push(area);
    }
  };
  const free = area => {
    for (let row = band(area.top); row <= band(area.bottom); row++) {
      for (const other of rows.get(row) || []) {
        if (area.left < other.right && other.left < area.right && area.top < other.bottom && other.top < area.bottom) return false;
      }
    }
    return true;
  };
  for (const node of layout.nodes) {
    // The player's own name carries " · You are here".
    if (forced.includes(node.data.name)) take(node, box(node, node.data.name === forced[0] ? 110 : 0));
    else if (layout.trail.has(node.data)) take(node, box(node, 0));
  }
  for (const node of layout.nodes) {
    if (shown.has(node) || !mapLabelled(node, view, layout.trail)) continue;
    const area = box(node, 0);
    if (free(area)) take(node, area);
  }
  return shown;
}
// The place a pointer at (x, y) on screen means: the nearest dot in reach.
// Dots with room reach 14 px; the packed ones only just past their own edge.
export function mapPick(layout, view, x, y) {
  let best = null, nearest = Infinity;
  for (const node of layout.nodes) {
    const distance = Math.hypot(node.y * view.k + view.x - x, node.x * view.q * view.k + view.y - y);
    const drawn = mapRadius(node, view.q) * view.k;
    const reach = node.span * view.q * view.k >= LABEL_ROOM || trailTip(layout, node) ? Math.max(drawn, 14) : drawn + 3;
    if (distance <= reach && distance < nearest) { best = node; nearest = distance; }
  }
  return best;
}
const trailTip = (layout, node) => layout.trail.has(node.data) && !node.children?.some(child => layout.trail.has(child.data));
export function mapNeighbor(node, key) {
  if (key === "ArrowLeft") return node.parent;
  if (key === "ArrowRight") return node.children?.[0];
  const siblings = node.parent?.children ?? [];
  const index = siblings.indexOf(node);
  if (key === "ArrowUp") return siblings[index - 1];
  if (key === "ArrowDown") return siblings[index + 1];
  return null;
}

export function mapSealLabel(node) {
  // A Room keeps its generated lock after a solve. This locates its threshold;
  // the server decides whether this traveler can pass through it now.
  const room = node.ancestors().find(({ data }) => data.level === "Room" && (data.sealed ?? data.properties?.locked));
  if (!room) return null;
  return room === node ? "Seal threshold" : "Beyond a seal";
}

// Search only the names and positions already plotted. Keep exact matches
// ahead of the first few partial matches, even on a branch with many leaves.
const RESULT_LIMIT = 8;
export function mapSearch(nodes, query) {
  const term = query.trim().toLowerCase();
  const results = [];
  let count = 0;
  if (term) {
    const digits = /^\d+$/.test(term);
    for (const node of nodes) {
      const value = digits ? nodeAddress(node.data) : displayName(node.data.name).toLowerCase();
      if (!value || !(digits ? value.startsWith(term) : value.includes(term))) continue;
      count++;
      if (value === term) {
        if (results.length === RESULT_LIMIT) results.pop();
        results.unshift(node);
      } else if (results.length < RESULT_LIMIT) results.push(node);
    }
  }
  return { results, count };
}

function MapSearch({ dialog, nodes, complete, travel }) {
  const [query, setQuery] = useState("");
  const { results, count } = useMemo(() => mapSearch(nodes, query), [nodes, query]);
  return <dialog ref={dialog} className="world-dialog map-search" aria-label="Search the map"
    onClose={() => setQuery("")}>
    <label>Place name or position digits
      <input type="search" value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Escape") { event.preventDefault(); dialog.current.close(); }
        }} />
    </label>
    {!complete && <p className="quiet">Only places loaded so far are included.</p>}
    <p role="status" className="quiet">{!query.trim() ? "Choose a result to travel."
      : !count ? "No matching places."
      : count > results.length ? `Showing ${results.length} of ${count} places. Type more to narrow the list.`
      : count === 1 ? "1 place found." : `${count} places found.`}</p>
    {results.map(node => {
      const seal = mapSealLabel(node), address = nodeAddress(node.data);
      return <button type="button" className="map-result" key={node.data.name}
        onClick={() => { dialog.current.close(); travel(node); }}>
        <span className="map-name">{displayName(node.data.name)}</span>
        <span className="map-scale">{node.data.level}{address && ` · ⌖ ${address}`}{seal && ` · ${seal}`}</span>
      </button>;
    })}
    <button type="button" onClick={() => dialog.current.close()}>Close</button>
  </dialog>;
}

// Names sit above the zoomed drawing in screen coordinates. Measure only
// candidates in the frame and give the player and keyboard cursor first pick.
function drawLabels(layer, layout, view, { width, height }, here, cursor, location) {
  const { x, y, k, q } = view;
  if (width <= 10 || !height) return;
  // Estimate only inside the frame so an off-screen name cannot displace one
  // the player can see. Actual text metrics decide the final position below.
  const nodes = layout.nodes.filter(node => {
    const cx = node.y * k + x, cy = node.x * q * k + y;
    return cx >= 0 && cx <= width && cy >= 0 && cy <= height;
  });
  const visible = [];
  for (const node of mapNames({nodes, trail: layout.trail}, view, [here, cursor])) {
    const cx = node.y * k + x, cy = node.x * q * k + y;
    const { name } = node.data;
    const current = name === here;
    const r = mapRadius(node, q) * k;
    visible.push({
      name, cx, cy, current, leaf: !node.children,
      radius: current ? Math.max(r + 5 * k, 9) : r,
      priority: current ? 0 : name === cursor ? 1 : layout.trail.has(node.data) ? 2 : 3,
    });
  }
  visible.sort((a, b) => a.priority - b.priority);
  const overlay = d3.select(layer);
  overlay.selectAll("circle").data(visible.filter(d => d.current)).join("circle")
    .attr("class", "map-here").attr("cx", d => d.cx).attr("cy", d => d.cy).attr("r", d => d.radius);
  const names = overlay.selectAll("text").data(visible, d => d.name).join("text")
    .classed("map-you", d => d.current).attr("dominant-baseline", "middle")
    .attr("textLength", null).attr("lengthAdjust", "spacingAndGlyphs")
    .text(d => d.current ? `${displayName(d.name)} · ${location}` : displayName(d.name));
  // Read the actual glyph widths together, before writing positions. Keep
  // room for the stroke around each name and try both sides of crowded dots.
  names.each(function(d) { d.width = this.getComputedTextLength(); });
  const used = [];
  names.each(function({ cx, cy, width: measured, radius, leaf }) {
    const w = Math.min(measured, width - 10);
    const left = Math.max(5, Math.min(width - w - 5, cx - w / 2));
    const options = [[left, cy - radius - 14], [left, cy + radius + 14]];
    if (leaf && cx + radius + 6 + w <= width - 5) options.unshift([cx + radius + 6, cy]);
    const place = options.find(([x, y]) => y >= 13 && y <= height - 13 &&
      !used.some(box => x < box.right + 5 && x + w > box.left - 5 && Math.abs(y - box.y) < 22));
    if (!place) { this.remove(); return; }
    const [x, y] = place;
    if (w < measured) this.setAttribute("textLength", w);
    this.setAttribute("x", x);
    this.setAttribute("y", y);
    used.push({ left: x, right: x + w, y });
  });
}

const linkPath = d3.linkHorizontal().x(node => node.left).y(node => node.top);

export default function MapView({ world, currentNode, outside, onJump, focusOnOpen = false, worldComplete = true, wholeStatus = "idle", onLoadWhole }) {
  const here = currentNode.name;
  const location = outside ? "You are outside" : "You are here";
  const [cursor, setCursor] = useState(null);
  const browsing = cursor?.from === here ? cursor.name : here;
  const [capacity, setCapacity] = useState(Infinity);
  const map = useMemo(() => mapLayout(world, here, browsing, capacity), [world, here, browsing, capacity]);
  // Two distances on one map: the places near the player as cards, and the
  // whole world as dots. "whole" fits everything; "wide" starts at the player.
  const [distance, setDistance] = useState("near");
  const whole = useRef(null);
  const viewport = useRef(null);
  const marker = useRef(null);
  const focusMarker = useRef(focusOnOpen);
  const instructions = useId();

  // Passage buttons and traveler jumps can move us while we are inspecting
  // another branch. Returning to this place starts from the player's marker.
  useLayoutEffect(() => { setCursor(null); }, [here]);

  useLayoutEffect(() => {
    if (distance !== "near") return;
    const view = viewport.current;
    const button = marker.current;
    if (focusMarker.current) {
      button.focus({ preventScroll: true });
      focusMarker.current = false;
    }
    // Scroll the map only. Opening it on a saved place or resizing it must
    // not move the document past Speak, the passage controls or the intro.
    function reveal() {
      // Only the available width determines whether cards stack. In the
      // tree, allow 10rem for the widest level label and its curved link.
      const width = view.clientWidth / parseFloat(getComputedStyle(document.documentElement).fontSize);
      view.classList.toggle("map-stacked", width < 40);
      setCapacity(width < 40 ? Infinity : Math.floor(width / 10));
      const area = view.getBoundingClientRect();
      const target = button.getBoundingClientRect();
      if (target.top < area.top || target.bottom > area.top + view.clientHeight) {
        view.scrollTop += target.top - area.top - (view.clientHeight - target.height) / 2;
      }
    }
    reveal();
    const resize = new ResizeObserver(reveal);
    resize.observe(view);
    resize.observe(button.parentElement); // The board also resizes on text zoom.
    return () => resize.disconnect();
  }, [map, distance]);

  function browse(event, node) {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const next = mapNeighbor(node, event.key);
    if (next) {
      focusMarker.current = true;
      setCursor({ from: here, name: next.data.name });
    }
  }

  const near = distance === "near";
  // The dot view shows the whole world however it is opened, so opening it
  // by zooming out reads the rest of the tree as the Whole world button does.
  useEffect(() => { if (!near && !worldComplete) onLoadWhole?.(); }, [near]);
  return <div className="map-view" role="group" aria-label="World map">
    <div className="map-tools" role="toolbar" aria-label="Map view">
      <button type="button" aria-pressed={distance === "whole"} onClick={() => {
        setDistance("whole"); whole.current?.fit();
        // The browser holds the world only as deep as the player has been.
        if (!worldComplete) onLoadWhole?.();
      }}>Whole world</button>
      {!near && <button type="button" aria-haspopup="dialog" onClick={() => whole.current.search()}>Search</button>}
      <button type="button" onClick={() => {
        if (near) {
          if (browsing === here) marker.current?.scrollIntoView({ block: "center", inline: "center" });
          else { focusMarker.current = true; setCursor(null); }
        } else { setDistance("wide"); whole.current?.find(); }
      }}>Find me</button>
      <button type="button" aria-label="Zoom out" onClick={() => near ? setDistance("wide") : (setDistance("wide"), whole.current?.zoom(1 / 1.5))}>−</button>
      <button type="button" aria-label="Zoom in" aria-disabled={near} onClick={() => {
        if (near) return;
        // Past the closest dots, the places near the player open as cards.
        if (whole.current?.zoom(1.5) === false) setDistance("near"); else setDistance("wide");
      }}>+</button>
    </div>
    {!near && <WholeWorld control={whole} world={world} here={here} location={location} fitted={distance === "whole"}
      onJump={onJump} complete={worldComplete} onMoved={() => setDistance("wide")} instructions={instructions} />}
    {near && <div className="map-viewport" ref={viewport} tabIndex={-1}>
      <div className="map-board" style={{ "--map-columns": map.columns, "--map-rows": map.rows }}>
        <svg className="map-links" viewBox={`0 0 ${map.columns} ${map.rows}`} preserveAspectRatio="none" aria-hidden="true">
          {map.links.map(link => <path key={link.target.data.name} d={linkPath(link)}
            className={map.trail.has(link.target.data) ? "map-trail" : undefined}
            vectorEffect="non-scaling-stroke" />)}
        </svg>
        {map.nodes.map(node => {
          const { name, level } = node.data;
          const current = name === here;
          const active = name === map.cursor;
          // The address is the field the server sent with the place, never its name.
          const address = nodeAddress(node.data);
          const seal = mapSealLabel(node);
          const row = Math.floor(node.top);
          return <button type="button" key={name} className="map-place"
            ref={active ? marker : undefined} tabIndex={active ? 0 : -1}
            aria-current={current ? "location" : undefined} aria-describedby={instructions}
            title={address ? `Position ${address}` : undefined}
            style={{
              "--map-depth": node.depth,
              gridColumn: node.depth - map.first + 1,
              gridRow: row + 1,
              // Keep parents centered between their branches even at a fractional row.
              "--row-offset": `${(node.top - row - 0.5) * 100}%`,
            }}
            onKeyDown={event => browse(event, node)} onClick={() => onJump(name, address)}>
            <span className="map-scale">
              {level}{seal && ` · ${seal}`}{current && ` · ${location}`}
            </span>
            <span className="map-name">{displayName(name)}</span>
          </button>;
        })}
      </div>
    </div>}
    <p className="map-hint" id={instructions}>
      {near && map.columns < map.total && `Showing levels ${map.first + 1}–${map.first + map.columns}. `}
      {near ? "Choose a place to travel." : "Zoom for more names or search by name or position."} With a keyboard, browse with the arrow keys and travel with Enter.
    </p>
    <p className={`map-hint map-reading${near ? "" : " map-reading-open"}`} role="status">
      {near || worldComplete ? ""
        : wholeStatus === "error" ? "The rest of the world could not be read. These are the places already loaded. Choose Whole world to try again."
        : "Loading every place…"}
    </p>
  </div>;
}

// Every loaded place as a dot on curved links. Drag or scroll to move and
// zoom; the same arrow keys browse it, and Enter travels.
function WholeWorld({ control, world, complete, here, location, fitted, onJump, onMoved, instructions }) {
  const layout = useMemo(() => worldLayout(world, here), [world, here]);
  const svg = useRef(null), canvas = useRef(null), behavior = useRef(null), marker = useRef(null);
  const live = useRef({});
  // The view in hand. d3 keeps the zoom and the sideways position; the
  // vertical position is kept here because the rows squeeze with the zoom.
  const view = useRef({ k: 1, q: 1, x: 0, y: 0 });
  const fit = useRef({ k: 1, q: 1, full: 1, x: 0, y: 0 });
  const last = useRef(null), nextY = useRef(null), parts = useRef({ placed: [], links: [] });
  const [cursor, setCursor] = useState(here);
  const labels = useRef(null);
  const search = useRef(null);
  const focusMarker = useRef(false);
  // Where the player's dot was last drawn, to hold it still when the tree grows.
  const drawn = useRef(null);
  useLayoutEffect(() => { setCursor(here); }, [here]);

  const size = () => svg.current.getBoundingClientRect();
  // Draw the view in hand: one transform for the zoom, and each place at its squeezed row.
  function draw() {
    const { k, q, x, y } = view.current;
    canvas.current.setAttribute("transform", `translate(${x},${y}) scale(${k})`);
    svg.current.style.setProperty("--map-k", k);
    drawLabels(labels.current, layout, view.current, size(), here, cursor, location);
    if (parts.current.q === q && parts.current.layout === layout) return;
    parts.current.q = q; parts.current.layout = layout;
    for (const element of parts.current.placed) {
      const node = layout.nodes[element.dataset.index];
      if (!node) continue;
      element.setAttribute("transform", `translate(${node.y},${node.x * q})`);
      if (element.dataset.dot) {
        const radius = mapRadius(node, q);
        element.firstChild.setAttribute("r", radius);
        if (element.dataset.dot === "marked") element.children[1].setAttribute("r", radius * 1.4 + 1);
      }
    }
    const curve = d3.linkHorizontal().x(node => node.y).y(node => node.x * q);
    parts.current.links.forEach((path, index) => {
      const link = layout.links[index];
      if (!link) return;
      path.setAttribute("d", curve(link));
      // Thousands of packed links read as a shade, not as a solid block.
      path.style.strokeOpacity = layout.trail.has(link.target.data) ? 1 : Math.min(1, Math.max(0.07, link.target.span * q * k / 5));
    });
  }
  // Every element React has drawn is found again after each commit and placed.
  useLayoutEffect(() => {
    parts.current.placed = [...canvas.current.querySelectorAll("[data-index]")];
    parts.current.links = [...canvas.current.querySelectorAll(".map-links path")];
    parts.current.q = null;
    if (last.current) draw();
  });

  // Ask d3 for a view; `y` is the vertical position that goes with it.
  function show(k, x, y) {
    nextY.current = y;
    d3.select(svg.current).call(behavior.current.transform, d3.zoomIdentity.translate(x, 0).scale(k));
  }
  function measure() {
    const { width, height } = size();
    if (!width || !height) return false;
    fit.current = fitView(layout.box, width, height);
    bound(view.current.k);
    return true;
  }
  // The fitting zoom bounds how far out the wheel can go. A view kept from a
  // smaller frame may sit further out than that; zooming out then stays put
  // and never jumps inward.
  function bound(k) {
    behavior.current.scaleExtent([Math.min(fit.current.k * 0.9, k), CLOSEST]);
  }
  function fitNow() {
    if (measure()) show(fit.current.k, fit.current.x, fit.current.y);
  }
  function center(name, k) {
    const node = layout.nodes.find(candidate => candidate.data.name === name);
    const { width, height } = size();
    if (!node || !width) return;
    // Close enough that every place has its full row.
    const scale = k ?? Math.max(view.current.k, fit.current.full);
    show(scale, width / 2 - node.y * scale, height / 2 - node.x * mapSqueeze(scale, fit.current) * scale);
  }
  live.current = { fitNow, fitted, onMoved, draw, measure, show, bound };

  // One zoom behaviour for the life of the view: a drag in progress is never
  // torn down by a redraw.
  useLayoutEffect(() => {
    const element = d3.select(svg.current);
    behavior.current = d3.zoom().scaleExtent([0.005, CLOSEST]).on("zoom", event => {
      const now = event.transform, before = last.current, old = view.current;
      const q = mapSqueeze(now.k, fit.current);
      let y = old.y;
      if (nextY.current !== null) { y = nextY.current; nextY.current = null; }
      else if (before && now.k !== before.k) {
        // The row under the pointer stays under it while the rows open or close.
        const source = event.sourceEvent, area = svg.current.getBoundingClientRect();
        const touches = source?.touches?.length ? [...source.touches] : null;
        const at = touches ? touches.reduce((sum, touch) => sum + touch.clientY, 0) / touches.length - area.top
          : source?.clientY !== undefined ? source.clientY - area.top : area.height / 2;
        y = at - (at - old.y) * (q * now.k) / (old.q * old.k);
      } else if (before) y += now.y - before.y;
      last.current = now;
      view.current = { k: now.k, q, x: now.x, y };
      live.current.bound(now.k);
      live.current.draw();
      if (event.sourceEvent) live.current.onMoved();
    });
    element.call(behavior.current).on("dblclick.zoom", null);
    // A fitted world stays fitted when the window or the text size changes.
    let frame = svg.current.getBoundingClientRect();
    const resize = new ResizeObserver(() => {
      const was = frame;
      frame = svg.current.getBoundingClientRect();
      if (live.current.fitted) live.current.fitNow();
      else if (live.current.measure()) {
        // A new frame changes the squeeze of the rows. The place that was at
        // the centre of the old frame stays at the centre of the new one.
        const { k, q, x, y } = view.current, next = mapSqueeze(k, fit.current);
        live.current.show(k, x + (frame.width - was.width) / 2,
          frame.height / 2 - (was.height / 2 - y) * next / q);
      }
    });
    resize.observe(svg.current);
    return () => { resize.disconnect(); element.on(".zoom", null); };
  }, []);

  useLayoutEffect(() => {
    const me = layout.nodes.find(node => node.data.name === here);
    const seen = drawn.current;
    if (fitted) fitNow();
    // Opened from the cards: start at the player.
    else if (!seen) { measure(); center(here, fit.current.full); }
    // A deeper tree arrived while the player was looking: their dot stays put.
    else if (me && seen.name === here && seen.nodes !== layout.nodes.length && measure()) {
      const { k } = view.current, q = mapSqueeze(k, fit.current);
      show(k, seen.x - me.y * k, seen.y - me.x * q * k);
    }
    const { k, q, x, y } = view.current;
    drawn.current = { name: here, nodes: layout.nodes.length, x: me ? me.y * k + x : 0, y: me ? me.x * q * k + y : 0 };
  }, [layout]);
  // Remember where the player's dot is after every move of the view.
  useEffect(() => {
    const me = layout.nodes.find(node => node.data.name === here);
    const { k, q, x, y } = view.current;
    if (me && drawn.current) Object.assign(drawn.current, { x: me.y * k + x, y: me.x * q * k + y });
  });

  useEffect(() => {
    if (!focusMarker.current) return;
    focusMarker.current = false;
    marker.current?.focus({ preventScroll: true });
    // Browsing by keyboard brings a dot outside the view into it.
    const area = size(), dot = marker.current?.getBoundingClientRect();
    if (dot && (dot.left < area.left || dot.right > area.right || dot.top < area.top || dot.bottom > area.bottom)) center(cursor, view.current.k);
  }, [cursor]);

  if (control) control.current = {
    fit: fitNow,
    search: () => search.current.showModal(),
    // The keyboard returns to the player's dot along with the view.
    find: () => { setCursor(here); center(here); },
    // False when already at the closest dots: the caller opens the cards.
    zoom(factor) {
      if (factor > 1 && view.current.k >= CLOSEST * 0.99) return false;
      d3.select(svg.current).call(behavior.current.scaleBy, factor);
      return true;
    },
  };

  const travel = node => onJump(node.data.name, nodeAddress(node.data));
  function browse(event) {
    const node = layout.nodes[event.target.closest?.(".map-dot")?.dataset.index];
    if (!node) return;
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); travel(node); return; }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const next = mapNeighbor(node, event.key);
    if (next) { focusMarker.current = true; setCursor(next.data.name); }
  }
  // A click means the nearest dot in reach, so a dot a few pixels wide can be chosen.
  function choose(event) {
    const area = size();
    const node = mapPick(layout, view.current, event.clientX - area.left, event.clientY - area.top);
    if (node) travel(node);
  }

  // React draws what there is; draw() above puts each piece at its place.
  const links = useMemo(() => layout.links.map(link => <path key={link.target.data.name}
    className={layout.trail.has(link.target.data) ? "map-trail" : undefined} vectorEffect="non-scaling-stroke" />), [layout]);
  const dots = useMemo(() => layout.nodes.map((node, index) => {
    const { name, level } = node.data;
    const current = name === here, active = name === cursor;
    const seal = mapSealLabel(node), marked = nodeMark(node.data) !== null;
    return <g key={name} className={`map-dot${layout.trail.has(node.data) ? " map-on-trail" : ""}`}
      data-index={index} data-dot={marked ? "marked" : "plain"} role="button" tabIndex={active ? 0 : -1}
      ref={active ? marker : undefined} aria-current={current ? "location" : undefined}
      aria-label={`${level}${seal ? ` · ${seal}` : ""}${current ? ` · ${location}` : ""}: ${displayName(name)}`}
      aria-describedby={instructions}>
      <circle />
      {marked && <circle className="map-mark" vectorEffect="non-scaling-stroke" />}
      <title>{name}</title>
    </g>;
  }), [layout, here, cursor, location, instructions]);
  return <>
    <MapSearch dialog={search} nodes={layout.nodes} complete={complete} travel={travel} />
    <svg className="map-world" ref={svg} role="group" aria-label="The whole world" onClick={choose} onKeyDown={browse}>
      <g ref={canvas}>
        <g className="map-links" aria-hidden="true">{links}</g>
        {dots}
      </g>
      <g className="map-labels" aria-hidden="true" ref={labels} />
    </svg>
  </>;
}
