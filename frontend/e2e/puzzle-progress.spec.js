import {expect, test} from '@playwright/test';
import {enterUX, serveUX} from './ux-fixture.js';

// Walk one continuous path outwards so each new question replaces the
// previous one while Puzzle stays open, including Region → Planet.
const levels = [
  'SubatomicParticle', 'Atom', 'Molecule', 'Object', 'Room', 'Region',
  'Planet', 'Planetary System', 'Galaxy', 'Universe', 'Multiverse',
];
const lists = {Room: 'Rooms', Region: 'Rooms', 'Planetary System': 'Systems', Galaxy: 'Systems'};

for (const viewport of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
  test(`Puzzle progress follows all eleven scales at ${viewport.width}px`, async ({page}) => {
    test.setTimeout(60_000); // Ten passages and eleven separate puzzle reads.
    const server = await serveUX();
    try {
      await page.setViewportSize(viewport);
      await enterUX(page, server, '/app', 'Cedar Anchor Quark');
      const puzzle = page.getByRole('button', {name: 'Puzzle', exact: true});
      const progress = page.getByRole('region', {name: 'Progress and credit'});
      const summary = progress.locator('summary');
      const members = progress.getByRole('list', {name: 'Current questions'});
      // Keep the real membership. Give the region a first finish and a
      // separate solver so a stale count or credit on the planet is visible.
      await page.route(url => url.pathname === '/puzzle' && url.searchParams.get('node_name') === 'Emberlit Orchard Terraces', async route => {
        const response = await route.fetch();
        const data = await response.json();
        const set = data.constellation;
        set.solved = set.total;
        set.complete = true;
        set.completed_by = 'River';
        for (const member of set.members) Object.assign(member, {solved: true, solver: 'River'});
        await route.fulfill({response, json: {...data, solved: true, solver: 'Willow'}});
      });

      await puzzle.press('Enter');
      for (const level of levels) {
        await expect(page.locator('#node-level')).toHaveText(level);
        await expect(puzzle).toHaveAttribute('aria-pressed', 'true');
        await expect(progress).toContainText(level === 'Region' ? 'Solved by Willow.' : 'This puzzle is unanswered.');
        if (lists[level]) {
          await expect(summary).toHaveText(lists[level] + ' and credit' + (level === 'Region' ? '' : ' · Travel'));
          await expect(progress).not.toContainText('stands alone');
          await puzzle.focus();
          await page.keyboard.press('Tab'); // past Act
          await page.keyboard.press('Tab');
          await expect(summary).toBeFocused();
          await page.keyboard.press('Space');
          await expect(members).toBeVisible();
          if (level === 'Region') {
            await expect(progress).toContainText('First lit by River');
            await expect(members.getByRole('button')).toHaveCount(0);
            await expect(members).toContainText('Broken Ember Gallery — solved by River');
          } else {
            await expect(members.getByRole('button').first()).toBeVisible();
          }
        } else {
          await expect(progress).toContainText('This puzzle stands alone.');
          await expect(progress).toContainText('regions and rooms, or in galaxies and planetary systems');
          await expect(summary).toHaveCount(0);
          await expect(progress).not.toContainText(/Willow|River|solved now/);
        }
        expect(await progress.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        if (level !== 'Multiverse') {
          await page.locator('enfolded-navigation').getByRole('button', {name: /^↑/}).press('Enter');
        }
      }
    } finally { await server.close(); }
  });
}

test('Augury rules are available before guessing and misses never show hints', async ({page}) => {
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 390, height: 844});
    await enterUX(page, server, '/app', 'Amber Willow Fens');
    const panel = page.getByRole('region', {name: 'Interact here'});
    await panel.getByRole('button', {name: 'Puzzle', exact: true}).press('Enter');
    await expect(panel).toContainText('Below 5% of its starting strength');
    const laws = panel.getByText('How each law carries the cry', {exact: true});
    await laws.press('Enter');
    await expect(panel.getByText(/Palindromic — Keeps 40%, then 60%/)).toBeVisible();
    await laws.press('Space');
    await panel.getByText('Conditions when this question opened', {exact: true}).press('Enter');
    await panel.getByText(/^Farther out/).press('Enter');
    await expect(panel.locator('#question-evidence')).toContainText('Palindromic');
    const answer = panel.getByLabel('Puzzle answer');
    for (const attempt of [1, 2]) {
      const reply = page.waitForResponse(r => new URL(r.url()).pathname === '/puzzle/attempt');
      await answer.fill('a miss');
      await answer.press('Enter');
      const result = await (await reply).json();
      expect(result.attempt).toBe(attempt);
      expect(result.hint).toBeTruthy();
      await expect(panel).toContainText('Wrong. ' + (result.max_attempts - attempt) + ' attempt');
      await expect(panel).not.toContainText(result.hint);
    }
    await page.locator('enfolded-navigation').getByRole('button', {name: /^↑/}).press('Enter');
    await expect(panel.getByRole('region', {name: 'Progress and credit'})).toBeVisible();
    await expect(laws).toHaveCount(0);
  } finally { await server.close(); }
});
