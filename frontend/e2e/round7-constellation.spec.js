import { expect, test } from '@playwright/test';
import { enterUX, serveUX } from './ux-fixture.js';

test('a galaxy solve explains zero progress and offers travel to each unanswered system', async ({page}) => {
  const server = await serveUX();
  try {
    const galaxy = 'Weathered Pilgrim Stream';
    await page.setViewportSize({width: 390, height: 844});
    await enterUX(page, server, '/app', galaxy);
    const heading = page.locator('#node-name');
    await expect(heading).toHaveText(galaxy, {timeout: 15_000});
    const puzzle = page.getByRole('region', {name: 'Interact here'});
    // Keep the actual membership and travel paths. Simulate the parent
    // solve without depending on which question this world currently asks.
    await page.route(url => url.pathname === '/puzzle' && url.searchParams.get('node_name') === galaxy, async route => {
      const response = await route.fetch();
      await route.fulfill({response, json: {...await response.json(), kind: 'RIDDLE', board: null}});
    });
    await page.route(url => url.pathname === '/puzzle/attempt', route => route.fulfill({json: {
      correct: true, result: 'SOLVED', solver: 'UX traveler',
    }}));
    await puzzle.getByRole('button', {name: 'Puzzle', exact: true}).click();
    await puzzle.getByLabel('Puzzle answer').fill('sample');
    await puzzle.getByRole('button', {name: 'Submit', exact: true}).click();
    await expect(puzzle).toContainText('Correct — solved by UX traveler');
    await expect(puzzle.getByText('0 of 3 systems solved now')).toBeVisible();
    await expect(puzzle.getByText(/galaxy’s puzzle earns separate credit/)).toBeVisible();
    await expect(puzzle.getByText(/Solve every planetary system/)).toBeVisible();
    await puzzle.getByText('Systems and credit').press('Enter');
    const members = puzzle.getByRole('list', {name: 'Current questions'});
    await expect(members.getByRole('button')).toHaveCount(3);
    await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
    expect(await members.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await members.getByRole('button', {name: /Visit Still Thorn Garland/}).press('Enter');
    await expect(heading).toHaveText('Still Thorn Garland');
    await expect(heading).toBeFocused();
    await expect(puzzle.getByRole('button', {name: 'Puzzle', exact: true})).toHaveAttribute('aria-pressed', 'true');
    await puzzle.getByText('Systems and credit').click();
    await expect(members.getByRole('button')).toHaveCount(2);
    await expect(members.getByRole('button', {name: /Still Thorn Garland/})).toHaveCount(0);
    await members.getByRole('button', {name: /Visit Broken Pilgrim Orbit/}).click();
    await expect(heading).toHaveText('Broken Pilgrim Orbit');
  } finally { await server.close(); }
});

test('a renewed room can be visited from the lit set but travel stops at its seal', async ({page}) => {
  const server = await serveUX();
  try {
    const region = 'Emberlit Orchard Terraces';
    const room = 'Mossbound Orchard Alcove';
    await enterUX(page, server, '/app', region);
    const heading = page.locator('#node-name');
    await expect(heading).toHaveText(region, {timeout: 15_000});
    await page.route(url => url.pathname === '/puzzle' && url.searchParams.get('node_name') === region, async route => {
      const response = await route.fetch();
      const data = await response.json();
      const set = data.constellation;
      set.complete = true;
      set.completed_by = 'River';
      set.solved = set.total - 1;
      for (const member of set.members) member.solved = member.node !== room;
      await route.fulfill({response, json: data});
    });
    const puzzle = page.getByRole('region', {name: 'Interact here'});
    await puzzle.getByRole('button', {name: 'Puzzle', exact: true}).click();
    await expect(puzzle.getByText(/region’s puzzle earns separate credit/)).toBeVisible();
    await expect(puzzle).toContainText('First lit by River');
    await puzzle.getByText('Rooms and credit').click();
    await expect(puzzle).not.toContainText('to light this constellation');
    const members = puzzle.getByRole('list', {name: 'Current questions'});
    await expect(members.getByRole('button')).toHaveCount(1);
    await members.getByRole('button', {name: /Visit Mossbound Orchard Alcove/}).click();
    await expect(heading).toHaveText(room);
    await expect(heading).toBeFocused();
    await expect(page.locator('#node-level')).toHaveText('Room · sealed · you are outside');
    await expect(page.locator('#seal-notice')).toContainText('Type its key');
    await expect(page.locator('enfolded-navigation #sealed-within')).toBeVisible();
    await expect(puzzle.getByLabel('Puzzle answer')).toBeEnabled();
  } finally { await server.close(); }
});
