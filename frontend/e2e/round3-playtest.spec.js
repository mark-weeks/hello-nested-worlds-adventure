// Round 3 agent playtest: what a reload keeps, and the words a newcomer was missing.
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { disclose } from './disclosures.js';
import { enterUX, serveUX } from './ux-fixture.js';

const samples = async () => JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));

test('chat lines beside the chat box survive a reload of the tab', async ({page}) => {
  const server = await serveUX();
  try {
    await enterUX(page, server, '/app', (await samples())[0].before.name);
    await expect(page.getByText('● Connected to the shared world')).toBeVisible();
    await disclose(page, 'Travelers & chat');
    const log = page.getByRole('log', {name: 'Recent chat', exact: true});
    await expect(log).toContainText('No lines in this tab yet.');
    const box = page.getByRole('textbox', {name: 'Message to travelers'});
    for (const line of ['Has anyone found the orchard key?', 'I will wait by the terraces.']) {
      await box.fill(line);
      await page.getByRole('button', {name: 'Send', exact: true}).click();
      await expect(log).toContainText(`UX traveler: ${line}`);
    }
    // Until the server has said who is looking, the saved lines stay out of
    // the page: a stalled connection shows them to no one.
    let welcome;
    const held = new Promise(resolve => { welcome = resolve; });
    await page.routeWebSocket(/\/ws\?/, socket => {
      const upstream = socket.connectToServer();
      socket.onMessage(message => upstream.send(message));
      upstream.onMessage(async message => { await held; socket.send(message); });
    });
    await page.reload();
    await disclose(page, 'Travelers & chat');
    await expect(page.getByRole('log', {name: 'Recent chat', exact: true})).toContainText('No lines in this tab yet.');
    expect(await page.getByText('Has anyone found the orchard key?').count()).toBe(0);
    welcome();
    await expect(page.getByText('● Connected to the shared world')).toBeVisible();
    const lines = page.getByRole('log', {name: 'Recent chat', exact: true}).locator('p');
    await expect(lines).toHaveText(['UX traveler: Has anyone found the orchard key?', 'UX traveler: I will wait by the terraces.']);
    // A line sent after the reload joins them, once.
    await page.getByRole('textbox', {name: 'Message to travelers'}).fill('Still here.');
    await page.getByRole('button', {name: 'Send', exact: true}).click();
    await expect(lines).toHaveText(['UX traveler: Has anyone found the orchard key?', 'UX traveler: I will wait by the terraces.', 'UX traveler: Still here.']);
    // Another tab starts empty: the lines belong to the tab they were shown in.
    const other = await page.context().newPage();
    await other.goto(server.url + '/app');
    await expect(other.getByText('● Connected to the shared world')).toBeVisible();
    await disclose(other, 'Travelers & chat');
    await expect(other.getByRole('log', {name: 'Recent chat', exact: true})).toContainText('No lines in this tab yet.');
  } finally {
    await server.close();
  }
});

test('the words a place shows are explained where they are shown, and in the guide', async ({page}) => {
  const server = await serveUX();
  try {
    await enterUX(page, server, '/app', (await samples())[0].before.name);
    await disclose(page, 'Conditions here');
    const terms = page.locator('#terms');
    // Folded until asked for.
    await expect(terms.locator('dl')).toBeHidden();
    await terms.getByText('What these words mean', {exact: true}).click();
    await expect(terms.locator('dt')).toHaveText(['Causal pressure', 'kindling', 'retained trace', 'stabilized', 'disturbed', 'condition', 'danger level', '◈ and ✦']);
    const shown = await terms.locator('dd').allTextContents();
    await page.goto(server.url + '/guide');
    const guide = page.locator('#terms + p + ul');
    for (const meaning of shown) await expect(guide).toContainText(meaning);
    await expect(guide).toContainText('Each place draws its own difficulty from 1 to 4.');
  } finally {
    await server.close();
  }
});

test('the introduction offers a first step without making it a route', async ({page}) => {
  const server = await serveUX();
  try {
    await enterUX(page, server, '/app', (await samples())[0].before.name);
    await page.evaluate(() => localStorage.removeItem('nw_seen_intro'));
    await page.addInitScript(() => localStorage.removeItem('nw_seen_intro'));
    await page.reload();
    await expect(page.locator('#intro-first-step')).toHaveText(
      "A first step, if you want one: open Puzzle where you arrive and answer the place's question. Nothing here has to be done in order.");
    await page.getByRole('button', {name: 'Begin', exact: true}).click();
    // Beginning opens the place on Speak as before: nothing is preselected.
    await expect(page.getByRole('region', {name: 'Interact here'}).getByRole('button', {name: 'Speak', exact: true})).toHaveAttribute('aria-pressed', 'true');
  } finally {
    await server.close();
  }
});
