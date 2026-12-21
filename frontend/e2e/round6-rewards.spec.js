import { expect, test } from '@playwright/test';
import { enterUX, serveUX } from './ux-fixture.js';

const room = 'Verdant Lantern Chapel';
const region = 'Emberlit Orchard Terraces';
const question = {found: true, name: 'A door', kind: 'RIDDLE', prompt: 'What opens the door?', max_attempts: 3};
const progress = {
  node: region, of: 'rooms', solved: 1, total: 2, complete: false,
  members: [{node: 'River', solved: true, solver: 'Willow'}, {node: room, solved: false}],
};
const stamp = '2026-06-14 13:00:00';

async function open(page, server, node, data) {
  await page.route(url => url.pathname === '/puzzle', route => route.fulfill({json: {...question, ...data}}));
  await enterUX(page, server, '/app', node);
  await expect(page.locator('#node-name')).toHaveAttribute('title', node);
  const interact = page.getByRole('region', {name: 'Interact here'});
  await interact.getByRole('button', {name: 'Puzzle', exact: true}).click();
  return interact;
}

test('credit from a room to a constellation and the private Journal, on a phone', async ({page}) => {
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 390, height: 844});
    let toPage;
    await page.routeWebSocket(/\/ws\?/, socket => {
      const peer = socket.connectToServer();
      peer.onMessage(message => {
        if (JSON.parse(message).type === 'welcome') toPage = payload => socket.send(JSON.stringify(payload));
        socket.send(message);
      });
    });
    const interact = await open(page, server, room, {parent_constellation: {
      ...progress, solved: 0, members: progress.members.map(({node}) => ({node, solved: false})),
    }});
    await expect(interact.getByText('0 of 2 rooms solved now')).toBeVisible();
    await interact.getByLabel('Puzzle answer').fill('key');

    // A sibling's live solve updates the set without replacing this draft.
    await expect.poll(() => !!toPage).toBe(true);
    toPage({type: 'puzzle_solved', node: 'River', solver: 'Willow', puzzle: 'Current', parent_constellation: progress});
    await expect(interact.getByText('1 of 2 rooms solved now')).toBeVisible();
    await expect(interact.getByLabel('Puzzle answer')).toHaveValue('key');
    await interact.getByText('Rooms and credit').press('Enter');
    await expect(interact.getByText('River — solved by Willow')).toBeVisible();
    await expect(interact.getByText(room + ' — unanswered')).toBeVisible();
    await page.route(url => url.pathname === '/puzzle/attempt', route => route.fulfill({json: {
      correct: true, result: 'SOLVED', solver: 'UX traveler', contributors: ['UX traveler', 'Reed'],
      changed: {disturbed: false, stabilized: true},
      parent_constellation: {...progress, solved: 2, complete: true, just_completed: true,
        completed_at: stamp, completed_by: 'UX traveler',
        members: [progress.members[0], {node: room, solved: true, solver: 'UX traveler'}]},
    }}));
    await interact.getByRole('button', {name: 'Submit', exact: true}).click();
    await expect(interact).toContainText('You settled the disturbance here. This place is now stable.');
    await expect(interact).toContainText('Also worked on this question: Reed');
    await expect(interact.getByText('Constellation lit!')).toBeVisible();
    await expect(interact.getByText('2 of 2 rooms solved now')).toBeVisible();
    await expect(interact.getByText(room + ' — solved by UX traveler')).toBeVisible();
    expect(await interact.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

    let achievements = {solved: 2, constellations: 1, recent: [
      {node: region, kind: 'constellation', recorded_at: stamp},
      {node: room, kind: 'solve', recorded_at: stamp},
    ]};
    await page.route(url => url.pathname === '/journal/data', async route => {
      const response = await route.fetch();
      await route.fulfill({response, json: {...await response.json(), achievements, addresses: {[room]: '123456'}}});
    });
    await interact.getByRole('link', {name: 'My contributions in Journal'}).click();
    const record = page.locator('#contributions');
    await expect(record).toBeFocused();
    await expect(record).toContainText('2 puzzles solved');
    await expect(record).toContainText('1 constellation finished');
    await record.getByText('Recent contributions').click();
    await expect(record).toContainText('Finished the constellation at ' + region);
    await expect(record.getByRole('link', {name: room})).toHaveAttribute('href', '/app?node=' + encodeURIComponent(room) + '&at=123456');
    await expect(record.locator('time').first()).toHaveAttribute('datetime', '2026-06-14T13:00:00.000Z');
    expect(await record.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

    // If the server could not read the record, don't show made-up zeroes.
    achievements = null;
    await page.reload();
    await expect(record).toContainText('unavailable right now');
    await expect(record).not.toContainText('puzzles solved');

    // Old servers that omit the field still work.
    achievements = undefined;
    await page.reload();
    await expect(page.locator('#journal')).toBeVisible();
    await expect(record).toBeHidden();
  } finally { await server.close(); }
});

test('a viewer in a region sees its first lighting in the current description', async ({page}) => {
  const server = await serveUX();
  try {
    let toPage;
    await page.routeWebSocket(/\/ws\?/, socket => {
      const peer = socket.connectToServer();
      peer.onMessage(message => {
        if (JSON.parse(message).type === 'welcome') toPage = payload => socket.send(JSON.stringify(payload));
        socket.send(message);
      });
    });
    await enterUX(page, server, '/app', region);
    await expect(page.locator('#node-name')).toHaveAttribute('title', region);
    await expect.poll(() => !!toPage).toBe(true);
    const description = page.locator('#node-description');
    const after = 'Its constellation has been completed. ' + await description.textContent();
    const reads = [];
    await page.route(url => url.pathname === '/node', async route => {
      const response = await route.fetch();
      const data = await response.json();
      reads.push(data.node.name);
      data.node.senses.description = after;
      await route.fulfill({response, json: data});
    });
    toPage({type: 'constellation_complete', node: room, children: 2, of: 'objects'});
    toPage({type: 'constellation_complete', node: region, children: 2, of: 'rooms'});
    await expect(description).toHaveText(after);
    expect(reads).toEqual([region]);
  } finally { await server.close(); }
});

test('a renewed question leaves the first finish intact on return to a region', async ({page}) => {
  const server = await serveUX();
  try {
    const interact = await open(page, server, region, {
      solved: true, solver: 'Willow',
      constellation: {...progress, complete: true, completed_at: stamp, completed_by: 'River'},
    });
    await expect(interact.getByText('1 of 2 rooms solved now')).toBeVisible();
    await expect(interact).toContainText('First lit by River');
    await expect(interact).toContainText('Renewed questions count as solves');
    await expect(interact.getByText('Constellation lit!')).toHaveCount(0);
    await interact.getByText('Rooms and credit').click();
    await expect(interact.getByText(room + ' — unanswered')).toBeVisible();
  } finally { await server.close(); }
});

test('a fully solved set without a recorded lighting explains how it can still light', async ({page}) => {
  const server = await serveUX();
  try {
    const interact = await open(page, server, region, {
      constellation: {...progress, solved: 2,
        members: progress.members.map(member => ({...member, solved: true}))},
    });
    await expect(interact.getByText('2 of 2 rooms solved now')).toBeVisible();
    await expect(interact).toContainText('No first lighting was recorded.');
    await expect(interact).toContainText('Solving a renewed question can light this set.');
    await expect(interact.getByText('Constellation lit!')).toHaveCount(0);
  } finally { await server.close(); }
});
