// Round 4: the Speak draft belongs to the player, not to a destination or a puzzle.
import {expect, test} from '@playwright/test';
import {disclose} from './disclosures.js';
import {enterUX, serveUX} from './ux-fixture.js';

test('an unsent line survives normal travel, switching tabs and a seal without entering its answer box', async ({page}) => {
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 390, height: 844});
    await enterUX(page, server, '/app', 'Emberlit Orchard Terraces');
    await expect(page.getByText('● Connected to the shared world')).toBeVisible();
    const sent = [];
    await page.route('**/speak*', route => {
      sent.push(route.request().postDataJSON().message);
      return route.fulfill({json: {response: 'Welcome.'}});
    });
    const line = 'Which path leads back to the orchard?';
    const speak = page.getByRole('textbox', {name: 'Message to this place'});
    const nav = page.locator('enfolded-navigation');
    await speak.fill(line);
    const room = nav.getByRole('button', {name: 'Room ↘ Broken Ember Gallery', exact: true});
    await expect(room.locator('.inward')).toBeVisible();
    await expect(nav.getByRole('img')).toHaveCount(0);
    await room.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#node-name')).toHaveText('Broken Ember Gallery');
    await expect(speak).toHaveValue(line);
    await nav.locator('.top button').first().click();
    await expect(page.locator('#node-name')).toHaveText('Emberlit Orchard Terraces');
    await nav.getByRole('button', {name: /Mossbound Orchard Alcove/}).click();
    await expect(page.getByRole('textbox', {name: 'Puzzle answer', exact: true})).toHaveValue('');
    const tab = page.getByRole('button', {name: 'Speak', exact: true});
    await tab.click();
    await expect(speak).toHaveValue(line);
    expect(sent).toEqual([]);
    await speak.press('Control+Enter');
    await expect.poll(() => sent).toEqual([line]);
    await expect(speak).toHaveValue('');
    await page.getByRole('button', {name: 'Puzzle', exact: true}).click();
    await tab.click();
    await expect(speak).toHaveValue('');
  } finally { await server.close(); }
});

test('saved chat stays private while joining and after a different viewer arrives', async ({page}) => {
  const server = await serveUX();
  let release;
  const ready = new Promise(resolve => { release = resolve; });
  try {
    await page.addInitScript(() => sessionStorage.setItem('nw_chat_lines', JSON.stringify({
      viewer: 'an-earlier-viewer', lines: [{type: 'chat', name: 'Ada', text: 'A line from a different visit.'}],
    })));
    await page.routeWebSocket(/\/ws\?/, socket => {
      const upstream = socket.connectToServer();
      upstream.onMessage(async frame => { await ready; socket.send(frame); });
    });
    await enterUX(page, server, '/app', 'Emberlit Orchard Terraces');
    await disclose(page, 'Travelers & chat');
    const log = page.getByRole('log', {name: 'Recent chat', exact: true});
    await expect(log).toContainText('No lines in this tab yet.');
    release();
    await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('nw_chat_lines')).viewer))
      .not.toBe('an-earlier-viewer');
    await expect(log).toContainText('No lines in this tab yet.');
    await expect(log).not.toContainText('A line from a different visit.');
  } finally { release(); await server.close(); }
});
