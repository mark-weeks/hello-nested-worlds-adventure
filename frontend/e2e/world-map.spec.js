import {expect, test} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {enterUX, serveUX} from './ux-fixture.js';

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
