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

// Hold a send across a panel change. Wait for the client to handle its failure
// before checking that a newer draft, recipient or viewer stayed untouched.
async function interceptSpeech(page) {
  // Keep one handler installed while two requests may be in flight.
  let capture;
  await page.route(url => ['/speak', '/agent/voice'].includes(url.pathname), route => {
    if (!capture) throw new Error('Unexpected speech request');
    capture(route);
    capture = null;
  });
  return async (box, text) => {
    const pending = new Promise(resolve => { capture = resolve; });
    await box.fill(text);
    await box.press('Control+Enter');
    const route = await pending;
    await expect(box).toHaveValue('');
    return async () => {
      await route.fulfill({status: 503, json: {error: 'unavailable'}});
      await (await route.request().response()).finished();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    };
  };
}

test('a failed Speak line returns after travel or a tab switch unless superseded', async ({page}) => {
  const server = await serveUX();
  try {
    await enterUX(page, server, '/app', 'Emberlit Orchard Terraces');
    const box = page.getByLabel('Message to this place', {exact: true});
    const question = 'Which path leads home?';
    const holdSpeech = await interceptSpeech(page);
    const fail = await holdSpeech(box, question);
    await page.locator('enfolded-navigation').getByRole('button', {name: /Broken Ember Gallery/}).click();
    await expect(page.locator('#node-name')).toHaveText('Broken Ember Gallery');
    await fail();
    await expect(box).toHaveValue(question);
    await expect(page.locator('#speak-said')).toHaveCount(0);

    const failWhileAway = await holdSpeech(box, question);
    await page.getByRole('button', {name: 'Puzzle', exact: true}).click();
    await failWhileAway();
    await page.getByRole('button', {name: 'Speak', exact: true}).click();
    await expect(box).toHaveValue(question);

    const earlier = await holdSpeech(box, question);
    await page.locator('enfolded-navigation .top button').first().click();
    await expect(page.locator('#node-name')).toHaveText('Emberlit Orchard Terraces');
    const later = await holdSpeech(box, 'Is it far?');
    await earlier();
    await expect(box).toHaveValue('');
    await box.fill('A newer draft.');
    await later();
    await expect(box).toHaveValue('A newer draft.');
  } finally { await server.close(); }
});

test('a failed Speak line stays out of a different recipient or viewer’s draft', async ({page}) => {
  const server = await serveUX();
  try {
    let welcome, send;
    await page.routeWebSocket(/\/ws\?/, socket => {
      send = data => socket.send(JSON.stringify(data));
      const upstream = socket.connectToServer();
      upstream.onMessage(message => {
        const data = JSON.parse(message);
        if (data.type === 'welcome') welcome = data;
        socket.send(message);
      });
    });
    await enterUX(page, server, '/app', 'Emberlit Orchard Terraces');
    await expect.poll(() => welcome?.participant_id).toBeTruthy();
    const traveler = {name: 'Tessera', node: await page.locator('#node-name').getAttribute('title'), participant_id: 'e'.repeat(32)};
    send({...welcome, agents: [traveler]});
    await disclose(page, 'Travelers & chat');
    const choose = page.getByRole('button', {name: 'Speak to Tessera', exact: true});
    await expect(choose).toBeVisible();
    const box = page.getByLabel('Message to this place', {exact: true});
    const holdSpeech = await interceptSpeech(page);
    const fail = await holdSpeech(box, 'A question for the orchard.');
    await choose.click();
    const addressed = page.getByLabel('Message to Tessera', {exact: true});
    await expect(addressed).toBeVisible();
    await fail();
    await expect(addressed).toHaveValue('');

    const previous = await holdSpeech(addressed, 'A question for the traveler.');
    send({...welcome, participant_id: 'f'.repeat(32), agents: []});
    await expect(box).toBeVisible();
    await previous();
    await expect(box).toHaveValue('');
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
