import {expect, test} from '@playwright/test';
import {enterUX, serveUX} from './ux-fixture.js';

test('nearby cards fit without clipping the top row when the map changes width', async ({page}) => {
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 1280, height: 714});
    await enterUX(page, server, '/', 'Fallow Orchard Barrens');
    const frame = page.locator('.map-viewport');
    const here = frame.locator('.map-place[aria-current]');
    const garland = frame.getByRole('button', {name: /Verdant Shadow Garland/});
    // At 150% browser zoom the card used to show only its last word.
    for (const [width, height] of [[1280, 714], [1920, 1072], [1280, 714]]) {
      await page.setViewportSize({width, height});
      await expect(garland).toBeInViewport({ratio: 1});
      await expect(here).toBeInViewport({ratio: 1});
      await expect.poll(() => frame.evaluate(view => view.scrollHeight - view.clientHeight)).toBe(0);
    }

    // The stacked list needs vertical scrolling. Keep the choice fully in
    // view and allow the keyboard to reach the root and return here.
    await page.setViewportSize({width: 390, height: 844});
    await expect(frame).toHaveClass(/map-stacked/);
    await expect(here).toBeInViewport({ratio: 1});
    await here.focus();
    for (let level = 0; level < 5; level++) await page.keyboard.press('ArrowLeft');
    const root = frame.getByRole('button', {name: /Elder Reed Cosmos/});
    await expect(root).toBeFocused();
    await expect(root).toBeInViewport({ratio: 1});
    await page.getByRole('button', {name: 'Find me'}).click();
    await expect(here).toBeInViewport({ratio: 1});
  } finally { await server.close(); }
});

for (const arrival of ['before', 'after']) {
  test(`a background delivered ${arrival} a repair cannot show the old damage`, async ({page}) => {
    const server = await serveUX();
    let deliver;
    const held = new Promise(resolve => { deliver = resolve; });
    try {
      let requests = 0;
      await page.route(url => url.pathname === '/image', async route => {
        requests++;
        if (arrival === 'after') await held;
        return route.fulfill({json: {url: '/media/places/gallery-v1.png?generated-fixture'}});
      });
      await page.emulateMedia({reducedMotion: 'reduce'});
      await enterUX(page, server, '/app', 'Amber Ember Mechanism');
      const caption = page.locator('#scene-art-source');
      const canvas = page.locator('.living-canvas');
      const description = page.locator('#node-description');
      await expect(description).toContainText('stone is corrupted');
      await expect.poll(() => requests).toBe(1);
      const drawn = 'Scene drawn from this place’s conditions.';
      await expect(caption).toHaveText(arrival === 'before' ? 'AI-generated background for this place.' : drawn);
      const before = arrival === 'before' ? await canvas.screenshot() : null;
      await page.getByRole('button', {name: 'Act', exact: true}).click();
      await page.getByRole('button', {name: 'Mend', exact: true}).click();
      await expect(description).toContainText('stone is damaged');
      deliver();
      const updated = `The place has changed. ${drawn}`;
      await expect(caption).toHaveText(updated);
      await expect(canvas).toHaveAccessibleDescription(/Scene drawn from this place’s conditions/);
      if (before) expect((await canvas.screenshot()).equals(before)).toBe(false);
      await page.getByRole('button', {name: 'World map', exact: true}).click();
      await page.getByRole('button', {name: 'Living scene', exact: true}).click();
      await expect(caption).toHaveText(updated);
      expect(requests).toBe(1);
    } finally {
      deliver();
      await server.close();
    }
  });
}
