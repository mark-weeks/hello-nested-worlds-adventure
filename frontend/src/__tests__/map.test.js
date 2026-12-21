import { describe, expect, it } from "vitest";
import { CLOSEST, fitView, mapLabelled, mapLayout, mapNames, mapNeighbor, mapPick, mapRadius, mapSealLabel, mapSearch, mapSqueeze, worldLayout, WORLD_ROW } from "../components/MapView.jsx";

// A place carries its name and, beside it, the address the server sent.
function place(path, remaining) {
  return {
    name: `Harbor ${path}`,
    address: path,
    children: remaining ? [1, 2, 3, 4].map(i => place(path + i, remaining - 1)) : [],
  };
}

describe("browsing the shared world map", () => {
  const world = place("1", 6);
  const here = "Harbor 1111111";

  it("opens the selected lineage and its siblings without drawing each of 5,461 places", () => {
    const map = mapLayout(world, here, here);
    expect(map.nodes).toHaveLength(25);
    expect(map.links).toHaveLength(24);
    expect(map.nodes.map(node => node.data.name)).toContain("Harbor 1111114");
    expect(map.nodes.map(node => node.data.name)).not.toContain("Harbor 1444444");
    expect(map.trail.size).toBe(7);
  });

  it("gives every marker in a column a full row, including across browsed branches", () => {
    const map = mapLayout(world, here, "Harbor 1444444");
    for (let depth = 0; depth < map.columns; depth++) {
      const centers = map.nodes.filter(node => node.depth === depth)
        .map(node => node.top).sort((a, b) => a - b);
      expect(centers[0]).toBeGreaterThanOrEqual(0.5);
      expect(centers.at(-1)).toBeLessThanOrEqual(map.rows - 0.5);
      for (let i = 1; i < centers.length; i++) {
        expect(centers[i] - centers[i - 1]).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("can browse into another branch without moving the player's marker", () => {
    let browsing = here;
    function browse(key) {
      const map = mapLayout(world, here, browsing);
      expect(map.nodes.some(node => node.data.name === here)).toBe(true);
      const cursor = map.nodes.find(node => node.data.name === map.cursor);
      const next = mapNeighbor(cursor, key);
      if (next) browsing = next.data.name;
    }
    for (let level = 0; level < 6; level++) browse("ArrowLeft");
    browse("ArrowRight");
    browse("ArrowDown");
    browse("ArrowDown");
    browse("ArrowUp");
    for (let level = 0; level < 5; level++) browse("ArrowRight");
    expect(browsing).toBe("Harbor 1211111");
    browse("ArrowRight"); // No destination below a leaf.
    expect(browsing).toBe("Harbor 1211111");
  });

  it("shows a connected group of levels and keeps hidden parents reachable", () => {
    const map = mapLayout(world, here, here, 5);
    expect([map.first, map.columns, map.total]).toEqual([2, 5, 7]);
    expect(map.links).toHaveLength(map.nodes.length - 1);
    for (const { source, target } of map.links) {
      expect(map.nodes).toContain(source);
      expect(target.left).toBe(source.left + 1);
      expect(target.left).toBeLessThan(map.columns);
    }
    const parent = mapNeighbor(map.nodes[0], "ArrowLeft");
    expect(parent.data.name).toBe("Harbor 11");
    const earlier = mapLayout(world, here, parent.data.name, 5);
    expect(earlier.first).toBe(0);
    expect(earlier.cursor).toBe(parent.data.name);
    expect(earlier.nodes.map(node => node.data.name)).toContain("Harbor 1");
  });

  it("marks the Room threshold and its descendants while keeping the whole branch navigable", () => {
    const grain = { name: "Grain", level: "Molecule" };
    const bowl = { name: "Bowl", level: "Object", children: [grain] };
    const vault = { name: "Vault", level: "Room", properties: { locked: true }, children: [bowl] };
    const porch = { name: "Porch", level: "Room", properties: { locked: false } };
    const ridge = { name: "Ridge", level: "Region", properties: { locked: true }, children: [vault, porch] };

    // Browse from outside, then revisit the same branch from inside. Entering
    // can succeed after the Room's puzzle is solved, while its lock trait stays.
    for (const here of [ridge.name, bowl.name]) {
      const { nodes } = mapLayout(ridge, here, grain.name);
      const places = Object.fromEntries(nodes.map(node => [node.data.name, node]));
      expect(mapSealLabel(places.Ridge)).toBeNull(); // Only a Room can guard entry.
      expect(mapSealLabel(places.Porch)).toBeNull();
      expect(mapSealLabel(places.Vault)).toBe("Seal threshold");
      expect(mapSealLabel(places.Bowl)).toBe("Beyond a seal");
      expect(mapSealLabel(places.Grain)).toBe("Beyond a seal");
      expect(mapNeighbor(places.Vault, "ArrowRight")).toBe(places.Bowl);
      expect(mapNeighbor(places.Grain, "ArrowLeft")).toBe(places.Bowl);
    }
  });
});

describe("seeing the whole world at once", () => {
  const world = place("1", 4);
  const here = "Harbor 1234";
  const screen = (node, view) => [node.y * view.k + view.x, node.x * view.q * view.k + view.y];

  it("lays out every place once, with the way back to the player's place marked", () => {
    const map = worldLayout(world, here);
    expect(map.nodes).toHaveLength(341);
    expect(map.links).toHaveLength(340);
    expect(map.leaves).toBe(256);
    expect([...map.trail].map(node => node.name)).toEqual(
      ["Harbor 1", "Harbor 12", "Harbor 123", "Harbor 1234"]);
  });

  it("fits every place inside the frame, for wide and tall frames and for thousands of leaves", () => {
    for (const depth of [4, 6]) { // 256 and 4,096 leaves
      const map = worldLayout(place("1", depth), "Harbor 1");
      for (const [width, height] of [[1440, 700], [1024, 560], [390, 600]]) {
        const view = fitView(map.box, width, height);
        expect(view.q).toBeLessThanOrEqual(1);
        // Check every point through its extrema, avoiding thousands of
        // separate matcher calls for the same four frame boundaries.
        const points = map.nodes.map(node => screen(node, view));
        const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
        expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
        expect(Math.max(...xs)).toBeLessThanOrEqual(width);
        expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
        expect(Math.max(...ys)).toBeLessThanOrEqual(height);
        // The tree uses the frame: its full width, and most of its height.
        expect(map.box.width * view.k).toBeCloseTo(width);
        expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(height * 0.8);
      }
    }
  });

  it("does not blow a single place up past the closest zoom", () => {
    const { box } = worldLayout(place("1", 0), "Harbor 1");
    const view = fitView(box, 1280, 800);
    expect(view.k).toBe(CLOSEST);
    expect(view.q).toBe(1);
    expect((box.x + box.width / 2) * view.k + view.x).toBeCloseTo(640);
    expect((box.y + box.height / 2) * view.k + view.y).toBeCloseTo(400);
  });

  it("releases the rows as the view zooms in, and never zooms a row apart while zooming out", () => {
    const map = worldLayout(place("1", 6), "Harbor 1");
    const fit = fitView(map.box, 1280, 700);
    expect(fit.q).toBeLessThan(0.05);
    expect(mapSqueeze(fit.k, fit)).toBeCloseTo(fit.q);
    expect(mapSqueeze(fit.k * 0.9, fit)).toBeCloseTo(fit.q);
    expect(mapSqueeze(fit.full, fit)).toBe(1);
    expect(mapSqueeze(CLOSEST, fit)).toBe(1);
    // On screen a row only ever grows with the zoom.
    let row = 0;
    for (let k = fit.k; k <= CLOSEST; k *= 1.1) {
      const tall = mapSqueeze(k, fit) * k;
      expect(tall).toBeGreaterThan(row);
      row = tall;
    }
    // A world that fits unsqueezed is never squeezed.
    const small = worldLayout(place("1", 1), "Harbor 1");
    expect(mapSqueeze(0.5, fitView(small.box, 1280, 700))).toBe(1);
  });

  it("keeps packed dots inside their own row and the upper scales at full size", () => {
    const map = worldLayout(place("1", 6), "Harbor 1");
    const { q } = fitView(map.box, 1280, 700);
    const leaf = map.nodes.find(node => !node.children);
    expect(mapRadius(leaf, q) * 2).toBeLessThanOrEqual(WORLD_ROW * q);
    expect(mapRadius(map.root, q)).toBeGreaterThan(mapRadius(leaf, q) * 5);
    expect(mapRadius(leaf, 1)).toBeGreaterThan(3);
  });

  it("names a place once it has room on screen, and always along the way to the player", () => {
    const map = worldLayout(world, here);
    const leaf = map.nodes.find(node => !node.children && !map.trail.has(node.data));
    const top = map.root.children[3];
    expect(mapLabelled(leaf, { k: 0.2, q: 1 }, map.trail)).toBe(false);
    expect(mapLabelled(leaf, { k: 1, q: 1 }, map.trail)).toBe(true);
    expect(mapLabelled(leaf, { k: 1, q: 0.1 }, map.trail)).toBe(false);
    // A tall branch can carry a name even at a narrow column spacing.
    expect(mapLabelled(top, { k: 0.3, q: 1 }, map.trail)).toBe(true);
    expect(mapLabelled(top, { k: 0.7, q: 1 }, map.trail)).toBe(true);
    expect(mapLabelled(map.nodes.find(node => node.data.name === here), { k: 0.01, q: 0.01 }, map.trail)).toBe(true);
  });

  it("leaves out a name that would run into one already drawn, never the player's or the trail's", () => {
    const map = worldLayout(world, here);
    // Columns of 136 px: every upper place has room by the column rule, yet long names of neighbours would meet.
    const view = { k: 0.68, q: 1 };
    const roomy = map.nodes.filter(node => mapLabelled(node, view, map.trail));
    const shown = mapNames(map, view, [here]);
    expect(shown.size).toBeGreaterThan(0);
    expect(shown.size).toBeLessThanOrEqual(roomy.length);
    for (const node of map.nodes) if (map.trail.has(node.data)) expect(shown.has(node)).toBe(true);
    // Upper places sit a column apart; two shown on nearby rows keep their names clear of each other.
    const upper = [...shown].filter(node => node.children && !map.trail.has(node.data));
    const width = node => node.data.name.length * 7.6;
    for (const a of upper) for (const b of upper) {
      if (a === b || Math.abs(a.x - b.x) * view.k >= 15.5) continue;
      expect(Math.abs(a.y - b.y) * view.k).toBeGreaterThanOrEqual((width(a) + width(b)) / 2 - 1);
    }
    // With the rows and columns wide open, every place is named.
    expect(mapNames(map, { k: 2, q: 1 }, [here]).size).toBe(map.nodes.length);
  });

  it("can search by position prefix or partial name, keeping exact matches ahead of a bounded list", () => {
    const { nodes } = worldLayout(world, here);
    expect(mapSearch(nodes, "   ")).toEqual({ results: [], count: 0 });
    const branch = mapSearch(nodes, " 12 ");
    expect(branch.results[0].data.name).toBe("Harbor 12");
    expect(branch.results).toHaveLength(8);
    expect(branch.count).toBe(85);
    expect(branch.results.every(node => node.data.address.startsWith("12"))).toBe(true);
    const exact = { data: { name: "Harbor-888", address: "1999" } };
    const hits = mapSearch([...nodes, exact], " HARboR ");
    expect(hits.results[0]).toBe(exact);
    expect(hits.results).toHaveLength(8);
    expect(hits.count).toBe(342);
    // Digits in a legacy stored name never supply an address.
    expect(mapSearch([exact], "888").count).toBe(0);
    expect(mapSearch([exact], "1999").results).toEqual([exact]);
  });

  it("picks the nearest dot in reach of the pointer, and nothing in empty space", () => {
    const map = worldLayout(world, here);
    const at = { k: 1, q: 1, x: 100, y: 400 };
    const target = map.nodes.find(node => node.data.name === "Harbor 1421");
    const [x, y] = screen(target, at);
    expect(mapPick(map, at, x + 9, y - 6).data.name).toBe("Harbor 1421");
    expect(mapPick(map, at, x + 60, y)).toBe(null);
    // Squeezed and far out, an upper place keeps its reach and a packed leaf has none to spare.
    const far = { k: 0.3, q: 0.05, x: 100, y: 400 };
    const [rx, ry] = screen(map.root, far);
    expect(mapPick(map, far, rx + 10, ry).data.name).toBe("Harbor 1");
    const leaf = map.nodes.find(node => !node.children && !map.trail.has(node.data));
    const [lx, ly] = screen(leaf, far);
    const picked = mapPick(map, far, lx + 10, ly);
    expect(picked).toBe(null);
  });
});
