import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as vendoredD3 from "../../../static/d3.v7.min.js";
import { findPath } from "../entry.js";
import { displayName, nodeAddress } from "../names.js";
import { nodeMark } from "../badges.js";
import "./MapView.css";

// The same vendored UMD file exposes a browser global in Vite's dev server
// and CommonJS exports in its production bundle.
const d3 = globalThis.d3 ?? vendoredD3;

export function mapLayout(world, here, browsing) {
  const path = findPath(world, here) ?? [world];
  const branch = browsing === here ? path : findPath(world, browsing) ?? path;
  // Open both paths, including each destination's children. Other branches
  // unfold on demand so an eleven-scale world never needs thousands of buttons.
  const open = new Set([...path, ...branch]);
  const root = d3.hierarchy(world, place => open.has(place) ? place.children : null);
  // D3 works in grid cells; CSS sizes the rows to the tallest wrapped marker.
  d3.tree().nodeSize([1, 1])(root);
  const nodes = root.descendants();
  const top = d3.min(nodes, node => node.x);
  for (const node of nodes) {
    node.left = node.y + 0.5;
    node.top = node.x - top + 0.5;
  }
  return {
    nodes,
    links: root.links(),
    trail: new Set(path),
    cursor: branch.at(-1).name,
    columns: root.height + 1,
    rows: Math.ceil(d3.max(nodes, node => node.top) + 0.5),
  };
}

// The whole world at once: every loaded place as a dot, a row to each leaf.
// Positions are in drawing units; the view scales them to fit.
export const WORLD_ROW = 22, WORLD_COLUMN = 200;
const DOT_RADIUS = {
  Multiverse: 18, Universe: 14, Galaxy: 12, "Planetary System": 11,
  Planet: 10, Region: 9, Room: 8, Object: 7, Molecule: 6,
  Atom: 5, SubatomicParticle: 4,
};
export function worldLayout(world, here, row = WORLD_ROW) {
  const root = d3.hierarchy(world, place => place.children?.length ? place.children : null);
  d3.tree().nodeSize([row, WORLD_COLUMN])(root);
  const nodes = root.descendants();
  const path = findPath(world, here) ?? [world];
  // Room for the dots and for the labels beside the outermost leaves.
  const pad = 24, label = 180;
  const top = d3.min(nodes, node => node.x) - pad, bottom = d3.max(nodes, node => node.x) + pad;
  return {
    root, nodes, links: root.links(), trail: new Set(path),
    // Rows packed closer than their dots are wide draw smaller dots.
    dot: Math.max(row / WORLD_ROW, 0.4), leaves: root.leaves().length,
    box: { x: -pad, y: top, width: root.height * WORLD_COLUMN + pad + label, height: bottom - top },
  };
}

// The row height at which the whole tree has the viewport's proportions, so
// a fitted world fills the view instead of standing in it as a thin column.
export function fittingRow(layout, width, height) {
  const tall = layout.box.width * height / width - 48;
  return Math.min(WORLD_ROW, Math.max(4, tall / layout.leaves));
}

// The scale and offset that show a box whole inside a viewport, centered.
export function fitTransform(box, width, height) {
  const k = Math.min(width / box.width, height / box.height);
  return { k, x: (width - box.width * k) / 2 - box.x * k, y: (height - box.height * k) / 2 - box.y * k };
}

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

const linkPath = d3.linkHorizontal().x(node => node.left).y(node => node.top);

export default function MapView({ world, currentNode, onJump, focusOnOpen = false }) {
  const here = currentNode.name;
  const [cursor, setCursor] = useState(null);
  const browsing = cursor?.from === here ? cursor.name : here;
  const map = useMemo(() => mapLayout(world, here, browsing), [world, here, browsing]);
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
      const area = view.getBoundingClientRect();
      const target = button.getBoundingClientRect();
      if (target.left < area.left || target.right > area.left + view.clientWidth) {
        view.scrollLeft += target.left - area.left - (view.clientWidth - target.width) / 2;
      }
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
  return <div className="map-view" role="group" aria-label="World map">
    <div className="map-tools" role="toolbar" aria-label="Map view">
      <button type="button" aria-pressed={distance === "whole"} onClick={() => { setDistance("whole"); whole.current?.fit(); }}>Whole world</button>
      <button type="button" onClick={() => {
        if (near) { setCursor(null); marker.current?.scrollIntoView({ block: "center", inline: "center" }); }
        else { setDistance("wide"); whole.current?.find(); }
      }}>Find me</button>
      <button type="button" aria-label="Zoom out" onClick={() => near ? setDistance("wide") : (setDistance("wide"), whole.current?.zoom(1 / 1.5))}>−</button>
      <button type="button" aria-label="Zoom in" aria-disabled={near} onClick={() => {
        if (near) return;
        // Past the closest dots, the places near the player open as cards.
        if (whole.current?.zoom(1.5) === false) setDistance("near"); else setDistance("wide");
      }}>+</button>
    </div>
    {!near && <WholeWorld control={whole} world={world} here={here} fitted={distance === "whole"}
      onJump={onJump} onMoved={() => setDistance("wide")} instructions={instructions} />}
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
            title={address ? `Address ${address}` : undefined}
            style={{
              gridColumn: node.depth + 1,
              gridRow: row + 1,
              // Keep parents centered between their branches even at a fractional row.
              top: `${(node.top - row - 0.5) * 100}%`,
            }}
            onKeyDown={event => browse(event, node)} onClick={() => onJump(name, address)}>
            <span className="map-scale">
              {level}{seal && ` · ${seal}`}{current && " · You are here"}
            </span>
            <span className="map-name">{displayName(name)}</span>
          </button>;
        })}
      </div>
    </div>}
    <p className="map-hint" id={instructions}>
      Choose a place to travel. With a keyboard, browse with the arrow keys and travel with Enter.
    </p>
  </div>;
}

const REDUCED_MOTION = typeof window !== "undefined" && window.matchMedia
  && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const curve = d3.linkHorizontal().x(node => node.y).y(node => node.x);
const CLOSEST = 2;

// Every loaded place as a dot on curved links. Drag or scroll to move and
// zoom; the same arrow keys browse it, and Enter travels.
function WholeWorld({ control, world, here, fitted, onJump, onMoved, instructions }) {
  const [row, setRow] = useState(WORLD_ROW);
  const layout = useMemo(() => worldLayout(world, here, fitted ? row : WORLD_ROW), [world, here, fitted, row]);
  const svg = useRef(null), canvas = useRef(null), behavior = useRef(null), marker = useRef(null);
  const wasFitted = useRef(fitted);
  wasFitted.current = fitted;
  const [cursor, setCursor] = useState(here);
  const focusMarker = useRef(false);
  useLayoutEffect(() => { setCursor(here); }, [here]);

  const size = () => svg.current.getBoundingClientRect();
  const show = transform => d3.select(svg.current).call(behavior.current.transform, transform);
  function fit() {
    const { width, height } = size();
    if (!width || !height) return;
    // First the rows that suit this viewport; the redrawn tree then fits.
    const suited = fittingRow(layout, width, height);
    if (Math.abs(suited - row) > 0.25) { setRow(suited); if (wasFitted.current) return; }
    const { k, x, y } = fitTransform(layout.box, width, height);
    behavior.current.scaleExtent([Math.min(k, 1) * 0.9, CLOSEST]);
    show(d3.zoomIdentity.translate(x, y).scale(k));
  }
  function center(name, k) {
    const node = layout.nodes.find(candidate => candidate.data.name === name);
    const { width, height } = size();
    if (!node || !width) return;
    const scale = k ?? Math.max(d3.zoomTransform(svg.current).k, 0.8);
    show(d3.zoomIdentity.translate(width / 2 - node.y * scale, height / 2 - node.x * scale).scale(scale));
  }

  useLayoutEffect(() => {
    const element = d3.select(svg.current);
    behavior.current = d3.zoom().scaleExtent([0.02, CLOSEST]).on("zoom", event => {
      canvas.current.setAttribute("transform", event.transform);
      svg.current.style.setProperty("--map-k", event.transform.k);
      // Names crowd each other when small; the dots and the trail still read.
      svg.current.classList.toggle("map-far", event.transform.k < 0.55);
      if (event.sourceEvent) onMoved();
    });
    element.call(behavior.current).on("dblclick.zoom", null);
    // The fitting scale bounds how far out the wheel can go.
    const { width, height } = size();
    if (width && height) behavior.current.scaleExtent([Math.min(fitTransform(layout.box, width, height).k, 1) * 0.9, CLOSEST]);
    if (wasFitted.current) fit(); else center(here, 0.8);
    // A fitted world stays fitted when the window or the text size changes.
    const resize = new ResizeObserver(() => { if (wasFitted.current) fit(); });
    resize.observe(svg.current);
    return () => { resize.disconnect(); element.on(".zoom", null); };
  }, [layout]);

  useEffect(() => {
    if (!focusMarker.current) return;
    focusMarker.current = false;
    marker.current?.focus({ preventScroll: true });
    // Browsing by keyboard brings a dot outside the view into it.
    const area = size(), dot = marker.current?.getBoundingClientRect();
    if (dot && (dot.left < area.left || dot.right > area.right || dot.top < area.top || dot.bottom > area.bottom)) center(cursor);
  }, [cursor]);

  if (control) control.current = {
    fit,
    find: () => center(here, 0.8),
    // False when already at the closest dots: the caller opens the cards.
    zoom(factor) {
      const k = d3.zoomTransform(svg.current).k;
      if (factor > 1 && k >= CLOSEST * 0.99) return false;
      d3.select(svg.current).call(behavior.current.scaleBy, factor);
      return true;
    },
  };

  function browse(event, node) {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onJump(node.data.name, nodeAddress(node.data)); return; }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const next = mapNeighbor(node, event.key);
    if (next) { focusMarker.current = true; setCursor(next.data.name); }
  }

  return <svg className={`map-world${REDUCED_MOTION ? " map-still" : ""}`} ref={svg} role="group" aria-label="The whole world">
    <g ref={canvas}>
      <g className="map-links" aria-hidden="true">
        {layout.links.map(link => <path key={link.target.data.name} d={curve(link)}
          className={layout.trail.has(link.target.data) ? "map-trail" : undefined} vectorEffect="non-scaling-stroke" />)}
      </g>
      {layout.nodes.map(node => {
        const { name, level } = node.data;
        const current = name === here, active = name === cursor;
        const radius = (DOT_RADIUS[level] || 7) * layout.dot;
        const seal = mapSealLabel(node);
        const leaf = !node.children;
        return <g key={name} className={`map-dot${layout.trail.has(node.data) ? " map-on-trail" : ""}`}
          transform={`translate(${node.y},${node.x})`} role="button" tabIndex={active ? 0 : -1}
          ref={active ? marker : undefined} aria-current={current ? "location" : undefined}
          aria-label={`${level}${seal ? ` · ${seal}` : ""}${current ? " · You are here" : ""}: ${displayName(name)}`}
          aria-describedby={instructions}
          onClick={() => onJump(name, nodeAddress(node.data))} onKeyDown={event => browse(event, node)}>
          <circle r={radius} />
          {nodeMark(node.data) !== null && <circle className="map-mark" r={radius + 4 * layout.dot} vectorEffect="non-scaling-stroke" />}
          {current && <circle className="map-here" r={radius + 8 * layout.dot} vectorEffect="non-scaling-stroke" />}
          <text x={leaf ? radius + 6 : 0} y={leaf ? 0 : -radius - 6} textAnchor={leaf ? "start" : "middle"}
            dominantBaseline={leaf ? "middle" : "auto"}>{current ? "You are here" : displayName(name)}</text>
          <title>{name}</title>
        </g>;
      })}
    </g>
  </svg>;
}
