// Per-node generative art — every place in the multiverse has a visual
// identity of its own, drawn deterministically from (seed, node): the same
// node always paints the same, two nodes never paint alike, and the painting
// is a visual expression of what the node IS (properties) and what has
// HAPPENED to it (ripple pressure, causal effect marks, activity).
//
// Pure 2D canvas — no WebGL, no vendor key, no network. This is the
// always-present base layer of the scene; the fal.ai image, when available,
// is an enhancement washed over it. Shared verbatim by the React client
// (ES import), with Vitest
// determinism/distinctness tests in frontend/src/__tests__/nodeart.test.js.

// ── Deterministic randomness ────────────────────────────────────────────────

export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Level baselines ─────────────────────────────────────────────────────────
// Base hue (degrees) and form family per scale. The node's own hash swings
// the hue and every structural parameter, so siblings at the same level
// still read as different places.

const LEVEL_BASE = {
  Multiverse:          { hue: 262, family: "folds" },
  Universe:            { hue: 230, family: "filaments" },
  Galaxy:              { hue: 215, family: "spiral" },
  "Planetary System":  { hue: 190, family: "orbits" },
  Planet:              { hue: 150, family: "horizon" },
  Region:              { hue: 95,  family: "ridges" },
  Room:                { hue: 30,  family: "panels" },
  Object:              { hue: 45,  family: "sigil" },
  Molecule:            { hue: 175, family: "bonds" },
  Atom:                { hue: 205, family: "shells" },
  SubatomicParticle:   { hue: 285, family: "speckle" },
};

const BIOME_HUES = { tundra: 195, jungle: 130, desert: 45, ocean: 210,
                     volcanic: 15, temperate: 110, irradiated: 80,
                     mangrove: 155, glacial: 185, fungal: 275,
                     "salt flat": 60, "cloud forest": 140,
                     "basalt waste": 250, "reef shallows": 175,
                     grassland: 95 };

// ── Parameter derivation (pure — unit-tested) ───────────────────────────────

export function nodeArtParams(seed, node) {
  const props = node.properties || {};
  const base = LEVEL_BASE[node.level] || { hue: 220, family: "speckle" };
  // The identity key, not the name: the server sends it, and it is the
  // string this hash has always taken (ADR-041). A node built by hand
  // without one is keyed on its name.
  const h = hashString(`${seed}:${node.key || node.name}`);
  const rng = mulberry32(h);

  let hue = (base.hue + Math.floor(rng() * 70) - 35 + 360) % 360;
  if (props.biome in BIOME_HUES) hue = BIOME_HUES[props.biome];

  const pressure = Math.max(0, Math.min(1, node.ripple_score || 0));
  const danger = typeof props.danger_level === "number" ? props.danger_level : 0;

  return {
    family: base.family,
    prng: h,
    hue,
    // What has happened here bends how it looks:
    saturation: Math.round(38 + pressure * 42),        // pressure saturates
    jitter: (props.disturbed ? 2.5 : 0) + pressure * 4, // unrest shakes lines
    glitch: props.condition === "corrupted",            // matter mis-slices
    halo: !!props.stabilized,                           // settled places glow
    dangerVignette: danger >= 7,
    activity: Math.max(0, Math.min(48, node.activity || 0)), // trace etchings
    // Structural inputs per family:
    density: Math.round(3 + rng() * 6),
    count: Math.round(
      props.star_density ? 40 + (props.star_density / 500) * 160 :
      props.planet_count ? props.planet_count :
      props.bond_count ? props.bond_count :
      props.moons != null ? 3 + props.moons :
      props.exits ? 2 + props.exits * 2 :
      4 + rng() * 8),
    lighting: props.lighting || "",
    shape: props.shape || "",
    spin: props.spin || "",
    coherence: typeof props.coherence === "number" ? props.coherence : 0.6,
    atomicNumber: props.atomic_number || 8,
    // The node's atmosphere, drawn: its air/weather/sky/glow (whichever it
    // has) becomes a texture treatment — grain, streak direction, and a
    // warmth shift — so the same properties the sound plays and the voice
    // speaks are visible. Inscriptions are the permanent marks players cut.
    atmo: _atmosphere(props),
    inscriptions: Math.max(0, Math.min(30,
      typeof props.inscriptions === "number" ? props.inscriptions : 0)),
  };
}

const _ATMO_KEYS = ["air", "weather", "sky", "glow", "membrane", "dust",
                    "light_temper", "tendency"];

function _atmosphere(props) {
  for (const key of _ATMO_KEYS) {
    if (props && typeof props[key] === "string") {
      const r = mulberry32(hashString(`atmo:${key}:${props[key]}`));
      return {
        key,
        grain: 0.15 + r() * 0.5,          // particle density of the air
        drift: (r() - 0.5) * 1.6,          // streak slope: weather direction
        warmth: Math.round((r() - 0.5) * 18), // hue lean, warm vs cold
      };
    }
  }
  return null;
}

// ── Rendering ───────────────────────────────────────────────────────────────

function hsl(h, s, l, a = 1) {
  return `hsla(${h}, ${s}%, ${l}%, ${a})`;
}

// Where a galaxy's stars lie, by its born shape, as [x, y, big] offsets from
// the centre. Only spiral and barred spiral galaxies have arms: every other
// shape used to be drawn with two or three (an elliptical with one), so the
// drawing contradicted the shape Conditions names (round 5 playtest).
// `R` is the shorter side of the frame. Draws from `rng` in a fixed order.
export function galaxyStars(p, rng, R) {
  const stars = [];
  const TAU = Math.PI * 2;
  // Two uniform draws folded toward the middle: denser at the centre.
  const central = () => (rng() + rng()) / 2;
  const blob = (ox, oy, rx, ry) => {
    const a = rng() * TAU, r = Math.abs(central() * 2 - 1);
    return [ox + Math.cos(a) * r * rx, oy + Math.sin(a) * r * ry];
  };
  const shape = p.shape;
  const tilt = ((p.prng % 60) - 30) * Math.PI / 180;
  for (let i = 0; i < p.count; i++) {
    let x, y;
    if (shape === "spiral" || shape === "barred spiral" || !shape) {
      const arms = shape === "barred spiral" ? 2 : 2 + (p.prng % 2);
      const t = rng() * 5.2, arm = Math.floor(rng() * arms);
      if (shape === "barred spiral" && t < 1.3) {
        // The bar: a straight run of stars through the centre.
        const along = (rng() - 0.5) * R * 0.24;
        x = along; y = (rng() - 0.5) * R * 0.02;
      } else {
        const start = shape === "barred spiral" ? R * 0.12 : 0;
        const ang = t + (arm * TAU) / arms, r = start + (t / 5.2) * (R * 0.44 - start);
        x = Math.cos(ang) * r; y = Math.sin(ang) * r * 0.62;
      }
    } else if (shape === "ring") {
      const a = rng() * TAU, r = R * (0.3 + (rng() - 0.5) * 0.05);
      x = Math.cos(a) * r; y = Math.sin(a) * r * 0.62;
    } else if (shape === "irregular") {
      const clump = Math.floor(rng() * 5);
      const ca = clump * 2.4 + (p.prng % 7), cr = R * (0.08 + 0.06 * clump);
      [x, y] = blob(Math.cos(ca) * cr, Math.sin(ca) * cr * 0.7, R * 0.09, R * 0.07);
    } else if (shape === "lenticular") {
      // Edge-on: a thin spindle with a bulge.
      [x, y] = blob(0, 0, R * 0.42, R * 0.035);
      if (i % 4 === 0) [x, y] = blob(0, 0, R * 0.1, R * 0.08);
    } else if (shape === "shell") {
      if (i % 2 === 0) [x, y] = blob(0, 0, R * 0.16, R * 0.13);
      else {
        // Nested arcs, each a part of a circle, on alternating sides.
        const ring = 1 + Math.floor(rng() * 3), side = ring % 2 ? 0 : Math.PI;
        const a = side + (rng() - 0.5) * 2.2, r = R * (0.16 + ring * 0.085);
        x = Math.cos(a) * r; y = Math.sin(a) * r * 0.8;
      }
    } else if (shape === "tidal plume") {
      if (i % 3) [x, y] = blob(-R * 0.1, 0, R * 0.14, R * 0.11);
      else {
        // One long tail to one side, thinning and curving as it goes.
        const t = rng();
        x = -R * 0.1 + t * R * 0.52; y = -t * t * R * 0.16 + (rng() - 0.5) * R * 0.03 * (1 - t * 0.6);
      }
    } else if (shape === "double core") {
      const half = i % 2 ? 1 : -1;
      [x, y] = i % 5 === 0 ? blob(0, 0, R * 0.34, R * 0.2) : blob(half * R * 0.12, 0, R * 0.08, R * 0.07);
    } else if (shape === "threadwork") {
      // Thin strands crossing the frame, each a straight run of stars.
      const strand = Math.floor(rng() * 6), a = strand * 1.05 + (p.prng % 5) * 0.2;
      const along = (rng() - 0.5) * R * 0.8, off = (strand - 2.5) * R * 0.045;
      x = Math.cos(a) * along - Math.sin(a) * off; y = (Math.sin(a) * along + Math.cos(a) * off) * 0.7;
    } else {
      // Elliptical, and any shape not known here: a smooth oval, no structure.
      [x, y] = blob(0, 0, R * 0.36, R * 0.24);
    }
    if (shape !== "spiral" && shape !== "barred spiral" && shape) {
      const c = Math.cos(tilt), s = Math.sin(tilt);
      [x, y] = [x * c - y * s, x * s + y * c];
    }
    stars.push([x, y, rng() >= 0.9]);
  }
  return stars;
}

// The scale-native form alone: each level's own composition, shaped by the
// node's identity and structural properties. `tone(hue, saturation,
// lightness, alpha)` decides the colour, so one geometry serves two callers:
// the sigil paints it in the node's hue, and the scene renderer paints it in
// the light the place's material and air already resolved to (identity
// shapes structure there, never colour). Draws from `rng` in a fixed order.
export function drawScaleForm(ctx, W, H, p, rng, tone) {
  const jitter = () => (rng() - 0.5) * 2 * p.jitter;
  const cx = W / 2, cy = H / 2, R = Math.min(W, H);

  const FAMILIES = {
    folds() { // Multiverse: nested irregular rings, everything enfolding
      for (let i = p.density + 3; i > 0; i--) {
        ctx.beginPath();
        const r = (R * 0.46 * i) / (p.density + 3);
        for (let a = 0; a <= Math.PI * 2 + 0.1; a += 0.22) {
          const wobble = 1 + 0.12 * Math.sin(a * (2 + (i % 3)) + i) + jitter() / 80;
          const x = cx + Math.cos(a) * r * wobble;
          const y = cy + Math.sin(a) * r * wobble * 0.72;
          if (a === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = tone((p.hue + i * 9) % 360, p.saturation, 32 + i * 4, 0.5);
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
    },
    filaments() { // Universe: a cosmic web of strands and knots
      const pts = Array.from({ length: 9 + p.density }, () =>
        [rng() * W, rng() * H]);
      ctx.lineWidth = 0.8;
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
          if (d < R * 0.5) {
            ctx.beginPath();
            ctx.moveTo(pts[i][0] + jitter(), pts[i][1] + jitter());
            ctx.lineTo(pts[j][0] + jitter(), pts[j][1] + jitter());
            ctx.strokeStyle = tone(p.hue, p.saturation, 40, 0.75 - d / (R * 0.8));
            ctx.stroke();
          }
        }
      }
      for (const [x, y] of pts) {
        ctx.beginPath();
        ctx.arc(x, y, 1.6 + rng() * 2.2, 0, Math.PI * 2);
        ctx.fillStyle = tone(p.hue, p.saturation + 12, 62, 0.9);
        ctx.fill();
      }
    },
    spiral() { // Galaxy: the stars in the shape the galaxy was born with
      if (p.shape === "spiral" || !p.shape) {
        // Arms of stars, drawn as they always were.
        const arms = 2 + (p.prng % 2);
        for (let i = 0; i < p.count; i++) {
          const t = rng() * 5.2;
          const arm = Math.floor(rng() * arms);
          const ang = t + (arm * Math.PI * 2) / arms + jitter() / 22;
          const r = (t / 5.2) * R * 0.44;
          ctx.beginPath();
          ctx.arc(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r * 0.62, rng() < 0.9 ? 0.9 : 2.1, 0, Math.PI * 2);
          ctx.fillStyle = tone((p.hue + rng() * 40) % 360, p.saturation, 55 + rng() * 30, 0.85);
          ctx.fill();
        }
      } else for (const [x, y, big] of galaxyStars(p, rng, R)) {
        ctx.beginPath();
        ctx.arc(cx + x + jitter() / 22, cy + y, big ? 2.1 : 0.9, 0, Math.PI * 2);
        ctx.fillStyle = tone((p.hue + rng() * 40) % 360, p.saturation, 55 + rng() * 30, 0.85);
        ctx.fill();
      }
      // A ring's middle is dark; a double core has its two lights already.
      if (p.shape !== "ring" && p.shape !== "double core" && p.shape !== "irregular" && p.shape !== "threadwork") {
        const core = ctx.createRadialGradient(cx, cy, 1, cx, cy, R * 0.13);
        core.addColorStop(0, tone(p.hue, 30, 88, 0.9));
        core.addColorStop(1, tone(p.hue, 40, 40, 0));
        ctx.fillStyle = core;
        ctx.fillRect(0, 0, W, H);
      }
    },
    orbits() { // Planetary System: nested ellipses, bodies on them
      const n = Math.max(1, Math.min(12, p.count));
      for (let i = 1; i <= n; i++) {
        const rx = (R * 0.46 * i) / n, ry = rx * 0.4;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.strokeStyle = tone(p.hue, p.saturation, 34, 0.55);
        ctx.lineWidth = 0.8;
        ctx.stroke();
        const a = rng() * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry,
                1.6 + rng() * 2.6, 0, Math.PI * 2);
        ctx.fillStyle = tone((p.hue + i * 24) % 360, p.saturation + 15, 60);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(cx, cy, 5 + rng() * 3, 0, Math.PI * 2);
      ctx.fillStyle = tone(45, 80, 70);
      ctx.fill();
    },
    horizon() { // Planet: a limb of the world against its sky
      const horizonY = H * (0.55 + rng() * 0.2);
      for (let i = 0; i < 4; i++) { // sky bands
        ctx.fillStyle = tone((p.hue + 180 + i * 8) % 360, p.saturation - 8,
                            16 + i * 5, 0.5);
        ctx.fillRect(0, (horizonY / 4) * i + jitter(), W, horizonY / 4 + 2);
      }
      ctx.beginPath(); // the planet limb
      ctx.ellipse(cx, horizonY + R * 0.75, R * 1.05, R * 0.78, 0, Math.PI, 0);
      ctx.fillStyle = tone(p.hue, p.saturation + 8, 22);
      ctx.fill();
      ctx.beginPath(); // atmosphere line
      ctx.ellipse(cx, horizonY + R * 0.75, R * 1.05, R * 0.78, 0, Math.PI, 0);
      ctx.strokeStyle = tone(p.hue, p.saturation + 20, 60, 0.8);
      ctx.lineWidth = 1.6;
      ctx.stroke();
      for (let m = 0; m < Math.min(8, p.count); m++) { // moons
        ctx.beginPath();
        ctx.arc(W * (0.1 + rng() * 0.8), horizonY * (0.15 + rng() * 0.6),
                1.2 + rng() * 2, 0, Math.PI * 2);
        ctx.fillStyle = tone(0, 0, 78, 0.9);
        ctx.fill();
      }
    },
    ridges() { // Region: receding terrain lines
      const layers = 5 + (p.density % 3);
      for (let l = 0; l < layers; l++) {
        const baseY = H * (0.35 + (l / layers) * 0.6);
        ctx.beginPath();
        ctx.moveTo(0, H);
        let edge = baseY;
        for (let x = 0; x <= W; x += 8) {
          const y = edge = baseY
            + Math.sin(x / (26 + l * 9) + l * 7 + p.prng % 10) * (9 + l * 3)
            + jitter();
          ctx.lineTo(x, y);
        }
        // A width that is not a multiple of the step would otherwise leave
        // a wedge at the right edge: carry the last height to it.
        ctx.lineTo(W, edge);
        ctx.lineTo(W, H);
        ctx.closePath();
        ctx.fillStyle = tone((p.hue + l * 6) % 360, p.saturation,
                            10 + l * 5, 0.85);
        ctx.fill();
      }
    },
    panels() { // Room: rectilinear interior, one light source
      const cols = 3 + (p.count % 4);
      for (let i = 0; i < cols * 2; i++) {
        const x = rng() * W * 0.9, y = rng() * H * 0.7;
        const w = 20 + rng() * (W / cols), h = 24 + rng() * (H * 0.4);
        ctx.fillStyle = tone(p.hue, p.saturation - 10, 12 + rng() * 12, 0.9);
        ctx.fillRect(x + jitter(), y + jitter(), w, h);
        ctx.strokeStyle = tone(p.hue, p.saturation, 34, 0.6);
        ctx.strokeRect(x, y, w, h);
      }
      const lx = W * (0.2 + rng() * 0.6), ly = H * (0.1 + rng() * 0.25);
      const lum = { bright: 0.5, dim: 0.28, dark: 0.12, flickering: 0.38 }[p.lighting] ?? 0.3;
      const light = ctx.createRadialGradient(lx, ly, 2, lx, ly, R * 0.7);
      light.addColorStop(0, tone(42, 60, 75, lum));
      light.addColorStop(1, tone(42, 60, 40, 0));
      ctx.fillStyle = light;
      ctx.fillRect(0, 0, W, H);
    },
    sigil() { // Object: one made thing, centered
      const sides = 3 + (p.prng % 6);
      const r = R * 0.3;
      ctx.beginPath();
      for (let i = 0; i <= sides; i++) {
        const a = (i / sides) * Math.PI * 2 - Math.PI / 2;
        const rr = r * (1 + (i % 2) * (0.18 + rng() * 0.2));
        const x = cx + Math.cos(a) * rr + jitter();
        const y = cy + Math.sin(a) * rr + jitter();
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = tone(p.hue, p.saturation, 20, 0.95);
      ctx.fill();
      ctx.strokeStyle = tone(p.hue, p.saturation + 18, 55);
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.beginPath(); // the maker's mark
      ctx.arc(cx, cy, r * 0.28, 0, Math.PI * 2);
      ctx.strokeStyle = tone((p.hue + 40) % 360, p.saturation + 10, 62, 0.9);
      ctx.stroke();
    },
    bonds() { // Molecule: a committee of atoms voting by attraction
      const n = Math.max(3, Math.min(12, p.count));
      const pts = Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2 + rng() * 0.7;
        const r = R * (0.16 + rng() * 0.22);
        return [cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.8];
      });
      ctx.lineWidth = 1.4;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, k = (i + 2 + (p.prng % 3)) % n;
        for (const t of [j, k]) {
          ctx.beginPath();
          ctx.moveTo(pts[i][0] + jitter(), pts[i][1] + jitter());
          ctx.lineTo(pts[t][0] + jitter(), pts[t][1] + jitter());
          ctx.strokeStyle = tone(p.hue, p.saturation, 42, 0.7);
          ctx.stroke();
        }
      }
      for (const [x, y] of pts) {
        ctx.beginPath();
        ctx.arc(x, y, 3.4 + rng() * 3, 0, Math.PI * 2);
        ctx.fillStyle = tone((p.hue + rng() * 50) % 360, p.saturation + 12, 52);
        ctx.fill();
      }
    },
    shells() { // Atom: a certainty and a cloud
      const shells = Math.max(1, Math.min(7, Math.ceil(p.atomicNumber / 16)));
      for (let i = 1; i <= shells; i++) {
        ctx.beginPath();
        ctx.arc(cx, cy, (R * 0.42 * i) / shells, 0, Math.PI * 2);
        ctx.strokeStyle = tone(p.hue, p.saturation, 40, 0.5);
        ctx.lineWidth = 0.9;
        ctx.stroke();
        const a = rng() * Math.PI * 2; // an electron mid-thought
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * (R * 0.42 * i) / shells,
                cy + Math.sin(a) * (R * 0.42 * i) / shells,
                1.8, 0, Math.PI * 2);
        ctx.fillStyle = tone((p.hue + 30) % 360, 70, 68);
        ctx.fill();
      }
      const nucleus = ctx.createRadialGradient(cx, cy, 1, cx, cy, 9);
      nucleus.addColorStop(0, tone(p.hue, 60, 82));
      nucleus.addColorStop(1, tone(p.hue, 70, 38, 0.2));
      ctx.fillStyle = nucleus;
      ctx.fillRect(cx - 12, cy - 12, 24, 24);
    },
    speckle() { // SubatomicParticle: a rumor of position
      const spread = 1.15 - p.coherence * 0.7; // coherent = tight cloud
      for (let i = 0; i < 260; i++) {
        const a = rng() * Math.PI * 2;
        const r = Math.abs(rng() + rng() - 1) * R * 0.45 * spread;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.8,
                0.7 + rng() * 1.1, 0, Math.PI * 2);
        ctx.fillStyle = tone((p.hue + rng() * 60) % 360, p.saturation + 20,
                            50 + rng() * 35, 0.35 + p.coherence * 0.5);
        ctx.fill();
      }
    },
  };

  (FAMILIES[p.family] || FAMILIES.speckle)();
}

export function drawNodeArt(canvas, seed, node) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const W = canvas.width, H = canvas.height;
  const p = nodeArtParams(seed, node);
  const rng = mulberry32(p.prng);

  // Ground: a deep gradient in the node's own hue.
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, hsl(p.hue, p.saturation, 7));
  grad.addColorStop(1, hsl((p.hue + 25) % 360, p.saturation, 13));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  const cx = W / 2, cy = H / 2, R = Math.min(W, H);

  drawScaleForm(ctx, W, H, p, rng, hsl);

  // ── The node's atmosphere, made visible ──────────────────────────────────
  // The same air/weather/sky/glow the ambience plays and the voice speaks:
  // drifting grain whose density and slope belong to this atmosphere, and a
  // faint warmth wash leaning the palette warm or cold.
  if (p.atmo) {
    const g = p.atmo;
    ctx.fillStyle = hsl((p.hue + g.warmth + 360) % 360, p.saturation, 60, 0.05);
    ctx.fillRect(0, 0, W, H);
    const n = Math.round(30 + g.grain * 90);
    for (let i = 0; i < n; i++) {
      const x = rng() * W, y = rng() * H, len = 1 + g.grain * 6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + len, y + len * g.drift);
      ctx.strokeStyle = hsl((p.hue + g.warmth + 360) % 360, p.saturation - 10,
                            62 + rng() * 20, 0.10 + g.grain * 0.12);
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
  }

  // ── The marks the world has left ──────────────────────────────────────────
  if (p.halo) { // stabilized: a settled, symmetric ring
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.47, 0, Math.PI * 2);
    ctx.strokeStyle = hsl(165, 70, 62, 0.55);
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  if (p.dangerVignette) { // danger: the edges run hot
    const v = ctx.createRadialGradient(cx, cy, R * 0.35, cx, cy, R * 0.75);
    v.addColorStop(0, "rgba(0,0,0,0)");
    v.addColorStop(1, hsl(4, 75, 30, 0.5));
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
  }
  if (p.glitch) { // corrupted: slices of the image mis-remember their place
    for (let i = 0; i < 5; i++) {
      const y = rng() * H, h = 3 + rng() * 7, dx = (rng() - 0.5) * 26;
      const slice = ctx.getImageData(0, y, W, h);
      ctx.putImageData(slice, dx, y);
    }
  }
  // Activity etchings: every ~interaction leaves a small tick on the border.
  ctx.strokeStyle = hsl(p.hue, 30, 70, 0.6);
  ctx.lineWidth = 1;
  for (let i = 0; i < p.activity; i++) {
    const a = (i / 48) * Math.PI * 2;
    const r1 = R * 0.485, r2 = R * 0.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
    ctx.stroke();
  }
  // Inscriptions: the permanent marks players cut, drawn as tally strokes
  // in the lower-left corner — groups of five, the way walls keep count.
  if (p.inscriptions > 0) {
    ctx.strokeStyle = hsl((p.hue + 40) % 360, 45, 78, 0.85);
    ctx.lineWidth = 1.2;
    for (let i = 0; i < p.inscriptions; i++) {
      const group = Math.floor(i / 5), inGroup = i % 5;
      const gx = 8 + group * 16, gy = H - 16;
      ctx.beginPath();
      if (inGroup < 4) {
        ctx.moveTo(gx + inGroup * 3, gy);
        ctx.lineTo(gx + inGroup * 3, gy + 9);
      } else { // the fifth stroke crosses the four
        ctx.moveTo(gx - 2, gy + 8);
        ctx.lineTo(gx + 11, gy + 1);
      }
      ctx.stroke();
    }
  }
}
