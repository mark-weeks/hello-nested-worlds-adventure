// Behavior tests for the shared scene renderer: motion runs on a frame counter,
// so the same served node draws the same frame everywhere and nothing reads
// the wall clock. The browser surface is stubbed with a recording 2D context.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ART_SOURCE, startSensory } from "../../../static/sensory.js";
import { drawScaleForm, mulberry32, nodeArtParams } from "../../../static/nodeart.js";

let nextFrame;
function recordingContext(log) {
  const gradient = () => ({ addColorStop: (...a) => log.push(["stop", ...a]) });
  return new Proxy({}, {
    get: (_, key) => (key === "createLinearGradient" || key === "createRadialGradient")
      ? (...a) => { log.push([key, ...a]); return gradient(); }
      : (...a) => { log.push([key, ...a.map(v => (typeof v === "object" ? "obj" : v))]); },
    set: (_, key, value) => { log.push(["set", key, typeof value === "object" ? "obj" : value]); return true; },
  });
}
function canvasFor(log) {
  return { width: 0, height: 0, getContext: () => recordingContext(log),
           getBoundingClientRect: () => ({ width: 320, height: 180 }) };
}
beforeAll(() => {
  const frames = [];
  nextFrame = () => { const pending = frames.splice(0); for (const cb of pending) cb(); };
  globalThis.requestAnimationFrame = cb => { frames.push(cb); return frames.length; };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.ResizeObserver = class { constructor(cb) { this.cb = cb; } observe() {} disconnect() {} };
  globalThis.document = { hidden: false };
  globalThis.devicePixelRatio = 1;
  globalThis.Image = class { set src(_) {} };
  globalThis.performance = { now: () => { throw new Error("the renderer read the wall clock"); } };
});

const node = { name: "Elder River Instrument-11111111", level: "Object", senses: {
  texture: "filament", material: "woven light", atmosphere: "dust", polarity: 1, echo: 9,
  energy: .4, woven: true, memory: "3fa9", scar: 2, light: "#efc07b", shadow: "#071b24" } };

function render(frames, transients = () => []) {
  const log = [];
  const stop = startSensory(canvasFor(log), node, { transients });
  for (let i = 0; i < frames; i++) nextFrame();
  stop();
  return log;
}

describe("scene artwork credits", () => {
  it.each([
    [undefined, "/media/places/gallery-v1.png", ART_SOURCE.bundled],
    ["https://art.example/scene.png", null, ART_SOURCE.generated],
  ])("credits the painted background for image URL %s and bundled plate %s", (imageUrl, plate, expected) => {
    const images = [];
    vi.stubGlobal("Image", class {
      width = 320;
      height = 180;
      constructor() { images.push(this); }
    });
    const log = [];
    const credits = [];
    const place = { ...node, senses: { ...node.senses, plate } };
    const stop = startSensory(canvasFor(log), place, {
      imageUrl,
      onArtSource: text => credits.push({ text, painted: log.some(([op]) => op === "drawImage") }),
    });
    try {
      // An image still loading or one that never loads leaves the local art.
      expect(images[0].src).toBe(imageUrl || plate);
      expect(credits).toEqual([{ text: ART_SOURCE.drawn, painted: false }]);
      const loaded = images[0].onload;
      loaded();
      expect(credits.at(-1)).toEqual({ text: expected, painted: true });
      nextFrame();
      stop();
      loaded();  // A late callback from a closed scene cannot change its credit.
      expect(credits).toHaveLength(2);
    } finally {
      stop();
      vi.unstubAllGlobals();
    }
  });

  it("clears the credit when there is no drawing context", () => {
    const onArtSource = vi.fn();
    startSensory({ getContext: () => null }, node, { onArtSource })();
    expect(onArtSource).toHaveBeenCalledWith("");
  });
});

describe("scene renderer determinism", () => {
  it("draws the same frame for the same served node without reading the clock", () => {
    const first = render(0), again = render(0);
    expect(first.length).toBeGreaterThan(50);
    expect(again).toEqual(first);
    expect(render(40)).toEqual(render(40));
  });

  it("keeps every alpha within range, including a fully energised glow", () => {
    const charged = { ...node, senses: { ...node.senses, energy: 1 } };
    const log = [];
    const stop = startSensory(canvasFor(log), charged, {});
    stop();
    const alphas = log.filter(e => e[0] === "set" && e[1] === "globalAlpha").map(e => e[2]);
    expect(alphas.length).toBeGreaterThan(5);
    expect(alphas.every(a => a >= 0 && a <= 1)).toBe(true);
  });

  it("advances motion by frame, so later frames differ from the first", () => {
    expect(render(40)).not.toEqual(render(0));
  });

  it("progresses a transient from the frame it first appears, not from wall time", () => {
    const ripple = { kind: "ripple", strength: 1, duration: 1000, startedAt: 123456789 };
    const withRipple = render(10, () => [ripple]);
    const without = render(10);
    expect(withRipple.length).toBeGreaterThan(without.length);
    // A one-second ripple is drawn on frames 0..60 and never again, whatever startedAt says.
    const spent = render(70, () => [ripple]);
    const ellipses = log => log.filter(e => e[0] === "ellipse").length;
    expect(ellipses(spent) - ellipses(render(70))).toBe(61);
  });
});

describe("the drawn scene's subject", () => {
  const senses = { texture: "mineral", atmosphere: "still", polarity: 1, echo: 0, energy: 0, light: "#c8d2e0", shadow: "#101828" };
  const place = (name, level, properties = {}) => ({ name, key: name, level, properties, senses });
  function frame(target, seed = 382) {
    const log = [];
    startSensory(canvasFor(log), target, { seed })();
    return log;
  }
  const shape = log => log.filter(([op]) => ["arc", "ellipse", "lineTo", "fillRect", "strokeRect"].includes(op))
    .map(e => e.join(","));

  it("draws each scale's own form under the same conditions", () => {
    const levels = ["Multiverse", "Universe", "Galaxy", "Planetary System", "Planet", "Region",
      "Room", "Object", "Molecule", "Atom", "SubatomicParticle"];
    const frames = levels.map(level => JSON.stringify(shape(frame(place("Same Name-11", level)))));
    expect(new Set(frames).size).toBe(levels.length);
  });

  it("draws two places of one scale differently, and one place the same every time", () => {
    const a = shape(frame(place("Emberglass Vault-1121", "Room")));
    const b = shape(frame(place("Saltfall Archive-1122", "Room")));
    expect(a).not.toEqual(b);
    expect(shape(frame(place("Emberglass Vault-1121", "Room")))).toEqual(a);
    expect(shape(frame(place("Emberglass Vault-1121", "Room"), 7))).not.toEqual(a);
  });

  it("carries Region ridges to the right edge at a width the step does not divide", () => {
    const log = [];
    const region = place("Distant Tide Wilds-112", "Region");
    const p = nodeArtParams(382, region);
    const W = 359.27, H = 240;
    drawScaleForm(recordingContext(log), W, H, p, mulberry32(p.prng), () => "#000");
    const lines = log.filter(([op]) => op === "lineTo");
    const closes = lines.map((line, i) => [line, lines[i - 1]]).filter(([line]) => line[1] === W && line[2] === H);
    expect(closes.length).toBeGreaterThanOrEqual(5);
    // Each layer reaches the edge at its last sampled height before dropping to the floor.
    for (const [, before] of closes) {
      expect(before[1]).toBe(W);
      expect(before[2]).toBeLessThan(H);
    }
  });

  it("paints the unmoving form once per canvas size and copies it each frame", () => {
    const spare = [], main = [];
    vi.stubGlobal("document", { hidden: false, createElement: () => canvasFor(spare) });
    try {
      const stop = startSensory(canvasFor(main), place("Emberglass Vault-1121", "Room"), { seed: 382 });
      const painted = spare.length;
      for (let i = 0; i < 5; i++) nextFrame();
      stop();
      expect(painted).toBeGreaterThan(10);
      expect(spare.length).toBe(painted);
      expect(main.filter(([op]) => op === "drawImage").length).toBe(6);
      expect(main.some(([op]) => op === "strokeRect")).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reads structural properties into the form", () => {
    const orbits = n => frame(place("Still Echo Retinue-1111", "Planetary System", { planet_count: n }))
      .filter(([op]) => op === "ellipse").length;
    expect(orbits(9) - orbits(3)).toBe(6);
  });

  it("takes its colour only from the place's resolved light and shadow, never from identity", () => {
    const colours = target => frame(target)
      .filter(e => e[0] === "set" && /Style$/.test(e[1]) && typeof e[2] === "string").map(e => e[2]);
    const form = colours(place("Emberglass Vault-1121", "Room")).filter(c => c.startsWith("rgba("));
    expect(form.length).toBeGreaterThan(5);
    for (const colour of form) {
      const [r, g, b] = colour.slice(5).split(",").map(Number);
      expect(r).toBeGreaterThanOrEqual(0x10); expect(r).toBeLessThanOrEqual(0xc8);
      expect(g).toBeGreaterThanOrEqual(0x18); expect(g).toBeLessThanOrEqual(0xd2);
      expect(b).toBeGreaterThanOrEqual(0x28); expect(b).toBeLessThanOrEqual(0xe0);
    }
    expect(colours(place("Emberglass Vault-1121", "Room")).some(c => c.startsWith("hsl"))).toBe(false);
    // Another place of the same scale and conditions uses the same palette.
    const palette = list => [...new Set(list)].sort();
    expect(palette(colours(place("Saltfall Archive-1122", "Object"))))
      .toEqual(palette(colours(place("Emberglass Vault-1121", "Object"))));
  });

  it("leaves the form out once a painted background has loaded", () => {
    const images = [];
    vi.stubGlobal("Image", class { width = 320; height = 180; constructor() { images.push(this); } });
    try {
      const log = [];
      const stop = startSensory(canvasFor(log), place("Emberglass Vault-1121", "Room"), { imageUrl: "https://art.example/s.png" });
      images[0].onload();
      const from = log.length; nextFrame(); stop();
      const after = log.slice(from);
      expect(after.some(([op]) => op === "drawImage")).toBe(true);
      expect(after.some(([op]) => op === "strokeRect")).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });
});
