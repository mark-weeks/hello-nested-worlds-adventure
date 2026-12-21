import {expect, test} from '@playwright/test';
import {disclose} from './disclosures.js';
import {enterUX, key, serveUX} from './ux-fixture.js';

const orchard = 'Emberlit Orchard Terraces';
const history = url => url.pathname === '/speech/history';

test('an authored reply survives Puzzle in the same tab, but not a reload or a different viewer', async ({page}) => {
  const server = await serveUX();
  try {
    // AI is off in the real fixture. The speech service answers without
    // recording a turn. Supply only the companion history endpoint.
    await page.route(history, route => route.fulfill({json: {turns: []}}));
    const ready = () => page.waitForResponse(r => history(new URL(r.url())));
    await Promise.all([ready(), enterUX(page, server, '/app', orchard)]);
    const panel = page.getByRole('region', {name: 'Interact here'});
    const transcript = panel.getByRole('region', {name: 'Recent exchanges with this place'});
    const ask = async () => {
      const box = panel.getByLabel('Message to this place');
      await box.fill('Are you human?');
      const [result] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname === '/speak'),
        box.press('Control+Enter'),
      ]);
      const answer = await result.json();
      expect(answer.ai).toBe(false);
      expect(answer.turn_id).toBeUndefined();
      await expect(transcript).toContainText(answer.response);
      return answer.response;
    };
    const answer = await ask();
    await panel.getByRole('button', {name: 'Puzzle', exact: true}).click();
    await Promise.all([ready(), panel.getByRole('button', {name: 'Speak', exact: true}).click()]);
    await expect(transcript.getByText(answer, {exact: true})).toHaveCount(1);
    await expect(transcript).toContainText('Are you human?');
    const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
    expect(storage).not.toContain(answer);
    expect(storage).not.toContain('Are you human?');
    await Promise.all([ready(), page.reload()]);
    await expect(panel.locator('.speech-thread')).toBeEmpty();
    await ask();
    await page.evaluate(() => {
      localStorage.setItem('nw_beta_key', 'nw_' + 'b'.repeat(32));
      window.dispatchEvent(new Event('storage'));
    });
    await expect(panel.getByText('Your invitation changed.', {exact: false})).toBeVisible();
    await expect(panel).not.toContainText(answer);
  } finally { await server.close(); }
});

test('Speak keeps separate place and traveler threads, including authorized history after a reload', async ({page}) => {
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 390, height: 844});
    const threads = new Map();
    let next = 0;
    await page.route(url => url.pathname === '/history' && [orchard, 'Broken Ember Gallery'].includes(url.searchParams.get('node_name')),
      route => route.fulfill({json: {mutations: ['Halden', 'Tessera'].map(agent => ({data: {agent}}))}}));
    await page.route(history, route => {
      const params = new URL(route.request().url()).searchParams;
      expect(params.has('key')).toBe(false);
      expect(route.request().headers()['x-beta-key']).toBe(key);
      expect(params.get('seed')).toBe('382');
      expect(params.has('agent_name')).not.toBe(params.has('node_name'));
      const name = params.get('agent_name') || params.get('node_name');
      return route.fulfill({json: {turns: threads.get(name) || []}});
    });
    await page.route(url => ['/speak', '/agent/voice'].includes(url.pathname), route => {
      const {agent_name, node_name, include_turn_id, message} = route.request().postDataJSON();
      expect(include_turn_id).toBe(true);
      const name = agent_name || node_name;
      const turn = {id: ++next, node: node_name, at: '2026-12-21 04:34:03', message,
        response: 'Answer ' + next, ai: next === 1};
      threads.set(name, [...(threads.get(name) || []), turn]);
      return route.fulfill({json: {response: turn.response, ai: turn.ai, turn_id: turn.id}});
    });
    await enterUX(page, server, '/app', orchard);
    const box = page.getByLabel('Message to this place');
    const transcript = page.getByRole('region', {name: /^Recent exchanges with /});
    async function address(name) {
      await page.getByRole('button', {name: 'Change who you are speaking to'}).click();
      await page.getByRole('group', {name: 'Speak to', exact: true}).getByRole('button', {name, exact: true}).click();
    }
    for (const [index, question] of ['How is the harvest?', 'Any rain here?'].entries()) {
      await box.fill(question);
      await box.press('Control+Enter');
      await expect(transcript).toContainText('Answer ' + (index + 1));
    }
    await expect(transcript.locator('.ph-no-capture')).toHaveText(['You: How is the harvest?', 'You: Any rain here?']);
    await expect(transcript.getByText('AI-generated reply')).toHaveCount(1);
    await box.fill('An unsent place question');
    await address('Tessera');
    const agent = page.getByLabel('Message to Tessera');
    await expect(agent).toBeFocused();
    await expect(agent).toHaveValue('');
    await expect(page.locator('.speech-thread')).toBeEmpty();
    await agent.fill('Where have you been?');
    await agent.press('Control+Enter');
    await expect(transcript).toContainText('Answer 3');
    await agent.fill('A further question for Tessera');
    await address('Halden');
    await expect(page.getByLabel('Message to Halden')).toHaveValue('');
    await expect(page.locator('.speech-thread')).toBeEmpty();
    await address('Tessera');
    await expect(agent).toHaveValue('A further question for Tessera');
    await expect(transcript).toContainText('Answer 3');

    await disclose(page, 'Travelers & chat');
    const chat = page.getByLabel('Message to travelers');
    await expect(chat).toBeFocused();
    await expect(chat).toHaveValue('');
    await expect(transcript).toHaveCount(0);
    await chat.fill('A greeting for everyone');
    await page.getByRole('button', {name: 'Conversation with Tessera'}).click();
    await expect(agent).toBeFocused();
    await expect(agent).toHaveValue('A further question for Tessera');
    await expect(transcript).toContainText('Where have you been?');
    await expect(transcript).not.toContainText('rain');
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain('Answer 3');

    await page.reload();
    await expect(box).toHaveValue('An unsent place question');
    await expect(transcript).toContainText('Answer 2');
    await expect(transcript.locator('time')).toHaveCount(2);
    await expect(transcript.locator('time').first()).toHaveAttribute('datetime', '2026-12-21T04:34:03Z');
    await expect(transcript.getByText('AI-generated reply')).toHaveCount(1);
    await expect(transcript).not.toContainText('Answer 3');
    await address('Tessera');
    await expect(transcript).toContainText('Answer 3');
    await expect(transcript).not.toContainText('AI-generated reply');
    // After moderation the server no longer returns the earlier exchange.
    threads.set(orchard, threads.get(orchard).slice(1));
    await address('This place');
    await expect(transcript).toContainText('Answer 2');
    await expect(transcript).not.toContainText('Answer 1');
    await page.locator('enfolded-navigation').getByRole('button', {name: /Broken Ember Gallery/}).click();
    await expect(page.locator('#node-name')).toHaveText('Broken Ember Gallery');
    await expect(page.locator('.speech-thread')).toBeEmpty();
    await expect(box).toHaveValue('An unsent place question');
    // The same traveler spoke to me in the orchard. The gallery is where I
    // reopened the conversation, not where that exchange was recorded.
    await disclose(page, 'Travelers & chat');
    await expect(chat).toHaveValue('A greeting for everyone');
    await page.getByRole('button', {name: 'Conversation with this place'}).click();
    await address('Tessera');
    await expect(transcript).toContainText('Answer 3');
    await expect(transcript).toContainText(orchard);
    await expect(transcript).not.toContainText('Broken Ember Gallery');
    await expect(transcript.locator('.speech-turn.ph-no-capture time')).toHaveCount(1);
    await expect(agent).toHaveValue('A further question for Tessera');
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(390);
  } finally { await server.close(); }
});

test('following a roster row keeps the group composer and the Speak shortcut still selects the AI traveler', async ({page}) => {
  const server = await serveUX();
  try {
    const gallery = 'Broken Ember Gallery';
    await page.routeWebSocket(/\/ws\?/, socket => {
      const peer = socket.connectToServer();
      peer.onMessage(raw => {
        const frame = JSON.parse(raw);
        if (frame.type === 'welcome') {
          frame.players.push({session_id: 'visitor', participant_id: 'guest', name: 'River', node: gallery});
          frame.agents.push({name: 'Tessera', participant_id: 'cast', node: orchard});
        }
        socket.send(JSON.stringify(frame));
      });
    });
    await enterUX(page, server, '/app', orchard);
    const box = page.getByLabel('Message to this place');
    await box.fill('A question for a place');
    await disclose(page, 'Travelers & chat');
    const chat = page.getByLabel('Message to travelers');
    await chat.fill('Hello everyone');
    const roster = page.getByRole('group', {name: 'Travelers', exact: true});
    for (const [name, destination] of [['River', gallery], ['Tessera', orchard]]) {
      const row = roster.locator('.traveler').filter({hasText: name});
      await row.click();
      await expect(page.locator('#node-name')).toHaveText(destination);
      await expect(row).toContainText('Here');
      await expect(chat).toHaveValue('Hello everyone');
      await expect(box).toHaveCount(0);
    }
    await roster.getByRole('button', {name: 'Speak to Tessera'}).click();
    await expect(page.getByLabel('Message to Tessera')).toBeFocused();
    await expect(page.getByLabel('Message to Tessera')).toHaveValue('');
    await disclose(page, 'Travelers & chat');
    await expect(chat).toHaveValue('Hello everyone');
    await page.locator('enfolded-navigation').getByRole('button', {name: /Broken Ember Gallery/}).click();
    await expect(box).toHaveValue('A question for a place');
    await expect(chat).toHaveCount(0);
  } finally { await server.close(); }
});

test('a slow history read cannot duplicate a new answer, and unavailable history never prevents speaking', async ({page}) => {
  const server = await serveUX();
  let release;
  const held = new Promise(resolve => { release = resolve; });
  try {
    let unavailable = false;
    await page.route(history, async route => {
      if (unavailable) return route.fulfill({status: 403, json: {}});
      await held;
      return route.fulfill({json: {turns: [
        {id: 1, message: 'Last week', response: 'A memory.', ai: false},
        {id: 2, message: 'Today', response: 'Hello.', ai: false},
      ]}});
    });
    await page.route(url => url.pathname === '/speak', route =>
      route.fulfill({json: {response: 'Hello.', ai: false, turn_id: 2}}));
    await enterUX(page, server, '/', orchard);
    const box = page.getByLabel('Message to this place');
    await box.fill('Today');
    await box.press('Control+Enter');
    const transcript = page.getByRole('region', {name: /^Recent exchanges with /});
    await expect(transcript).toContainText('Hello.');
    release();
    await expect(transcript).toContainText('A memory.');
    await expect(transcript.locator('.speech-turn')).toHaveCount(2);
    await expect(transcript.getByText('Hello.')).toHaveCount(1);
    unavailable = true;
    await disclose(page, 'Travelers & chat');
    await page.getByRole('button', {name: 'Conversation with this place'}).click();
    await expect(page.getByText('Earlier exchanges are unavailable.', {exact: false})).toBeVisible();
    await expect(page.locator('.speech-thread')).toBeEmpty();
    await box.fill('Again');
    await box.press('Control+Enter');
    await expect(transcript).toContainText('Hello.');
  } finally { release(); await server.close(); }
});

test('a pending Speak blocks both send controls after a chat or recipient round trip, only in its own thread', async ({page}) => {
  const server = await serveUX();
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const requests = [];
  try {
    await page.route(url => url.pathname === '/history' && url.searchParams.get('node_name') === orchard,
      route => route.fulfill({json: {mutations: [{data: {agent: 'Tessera', persona: 'tender'}}]}}));
    await page.route(url => url.pathname === '/speak', async route => {
      const {message} = route.request().postDataJSON();
      requests.push(message);
      if (message === 'First question') await held;
      return route.fulfill({json: {response: 'Answer to ' + message, ai: false}});
    });
    await page.route(url => url.pathname === '/agent/voice', route =>
      route.fulfill({json: {response: 'Hello from Tessera.', ai: true}}));
    await enterUX(page, server, '/app', orchard);
    const panel = page.getByRole('region', {name: 'Interact here'});
    const box = panel.getByLabel('Message to this place');
    const change = panel.getByRole('button', {name: 'Change who you are speaking to'});
    const busy = panel.getByRole('button', {name: '…', exact: true});
    await box.fill('First question');
    await box.press('Control+Enter');
    await expect.poll(() => requests).toEqual(['First question']);
    await disclose(page, 'Travelers & chat');
    await expect(panel.getByLabel('Message to travelers')).toBeVisible();
    await panel.getByRole('button', {name: 'Conversation with this place'}).click();
    await expect(busy).toBeDisabled();
    await box.fill('Second question');
    await box.press('Control+Enter');
    await expect(box).toHaveValue('Second question');

    await change.click();
    await panel.getByRole('button', {name: 'Tessera · tender'}).click();
    await panel.getByLabel('Message to Tessera').fill('Hello');
    await panel.getByRole('button', {name: 'Speak to Tessera'}).click();
    await expect(panel.getByRole('status')).toContainText('Hello from Tessera.');
    await change.click();
    await panel.getByRole('button', {name: 'This place', exact: true}).click();
    await expect(busy).toBeDisabled();
    // aria-disabled keeps the button focusable. Its click handler must also refuse.
    await busy.dispatchEvent('click');
    await expect(box).toHaveValue('Second question');
    expect(requests).toEqual(['First question']);
    release();
    await expect(panel.getByRole('status')).toHaveText('Answer to First question');
    await box.press('Control+Enter');
    await expect(panel.getByRole('status')).toHaveText('Answer to Second question');
    expect(requests).toEqual(['First question', 'Second question']);
  } finally {
    release();
    await page.unrouteAll({behavior: 'wait'});
    await server.close();
  }
});
