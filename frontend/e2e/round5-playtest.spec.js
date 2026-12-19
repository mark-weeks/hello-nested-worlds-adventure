// Round 5 playtest (19 Dec 2026): what a sealed threshold shows, and what a reload keeps.
import {expect, test} from '@playwright/test';
import {disclose} from './disclosures.js';
import {enterUX, serveUX} from './ux-fixture.js';

test('a sealed room seen from outside shows neither its picture, its contents nor its readings', async ({page}) => {
  const server = await serveUX();
  try {
    const pictured = [];
    page.on('request', request => {
      if (new URL(request.url()).pathname === '/image') pictured.push(request.postDataJSON().node_name);
    });
    await enterUX(page, server, '/app', 'Emberlit Orchard Terraces');
    await expect(page.getByText('● Connected to the shared world')).toBeVisible();
    const nav = page.locator('enfolded-navigation');
    await expect(nav.getByText('Within this place')).toBeVisible();
    await nav.getByRole('button', {name: /Mossbound Orchard Alcove/}).click();
    await expect(page.locator('#node-level')).toHaveText('Room · sealed · you are outside');

    // The passages no longer name what stands inside, and offer no way in but the puzzle.
    await expect(nav.locator('#sealed-within')).toHaveText('What is within stays out of reach until the seal opens.');
    await expect(nav.getByText('Within this place')).toHaveCount(0);
    await expect(nav.getByRole('button', {name: /Lucent Thorn Loom|Fallow Orchard Chest/})).toHaveCount(0);
    await expect(nav.locator('.top button').first()).toContainText('Emberlit Orchard Terraces');

    // The scene stays the place the player stands in: no picture is asked for the room.
    await expect(page.locator('canvas.living-canvas')).toBeVisible();
    expect(pictured.filter(name => /^Mossbound Orchard Alcove/.test(name))).toEqual([]);

    // Conditions say that it is sealed and hold back the rest.
    await disclose(page, 'Conditions here');
    const conditions = page.locator('details.secondary', {hasText: 'Conditions here'});
    await expect(conditions.locator('.prop')).toHaveText(['sealsealed']);
    await expect(conditions.locator('#sealed-conditions')).toBeVisible();
    await expect(conditions).not.toContainText(/lighting|ceiling height|exits/);

    // The notice sends an answer to Puzzle, also when the player is looking at Speak.
    const notice = page.locator('#seal-notice');
    await expect(notice).toContainText('Type its key in the answer box below to enter.');
    // The question's kept conditions name the places that hold the key, not the room's own readings.
    const evidence = page.locator('#question-evidence');
    await evidence.locator('summary').first().click();
    await expect(evidence.locator('#evidence-sealed')).toBeVisible();
    await expect(evidence.locator('strong').first()).toHaveText('Emberlit Orchard Terraces');
    await expect(evidence.locator('strong', {hasText: 'Mossbound Orchard Alcove'})).toHaveCount(0);
    await expect(evidence).not.toContainText(/lighting|ceiling height|exits/);
    // Replay History would draw the room and list its readings; it waits for entry.
    const history = page.locator('summary').filter({hasText: /^History$/});
    if (!await history.evaluate(el => el.parentElement.open)) await history.click();
    await expect(page.getByRole('button', {name: 'View full chronicle'})).toBeVisible();
    await expect(page.getByRole('button', {name: 'Replay History'})).toHaveCount(0);
    await page.getByRole('button', {name: 'Speak', exact: true}).click();
    await expect(notice).toContainText('Choose Puzzle to type its key and enter. Anything typed under Speak is spoken, not tried as the key.');
    await expect(notice).not.toContainText('answer box below');
    await expect(page.locator('#first-step')).toHaveCount(0);

    // Leaving the threshold brings the passages and readings back.
    await nav.locator('.top button').first().click();
    await expect(page.locator('#node-name')).toHaveText('Emberlit Orchard Terraces');
    await expect(nav.getByText('Within this place')).toBeVisible();
    await expect(conditions.locator('#sealed-conditions')).toHaveCount(0);
    await expect(page.getByRole('button', {name: 'Replay History'})).toBeVisible();
  } finally { await server.close(); }
});

test('a page reload keeps an unsent Speak line and an unsent chat line, and a sent one is gone', async ({page}) => {
  const server = await serveUX();
  try {
    await enterUX(page, server, '/app', 'Emberlit Orchard Terraces');
    await expect(page.getByText('● Connected to the shared world')).toBeVisible();
    await page.route('**/speak*', route => route.fulfill({json: {response: 'Welcome.'}}));
    const speak = page.getByRole('textbox', {name: 'Message to this place'});
    await speak.fill('Which path leads back to the orchard?');
    await disclose(page, 'Travelers & chat');
    const chat = page.getByRole('textbox', {name: 'Message to travelers'});
    const chatting = await chat.isEnabled();
    if (chatting) await chat.fill('anyone near the gallery?');

    await page.reload();
    await expect(page.getByText('● Connected to the shared world')).toBeVisible();
    await expect(speak).toHaveValue('Which path leads back to the orchard?');
    if (chatting) {
      await disclose(page, 'Travelers & chat');
      await expect(chat).toHaveValue('anyone near the gallery?');
    }

    await speak.press('Control+Enter');
    await expect(speak).toHaveValue('');
    await page.reload();
    await expect(page.getByText('● Connected to the shared world')).toBeVisible();
    await expect(speak).toHaveValue('');
  } finally { await server.close(); }
});

test('a returning player is offered a first step until they hide it', async ({page}) => {
  const server = await serveUX();
  try {
    await enterUX(page, server, '/app', 'Emberlit Orchard Terraces');
    const step = page.locator('#first-step');
    await expect(step).toContainText('A first step, if you want one: open Puzzle below');
    await page.reload();
    await expect(step).toBeVisible();
    await step.getByRole('button', {name: 'Hide this'}).click();
    await expect(step).toHaveCount(0);
    await page.reload();
    await expect(page.locator('#node-name')).toHaveText('Emberlit Orchard Terraces');
    await expect(step).toHaveCount(0);
  } finally { await server.close(); }
});

test('Replay History shows every reading in full in a short window, in words', async ({page}) => {
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 1180, height: 757});
    await enterUX(page, server, '/app', 'Emberlit Orchard Terraces');
    await expect(page.getByText('● Connected to the shared world')).toBeVisible();
    const history = page.locator('summary').filter({hasText: /^History$/});
    if (!await history.evaluate(el => el.parentElement.open)) await history.click();
    await page.getByRole('button', {name: 'Replay History'}).click();
    const readings = page.locator('#wayback-readings');
    await expect(readings).toBeVisible();
    const box = await readings.evaluate(el => ({shown: el.clientHeight, needed: el.scrollHeight, rows: el.children.length}));
    expect(box.rows).toBeGreaterThan(4);
    expect(box.shown).toBe(box.needed);
    expect(box.shown).toBeGreaterThan(60);
    await expect(readings).not.toContainText(/[{}"]/);
  } finally { await server.close(); }
});
