import {expect, test} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {enterUX, key, serveUX} from './ux-fixture.js';
import {acknowledgeCurrentStudy} from './study-fixture.js';

const samples = JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));
const keeper = samples[0].before.name;

// Counts the dots of the whole-world view that lie outside its frame.
const outside = page => page.evaluate(() => {
  const frame = document.querySelector('.map-world').getBoundingClientRect();
  return [...document.querySelectorAll('.map-world .map-dot')].filter(dot => {
    const box = dot.querySelector('circle').getBoundingClientRect();
    return box.left < frame.left - 1 || box.right > frame.right + 1 || box.top < frame.top - 1 || box.bottom > frame.bottom + 1;
  }).length;
});
const scrollsSideways = page => page.evaluate(() =>
  document.documentElement.scrollWidth > document.documentElement.clientWidth);

for (const width of [1024, 1440]) {
  test(`the whole world fits the map at ${width} px with curved links and no sideways scroll`, async ({page}) => {
    const server = await serveUX();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    try {
      await page.setViewportSize({width, height: 768});
      await enterUX(page, server, '/', keeper);
      const map = page.getByRole('group', {name: 'World map', exact: true});
      const tools = map.getByRole('toolbar', {name: 'Map view', exact: true});
      const wholeButton = tools.getByRole('button', {name: 'Whole world', exact: true});
      await expect(wholeButton).toHaveAttribute('aria-pressed', 'false');
      await wholeButton.click();
      await expect(wholeButton).toHaveAttribute('aria-pressed', 'true');
      const world = map.getByRole('group', {name: 'The whole world', exact: true});
      await expect(world).toBeVisible();
      const held = await (await page.request.get(server.url + '/world?depth=11', {headers: {'X-Beta-Key': 'nw_' + 'a'.repeat(32)}})).json();
      const count = place => 1 + (place.children || []).reduce((sum, child) => sum + count(child), 0);
      await expect(world.locator('.map-dot')).toHaveCount(count(held.world));
      await expect.poll(() => outside(page)).toBe(0);
      expect(await scrollsSideways(page)).toBe(false);
      // Relationships are drawn as curves, one for every place below the root.
      const links = await world.locator('path').evaluateAll(paths => paths.map(path => path.getAttribute('d')));
      expect(links.length).toBe(count(held.world) - 1);
      for (const d of links) expect(d).toMatch(/^M[^C]+C/);
      await expect(world.locator('.map-dot[aria-current="location"]')).toHaveCount(1);
      expect(errors).toEqual([]);
    } finally { await server.close(); }
  });
}

const cardsFit = map => map.locator('.map-viewport').evaluate(view => {
  const left = view.getBoundingClientRect().left;
  return view.scrollWidth === view.clientWidth && [...view.querySelectorAll('button')].every(card => {
    const box = card.getBoundingClientRect();
    return box.left >= left && box.right <= left + view.clientWidth;
  });
});

test('deep card maps keep their linked tree on desktop and follow keyboard browsing', async ({page}) => {
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 1920, height: 1080});
    await enterUX(page, server, '/', 'Distant Tide Nuclide');
    const map = page.getByRole('group', {name: 'World map', exact: true});
    const view = map.locator('.map-viewport');
    const here = view.locator('.map-place[aria-current]');
    const trail = view.locator('.map-links .map-trail');
    const particle = view.locator('.map-place').filter({hasText: 'Cedar Anchor Quark'}).locator('.map-scale');
    const labelFits = () => particle.evaluate(label =>
      label.clientHeight <= Math.ceil(parseFloat(getComputedStyle(label).lineHeight)) &&
      label.scrollWidth <= label.clientWidth);
    await expect(here).toContainText('Atom');
    await expect(particle).toBeVisible();
    await expect(particle).toHaveText('SubatomicParticle');
    await expect(trail.first()).toBeVisible();
    await expect.poll(labelFits).toBe(true);
    await expect(trail).toHaveCount(7);
    await expect(map.getByText(/Showing levels 3–11/)).toBeVisible();
    await expect.poll(() => cardsFit(map)).toBe(true);

    for (const width of [1440, 1180, 1097]) {
      await page.setViewportSize({width, height: 800});
      await expect(trail.first()).toBeVisible();
      await expect(here).toBeInViewport();
      await expect.poll(() => cardsFit(map)).toBe(true);
      await expect.poll(labelFits).toBe(true);
    }
    await here.focus();
    for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowLeft');
    const root = view.getByRole('button', {name: /Elder Reed Cosmos/});
    await expect(root).toBeFocused();
    await expect(root).toBeInViewport();
    await expect(page.locator('#node-name')).toHaveText('Distant Tide Nuclide');
    await map.getByRole('button', {name: 'Find me', exact: true}).click();
    await expect(here).toBeInViewport();
    await page.setViewportSize({width: 390, height: 844});
    await expect(view.locator('.map-links')).toBeHidden();
    await expect(here).toBeInViewport();
    await expect.poll(() => cardsFit(map)).toBe(true);
    // With room for all eleven columns, the full path returns.
    await page.setViewportSize({width: 2304, height: 1080});
    await expect(trail.first()).toBeVisible();
    await expect(trail).toHaveCount(9);
    await expect.poll(() => cardsFit(map)).toBe(true);
  } finally { await server.close(); }
});

test('cards fit their viewport and whole-world labels stay readable at the edges', async ({page}) => {
  const server = await serveUX();
  const widths = [1920, 1180, 1097, 390];
  try {
    await enterUX(page, server, '/', keeper);
    const map = page.getByRole('group', {name: 'World map', exact: true});
    const here = map.locator('.map-place[aria-current]');
    await expect(here).toHaveAttribute('title', /^Position [0-9]+$/);
    for (const width of widths) {
      await page.setViewportSize({width, height: 800});
      await expect.poll(() => cardsFit(map)).toBe(true);
    }
    // At the top of this branch several ancestors used to print on one another.
    await map.getByRole('button', {name: 'Whole world', exact: true}).click();
    const world = map.locator('.map-world');
    const readable = () => world.evaluate(svg => {
      const frame = svg.getBoundingClientRect();
      const boxes = [...svg.querySelectorAll('.map-labels text')]
        .filter(label => getComputedStyle(label).visibility !== 'hidden').map(label => label.getBoundingClientRect());
      return boxes.length > 0 && boxes.every((box, i) =>
        box.left >= frame.left + 2 && box.right <= frame.right - 2 &&
        box.top >= frame.top + 2 && box.bottom <= frame.bottom - 2 &&
        boxes.slice(0, i).every(other => box.left >= other.right || other.left >= box.right ||
          box.top >= other.bottom || other.top >= box.bottom));
    });
    await expect(world.locator('.map-you')).toBeVisible();
    await expect.poll(readable).toBe(true);
    await world.locator('.map-dot[aria-label$=": Ashen Ember Sphere"] circle').first().click();
    await expect(world.locator('.map-you')).toHaveText('Ashen Ember Sphere · You are here');
    for (const width of widths) {
      await page.setViewportSize({width, height: 800});
      await expect(world.locator('.map-you')).toBeVisible();
      await expect(world.locator('.map-labels').getByText('Elder Reed Cosmos', {exact: true})).toBeVisible();
      await expect.poll(readable).toBe(true);
    }
    await world.locator('.map-dot[aria-current]').focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Space');
    await expect(world.locator('.map-you')).toHaveText('Elder Reed Cosmos · You are here');
    await expect.poll(readable).toBe(true);
  } finally { await server.close(); }
});

test('zooming steps between the whole world, the dots near the player and the cards', async ({page}) => {
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 1280, height: 800});
    await enterUX(page, server, '/', keeper);
    const map = page.getByRole('group', {name: 'World map', exact: true});
    const tools = map.getByRole('toolbar', {name: 'Map view', exact: true});
    const wholeButton = tools.getByRole('button', {name: 'Whole world', exact: true});
    const zoomIn = tools.getByRole('button', {name: 'Zoom in', exact: true});
    await expect(map.locator('.map-place[aria-current="location"]')).toBeVisible();
    await expect(zoomIn).toHaveAttribute('aria-disabled', 'true');
    await tools.getByRole('button', {name: 'Zoom out', exact: true}).click();
    const world = map.getByRole('group', {name: 'The whole world', exact: true});
    await expect(world).toBeVisible();
    await expect(map.locator('.map-place')).toHaveCount(0);
    await expect(wholeButton).toHaveAttribute('aria-pressed', 'false');
    await wholeButton.click();
    await expect(wholeButton).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => outside(page)).toBe(0);
    // Find me leaves the fitted view and brings the player's dot inside the frame.
    await tools.getByRole('button', {name: 'Find me', exact: true}).click();
    await expect(wholeButton).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => page.evaluate(() => {
      const frame = document.querySelector('.map-world').getBoundingClientRect();
      const dot = document.querySelector('.map-world .map-dot[aria-current="location"]').getBoundingClientRect();
      const x = dot.left + dot.width / 2, y = dot.top + dot.height / 2;
      return x > frame.left && x < frame.right && y > frame.top && y < frame.bottom;
    })).toBe(true);
    // Zooming in far enough returns to the cards near the player.
    for (let step = 0; step < 12 && await world.count(); step++) await zoomIn.click();
    await expect(world).toHaveCount(0);
    await expect(map.locator('.map-place[aria-current="location"]')).toBeVisible();
  } finally { await server.close(); }
});

test('a dot in the whole world travels there by pointer and by keyboard', async ({page}) => {
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 1280, height: 800});
    await enterUX(page, server, '/', keeper);
    const map = page.getByRole('group', {name: 'World map', exact: true});
    await map.getByRole('button', {name: 'Whole world', exact: true}).click();
    const world = map.getByRole('group', {name: 'The whole world', exact: true});
    const here = world.locator('.map-dot[aria-current="location"]');
    await expect(here).toHaveAttribute('tabindex', '0');
    const before = await page.locator('#node-name').getAttribute('title');
    // Up the tree with the keyboard, then travel with Enter.
    await here.focus();
    await page.keyboard.press('ArrowLeft');
    const parent = world.locator('.map-dot:focus');
    await expect(parent).toHaveCount(1);
    await expect(parent).not.toHaveAttribute('aria-current', 'location');
    await page.keyboard.press('Enter');
    await expect(page.locator('#node-name')).not.toHaveAttribute('title', before);
    const arrived = await page.locator('#node-name').getAttribute('title');
    await expect(world.locator('.map-dot[aria-current="location"]')).toHaveCount(1);
    // Back by pointer: the dot for the place we left.
    await world.locator('.map-dot').filter({has: page.locator(`title:text-is(${JSON.stringify(before)})`)}).locator('circle').first().click();
    await expect(page.locator('#node-name')).toHaveAttribute('title', before);
    expect(arrived).not.toBe(before);
  } finally { await server.close(); }
});

test('whole-world search travels by position or name and respects seal thresholds at phone width', async ({page}) => {
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 1173, height: 751});
    await enterUX(page, server, '/', 'Ashen Ember Sphere');
    const map = page.locator('.map-view');
    await map.getByRole('button', {name: 'Whole world', exact: true}).click();
    // At the width of the playtest the old minimum column width left just two names.
    await expect.poll(() => map.locator('.map-labels text').count()).toBeGreaterThan(2);
    const search = map.locator('.map-tools').getByRole('button', {name: 'Search', exact: true});
    const dialog = map.locator('.map-search');
    const query = dialog.getByRole('searchbox', {name: 'Place name or position digits'});
    await search.click();
    await expect(query).toBeFocused();
    await query.fill('000');
    await expect(dialog.getByRole('status')).toHaveText('No matching places.');
    await query.press('Escape');
    await expect(search).toBeFocused();
    await expect(page.locator('#node-name')).toHaveText('Ashen Ember Sphere');
    await page.setViewportSize({width: 320, height: 844});
    await page.evaluate(() => document.documentElement.style.fontSize = '32px');
    await expect(map.locator('.map-world')).toBeVisible();
    expect(await scrollsSideways(page)).toBe(false);
    await page.evaluate(() => document.documentElement.style.fontSize = '');
    await page.setViewportSize({width: 390, height: 844});
    await search.click();
    await expect(query).toHaveValue('');
    await query.fill('144');
    const galaxy = dialog.getByRole('button', {name: /Weathered Pilgrim Stream.*144/});
    await expect(galaxy).toBeVisible();
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await query.press('Tab');
    await expect(galaxy).toBeFocused();
    await galaxy.press('Enter');
    await expect(page.locator('#node-name')).toHaveText('Weathered Pilgrim Stream');
    await expect(dialog).toBeHidden();
    expect(await scrollsSideways(page)).toBe(false);
    await search.click();
    await query.fill('thorn loom');
    await dialog.getByRole('button', {name: /Lucent Thorn Loom.*Beyond a seal/}).click();
    await expect(page.locator('#node-name')).toHaveText('Mossbound Orchard Alcove');
    await expect(page.locator('#node-level')).toHaveText('Room · sealed · you are outside');
  } finally { await server.close(); }
});

test('the retired /map address opens the World map of the one client', async ({page}) => {
  const server = await serveUX();
  try {
    await enterUX(page, server, '/map', keeper);
    await expect(page.getByRole('group', {name: 'World map', exact: true})).toBeVisible();
    await expect(page.locator('#node-name')).toHaveAttribute('title', keeper);
    await expect(page.locator('#graph')).toHaveCount(0);
    for (const gone of ['/explorer.js', '/map.css', '/nodeart-global.js']) {
      expect((await page.request.get(server.url + gone, {headers: {'X-Beta-Key': 'nw_' + 'a'.repeat(32)}})).status()).toBe(404);
    }
    await expect(page.getByRole('link', {name: 'Original explorer'})).toHaveCount(0);
  } finally { await server.close(); }
});

// A first arrival: no saved place or depth, so the browser holds the first six scales.
async function enterFresh(page, server, route) {
  await acknowledgeCurrentStudy(server.url, key);
  await page.addInitScript(key => {
    localStorage.setItem('nw_beta_key', key); localStorage.setItem('nw_seen_intro', '1');
    localStorage.setItem('nw_player_name', 'UX traveler'); localStorage.setItem('nw_sound_muted','1');
  }, key);
  await page.goto(server.url + route);
}
const scale = page => page.evaluate(() => Number(document.querySelector('.map-world').style.getPropertyValue('--map-k')));

test('a new player\'s Whole world loads every place, not only the depth already in hand', async ({page}) => {
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 1280, height: 800});
    const depths = [];
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.pathname === '/world') depths.push(url.searchParams.get('depth'));
    });
    await enterFresh(page, server, '/map');
    const map = page.getByRole('group', {name: 'World map', exact: true});
    await expect(map.locator('.map-place[aria-current="location"]')).toBeVisible();
    const headers = {'X-Beta-Key': 'nw_' + 'a'.repeat(32)};
    const count = place => 1 + (place.children || []).reduce((sum, child) => sum + count(child), 0);
    const full = count((await (await page.request.get(server.url + '/world?depth=11', {headers})).json()).world);
    const place = await page.locator('#node-name').getAttribute('title');
    depths.length = 0;
    await map.getByRole('button', {name: 'Whole world', exact: true}).click();
    const world = map.getByRole('group', {name: 'The whole world', exact: true});
    await expect(world.locator('.map-dot')).toHaveCount(full);
    expect(full).toBeGreaterThan(1000);
    expect(depths).toContain('11');
    await expect(map.getByRole('status')).toHaveText('');
    // The player has not moved, and the complete tree is still fitted to the frame.
    await expect(page.locator('#node-name')).toHaveAttribute('title', place);
    await expect(world.locator('.map-dot[aria-current="location"]')).toHaveCount(1);
    await expect.poll(() => outside(page)).toBe(0);
    expect(await scrollsSideways(page)).toBe(false);
    // The fitted tree uses the frame: at least half its width and half its height.
    const used = await page.evaluate(() => {
      const frame = document.querySelector('.map-world').getBoundingClientRect();
      const boxes = [...document.querySelectorAll('.map-world .map-dot > circle:first-of-type')].map(dot => dot.getBoundingClientRect());
      const left = Math.min(...boxes.map(box => box.left)), right = Math.max(...boxes.map(box => box.right));
      const top = Math.min(...boxes.map(box => box.top)), bottom = Math.max(...boxes.map(box => box.bottom));
      return {wide: (right - left) / frame.width, tall: (bottom - top) / frame.height};
    });
    expect(used.wide).toBeGreaterThan(0.5);
    expect(used.tall).toBeGreaterThan(0.5);
    // The upper scales stay large enough to choose with a pointer: travel to the root.
    const root = world.locator('.map-dot').first();
    const box = await root.locator('circle').first().boundingBox();
    await page.mouse.click(box.x + box.width / 2 + 8, box.y + box.height / 2 + 6);
    await expect(page.locator('#node-name')).not.toHaveAttribute('title', place);
    await expect(root).toHaveAttribute('aria-current', 'location');
  } finally { await server.close(); }
});

test('a failed read of the whole world says so and keeps the loaded places', async ({page}) => {
  const server = await serveUX();
  try {
    await enterFresh(page, server, '/map');
    const map = page.getByRole('group', {name: 'World map', exact: true});
    await expect(map.locator('.map-place[aria-current="location"]')).toBeVisible();
    let refuse = true;
    await page.route(url => url.pathname === '/world' && url.searchParams.get('depth') === '11',
      route => refuse ? route.abort() : route.continue());
    const wholeButton = map.getByRole('button', {name: 'Whole world', exact: true});
    await wholeButton.click();
    const world = map.getByRole('group', {name: 'The whole world', exact: true});
    await expect(map.getByRole('status')).toContainText('The rest of the world could not be read.');
    const loaded = await world.locator('.map-dot').count();
    expect(loaded).toBeGreaterThan(10);
    refuse = false;
    await wholeButton.click();
    await expect(map.getByRole('status')).toHaveText('');
    expect(await world.locator('.map-dot').count()).toBeGreaterThan(loaded);
  } finally { await server.close(); }
});

test('zooming out of the fitted world never zooms in, and a drag stays where it is put', async ({page}) => {
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 1280, height: 800});
    await enterUX(page, server, '/', keeper);
    const map = page.getByRole('group', {name: 'World map', exact: true});
    const tools = map.getByRole('toolbar', {name: 'Map view', exact: true});
    await tools.getByRole('button', {name: 'Whole world', exact: true}).click();
    const world = map.getByRole('group', {name: 'The whole world', exact: true});
    await expect.poll(() => outside(page)).toBe(0);
    const fitted = await scale(page);
    await tools.getByRole('button', {name: 'Zoom out', exact: true}).click();
    await expect(tools.getByRole('button', {name: 'Whole world', exact: true})).toHaveAttribute('aria-pressed', 'false');
    await page.waitForTimeout(300);
    expect(await scale(page)).toBeLessThanOrEqual(fitted);
    await tools.getByRole('button', {name: 'Zoom in', exact: true}).click();
    await tools.getByRole('button', {name: 'Zoom in', exact: true}).click();
    await page.waitForTimeout(300);
    const closer = await scale(page);
    expect(closer).toBeGreaterThan(fitted);
    expect(closer).toBeLessThan(fitted * 3);
    // A wheel step out moves one step, not back to the player at a fixed scale.
    const frame = await world.boundingBox();
    await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(300);
    const wheeled = await scale(page);
    expect(wheeled).toBeLessThan(closer);
    // A drag moves the drawing by the drag and leaves it there.
    const before = await world.locator('.map-dot').first().locator('circle').first().boundingBox();
    await page.mouse.move(frame.x + 40, frame.y + frame.height - 30);
    await page.mouse.down();
    await page.mouse.move(frame.x + 140, frame.y + frame.height - 80, {steps: 5});
    await page.mouse.up();
    await page.waitForTimeout(300);
    const after = await world.locator('.map-dot').first().locator('circle').first().boundingBox();
    expect(after.x - before.x).toBeCloseTo(100, 0);
    expect(after.y - before.y).toBeCloseTo(-50, 0);
    expect(await scale(page)).toBeCloseTo(wheeled, 5);
  } finally { await server.close(); }
});

test('Find me returns the keyboard to the player\'s dot along with the view', async ({page}) => {
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 1280, height: 800});
    await enterUX(page, server, '/', keeper);
    const map = page.getByRole('group', {name: 'World map', exact: true});
    const tools = map.getByRole('toolbar', {name: 'Map view', exact: true});
    await tools.getByRole('button', {name: 'Zoom out', exact: true}).click();
    const world = map.getByRole('group', {name: 'The whole world', exact: true});
    const here = world.locator('.map-dot[aria-current="location"]');
    await here.focus();
    for (let step = 0; step < 5; step++) await page.keyboard.press('ArrowLeft');
    await expect(world.locator('.map-dot:focus')).not.toHaveAttribute('aria-current', 'location');
    await tools.getByRole('button', {name: 'Find me', exact: true}).click();
    await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
    await expect(here).toBeFocused();
    const inView = await page.evaluate(() => {
      const frame = document.querySelector('.map-world').getBoundingClientRect();
      const dot = document.activeElement.getBoundingClientRect();
      return dot.left > frame.left && dot.right < frame.right && dot.top > frame.top && dot.bottom < frame.bottom;
    });
    expect(inView).toBe(true);
  } finally { await server.close(); }
});

test('/map/ with a trailing slash opens the World map too', async ({page}) => {
  const server = await serveUX();
  try {
    await enterUX(page, server, '/map/', keeper);
    await expect(page.getByRole('group', {name: 'World map', exact: true})).toBeVisible();
  } finally { await server.close(); }
});

test('resizing the window keeps the place at the centre of the map in view', async ({page}) => {
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 1280, height: 800});
    await enterUX(page, server, '/', keeper);
    const map = page.getByRole('group', {name: 'World map', exact: true});
    const tools = map.getByRole('toolbar', {name: 'Map view', exact: true});
    await tools.getByRole('button', {name: 'Whole world', exact: true}).click();
    await expect.poll(() => outside(page)).toBe(0);
    await tools.getByRole('button', {name: 'Find me', exact: true}).click();
    // Where the player's dot sits, as a share of the frame.
    const where = () => page.evaluate(() => {
      const frame = document.querySelector('.map-world').getBoundingClientRect();
      const dot = document.querySelector('.map-world .map-dot[aria-current="location"] circle').getBoundingClientRect();
      return {x: (dot.left + dot.width / 2 - frame.left) / frame.width, y: (dot.top + dot.height / 2 - frame.top) / frame.height};
    });
    await expect.poll(async () => Math.abs((await where()).y - 0.5)).toBeLessThan(0.02);
    for (const [width, height] of [[1600, 900], [1920, 1080], [1024, 700], [1280, 800]]) {
      await page.setViewportSize({width, height});
      await expect.poll(async () => Math.abs((await where()).y - 0.5)).toBeLessThan(0.03);
      expect(Math.abs((await where()).x - 0.5)).toBeLessThan(0.03);
    }
    // The zoom itself is untouched, and the view was not handed back to the fitted world.
    await expect(tools.getByRole('button', {name: 'Whole world', exact: true})).toHaveAttribute('aria-pressed', 'false');
  } finally { await server.close(); }
});

test('zooming out from the cards loads every place too, and keeps the player\'s dot where it was', async ({page}) => {
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 1280, height: 800});
    await enterFresh(page, server, '/map');
    const map = page.getByRole('group', {name: 'World map', exact: true});
    await expect(map.locator('.map-place[aria-current="location"]')).toBeVisible();
    const headers = {'X-Beta-Key': 'nw_' + 'a'.repeat(32)};
    const count = place => 1 + (place.children || []).reduce((sum, child) => sum + count(child), 0);
    const full = count((await (await page.request.get(server.url + '/world?depth=11', {headers})).json()).world);
    // Hold the full tree back so the partial view and its loading line can be seen.
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route(url => url.pathname === '/world' && url.searchParams.get('depth') === '11', async route => {
      const response = await route.fetch(); await held; await route.fulfill({response});
    });
    await map.getByRole('button', {name: 'Zoom out', exact: true}).click();
    const world = map.getByRole('group', {name: 'The whole world', exact: true});
    await expect(map.getByRole('status')).toHaveText('Loading every place…');
    const here = world.locator('.map-dot[aria-current="location"] circle').first();
    const before = await here.boundingBox();
    expect(await world.locator('.map-dot').count()).toBeLessThan(full);
    release();
    await expect(world.locator('.map-dot')).toHaveCount(full);
    await expect(map.getByRole('status')).toHaveText('');
    const after = await here.boundingBox();
    expect(Math.abs(after.x + after.width / 2 - before.x - before.width / 2)).toBeLessThan(2);
    expect(Math.abs(after.y + after.height / 2 - before.y - before.height / 2)).toBeLessThan(2);
  } finally { await server.close(); }
});

test('after the window is widened, zooming out never zooms in and the names do not overlap', async ({page}) => {
  test.slow();
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 1024, height: 700});
    await enterUX(page, server, '/', keeper);
    const map = page.getByRole('group', {name: 'World map', exact: true});
    const tools = map.getByRole('toolbar', {name: 'Map view', exact: true});
    await tools.getByRole('button', {name: 'Whole world', exact: true}).click();
    await expect.poll(() => outside(page)).toBe(0);
    // The distance across the columns from the root to the player's dot follows the zoom alone.
    const span = () => page.evaluate(() => {
      const middle = dot => { const box = dot.getBoundingClientRect(); return box.left + box.width / 2; };
      return Math.abs(middle(document.querySelector('.map-world .map-dot[aria-current="location"] circle'))
        - middle(document.querySelector('.map-world .map-dot circle')));
    });
    const overlapping = () => page.evaluate(() => {
      const boxes = [...document.querySelectorAll('.map-world .map-labels text')].map(text => text.getBoundingClientRect())
        .filter(box => box.width && box.right > 0 && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight);
      return boxes.filter((a, i) => boxes.some((b, j) => i !== j
        && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)).length;
    });
    const fitted = await span();
    await tools.getByRole('button', {name: 'Zoom in', exact: true}).click();
    await expect.poll(span).toBeGreaterThan(fitted * 1.1);
    const kept = await span();
    await page.setViewportSize({width: 1920, height: 1080});
    // The wider frame fits the world at a closer zoom than the one in hand.
    await expect.poll(() => page.evaluate(() => document.querySelector('.map-world').getBoundingClientRect().width)).toBeGreaterThan(1200);
    expect(Math.abs(await span() - kept)).toBeLessThan(1);
    await tools.getByRole('button', {name: 'Zoom out', exact: true}).click();
    await page.waitForTimeout(400);
    expect(await span()).toBeLessThanOrEqual(kept + 1);
    await tools.getByRole('button', {name: 'Zoom in', exact: true}).click();
    await expect.poll(span).toBeGreaterThan(kept * 1.1);
    // Names are chosen again for the room the new frame leaves each row.
    await page.setViewportSize({width: 1280, height: 800});
    await tools.getByRole('button', {name: 'Whole world', exact: true}).click();
    await expect.poll(() => outside(page)).toBe(0);
    await tools.getByRole('button', {name: 'Find me', exact: true}).click();
    await expect.poll(overlapping).toBe(0);
    await page.setViewportSize({width: 1920, height: 1080});
    await expect.poll(() => page.evaluate(() => document.querySelector('.map-world').getBoundingClientRect().width)).toBeGreaterThan(1300);
    await page.waitForTimeout(400);
    expect(await overlapping()).toBe(0);
    // Narrowing with the zoom between two steps: room is judged at the zoom drawn, not the step.
    await page.setViewportSize({width: 1800, height: 900});
    await tools.getByRole('button', {name: 'Whole world', exact: true}).click();
    await expect.poll(() => outside(page)).toBe(0);
    await tools.getByRole('button', {name: 'Zoom in', exact: true}).click();
    await page.waitForTimeout(400);
    const frame = await map.getByRole('group', {name: 'The whole world', exact: true}).boundingBox();
    await page.mouse.move(frame.x + frame.width / 2 + 250, frame.y + 40);
    await page.mouse.down();
    await page.mouse.move(frame.x + frame.width / 2 - 250, frame.y + 40, {steps: 8});
    await page.mouse.up();
    await expect.poll(overlapping).toBe(0);
    await page.setViewportSize({width: 1600, height: 900});
    await page.waitForTimeout(600);
    expect(await overlapping()).toBe(0);
    // Between two zoom steps, the names that fit are still drawn, and a long
    // name never runs sideways into the next column's.
    const zoom = () => page.evaluate(() => +getComputedStyle(document.querySelector('.map-world .map-labels')).getPropertyValue('--map-k'));
    const names = () => page.evaluate(() => {
      const frame = document.querySelector('.map-world').getBoundingClientRect();
      return [...document.querySelectorAll('.map-world .map-labels text')].map(text => text.getBoundingClientRect())
        .filter(box => box.width && box.left >= frame.left && box.right <= frame.right && box.top >= frame.top && box.bottom <= frame.bottom).length;
    });
    for (const [width, height, least] of [[1440, 900, 15], [1280, 800, 10], [1000, 1100, 10]]) {
      await page.setViewportSize({width, height});
      await tools.getByRole('button', {name: 'Whole world', exact: true}).click();
      await expect.poll(() => outside(page)).toBe(0);
      const world = await map.getByRole('group', {name: 'The whole world', exact: true}).boundingBox();
      await page.mouse.move(world.x + world.width / 2, world.y + world.height / 2);
      const seen = [], clashes = [];
      for (let step = 0; step < 80 && await zoom() < 0.8; step++) {
        await page.mouse.wheel(0, -30);
        await page.waitForTimeout(60);
        const k = await zoom();
        if (k > 0.66 && k < 0.8) { seen.push(await names()); clashes.push(await overlapping()); }
      }
      expect(seen.length).toBeGreaterThan(1);
      expect(Math.min(...seen)).toBeGreaterThanOrEqual(least);
      expect(Math.max(...clashes)).toBe(0);
    }
  } finally { await server.close(); }
});
