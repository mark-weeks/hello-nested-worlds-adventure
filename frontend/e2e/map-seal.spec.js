import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { displayName } from '../src/names.js';
import { disclose } from './disclosures.js';
import { enterUX, key, serveUX } from './ux-fixture.js';

test('a map jump under a seal opens the room’s puzzle and a late refusal leaves later travel alone', async ({page}) => {
  const samples = JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));
  const keeper = samples[0].before.name;
  const server = await serveUX();
  try {
    // The fixture server generates the move_denied frames. For the second
    // trip, pause one real frame in the browser until the player has left.
    await page.addInitScript(() => {
      window.WebSocket = class extends WebSocket {
        constructor(...args) {
          super(...args);
          this.addEventListener('message', event => {
            const frame = JSON.parse(event.data);
            if (frame.type !== 'move_denied' || frame.reason !== 'sealed') return;
            window.sealFrame = frame;
            window.sealFrameCount = (window.sealFrameCount || 0) + 1;
            if (window.holdNextSeal) {
              window.holdNextSeal = false;
              event.stopImmediatePropagation();
              window.deliverSeal = () => this.dispatchEvent(new MessageEvent('message', {data: event.data}));
            }
          });
        }
      };
    });
    await page.setViewportSize({width: 320, height: 740});
    await enterUX(page, server, '/app', keeper);
    await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
    await expect(page.getByText('● Connected to the shared world')).toBeVisible();
    await page.getByRole('button', {name: 'World map', exact: true}).click();
    const map = page.getByRole('group', {name: 'World map'});
    const keeperMarker = map.getByRole('button', {name: /Emberlit Orchard Terraces/});
    const roomMarker = map.getByRole('button', {name: /Mossbound Orchard Alcove/});
    const childMarker = map.getByRole('button', {name: /Lucent Thorn Loom/});
    const siblingMarker = map.getByRole('button', {name: /Fallow Orchard Chest/});
    async function travelUnderSeal() {
      await keeperMarker.focus();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowDown');
      await expect(roomMarker).toBeFocused();
      await page.keyboard.press('ArrowRight');
      await expect(childMarker).toBeFocused();
      // With large text, the two wrapped marker labels still need separate hit targets.
      await expect.poll(async () => {
        const [loom, chest] = await Promise.all([childMarker.boundingBox(), siblingMarker.boundingBox()]);
        return chest.y - (loom.y + loom.height);
      }).toBeGreaterThanOrEqual(0);
      await page.keyboard.press('Enter');
    }

    // The refusal itself brings the room's puzzle forward: no click asks for it.
    const puzzleRead = page.waitForResponse(response => new URL(response.url()).pathname === '/puzzle');
    await travelUnderSeal();
    await page.waitForFunction(() => window.sealFrame);
    const denial = await page.evaluate(() => window.sealFrame);
    expect(displayName(denial.node)).toBe('Lucent Thorn Loom');
    expect(displayName(denial.sealed_by)).toBe('Mossbound Orchard Alcove');
    const place = page.locator('#node-name');
    await expect(place).toHaveAttribute('title', denial.sealed_by);
    await expect(roomMarker).toHaveAttribute('aria-current', 'location');
    await expect(roomMarker).toHaveAccessibleName(/Seal threshold/);
    await expect(childMarker).toHaveAccessibleName(/Beyond a seal/);
    await disclose(page, 'History & journal');
    const feed = page.getByLabel('Recent events');
    // The room's own prompt now reads its name as the feed shows it, so the
    // notice is told apart by the line the client writes around that name.
    const sealNotice = feed.getByText(/▦ Mossbound Orchard Alcove is sealed — its key is written in/);
    const sealPrompt = feed.getByText(denial.prompt, {exact: true});
    await expect(sealNotice).toHaveCount(1);
    await expect(sealPrompt).toHaveCount(1);
    await expect(feed).not.toContainText('Lucent Thorn Loom is sealed');

    const puzzle = await puzzleRead;
    expect(new URL(puzzle.url()).searchParams.get('node_name')).toBe(denial.sealed_by);
    const interact = page.getByRole('region', {name: 'Interact here'});
    await expect(interact.getByRole('button', {name: 'Puzzle', exact: true})).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#seal-notice')).toHaveText(
      `This place is sealed. Type its key in the answer box below to enter. The key is written in ${displayName(denial.keeper)}. ${displayName(denial.node)} lies beyond the seal.`);
    await expect(page.getByRole('region', {name: 'Interact here'}).getByText(denial.prompt, {exact: true})).toBeVisible();
    // Refused at the seal, the player reads that they are outside, not the room's interior.
    await expect(page.locator('#node-level')).toHaveText('Room · sealed · you are outside');
    await expect(page.locator('#node-description')).toHaveText('You stand at its threshold. What is inside stays out of reach until the seal opens.');
    const saved = await page.request.get(server.url + '/position', {headers: {'X-Beta-Key': key}});
    expect((await saved.json()).position.node).toBe(keeper);
    expect(await page.evaluate(() => window.sealFrameCount)).toBe(1);

    await keeperMarker.click();
    await page.evaluate(() => { window.holdNextSeal = true; });
    await travelUnderSeal();
    await page.waitForFunction(() => typeof window.deliverSeal === 'function');
    await keeperMarker.click();
    await expect(place).toHaveAttribute('title', keeper);
    await page.evaluate(async () => {
      window.deliverSeal();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await expect(place).toHaveAttribute('title', keeper);
    await expect(keeperMarker).toHaveAttribute('aria-current', 'location');
    // The line belongs to the refused room: it left with the player, and the
    // late refusal for a place they are no longer in does not raise it here.
    await expect(page.locator('#seal-notice')).toHaveCount(0);
    await expect(sealNotice).toHaveCount(1);
    await expect(sealPrompt).toHaveCount(1);
  } finally {
    await server.close();
  }
});

test('the explorer answers a refused entry with the seal line and the room’s puzzle', async ({page}) => {
  const samples = JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));
  const keeper = samples[0].before.name;
  const server = await serveUX();
  try {
    await enterUX(page, server, '/map', keeper);
    await expect(page.locator('#node-name')).toHaveText('Emberlit Orchard Terraces');
    const room = page.locator('enfolded-navigation').getByRole('button', {name: /Mossbound Orchard Alcove/});
    await expect(room).toContainText('Sealed · solve its puzzle to enter');
    await expect(page.locator('#seal-notice')).toBeHidden();
    await room.click();
    await expect(page.locator('#seal-notice')).toHaveText(
      'This place is sealed. Type its key in the answer box below to enter. The key is written in Emberlit Orchard Terraces.');
    await expect(page.locator('#btn-puzzle')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#panel-puzzle')).toBeVisible();
    // Refused at the seal, the explorer too says the player is outside, and
    // its conditions tell the lock as a seal without the generated puzzle flag.
    await expect(page.locator('#node-level')).toHaveText('Room · sealed · you are outside');
    await expect(page.locator('#node-description')).toHaveText('You stand at its threshold. What is inside stays out of reach until the seal opens.');
    const conditions = page.locator('#node-props');
    await expect(conditions.locator('.prop-row', {hasText: /^seal/})).toHaveText('sealsealed');
    await expect(conditions).not.toContainText(/has.puzzle|locked/);
    // Walking away retires the line with the room it belonged to.
    await page.locator('enfolded-navigation').getByRole('button', {name: /Emberlit Orchard Terraces/}).first().click();
    await expect(page.locator('#node-name')).toHaveText('Emberlit Orchard Terraces');
    await expect(page.locator('#seal-notice')).toBeHidden();
    await expect(page.locator('#node-level')).toHaveText('Region');
    await expect(page.locator('#node-description')).not.toContainText('threshold');
  } finally { await server.close(); }
});

for (const route of ['/app', '/map']) {
  test(`${route}: a question answered from another session stops looking answerable`, async ({page, browser}) => {
    const samples = JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));
    const keeper = samples[0].before.name;
    const server = await serveUX();
    const other = await browser.newContext();
    try {
      await enterUX(page, server, route, keeper);
      await page.locator('enfolded-navigation').getByRole('button', {name: /Mossbound Orchard Alcove/}).click();
      const answerBox = route === '/app' ? page.getByRole('textbox', {name: 'Puzzle answer', exact: true}) : page.locator('#puzzle-answer');
      await expect(answerBox).toBeEnabled();
      await expect(page.locator('#puzzle-solved-line')).toHaveCount(0);

      // The same lock is opened from a second session, in the explorer.
      const second = await other.newPage();
      await enterUX(second, server, '/map', keeper);
      const held = await (await second.request.get(server.url + '/world?depth=8', {headers: {'X-Beta-Key': key}})).json();
      const find = node => node.name === keeper ? node : (node.children || []).map(find).find(Boolean);
      await second.locator('enfolded-navigation').getByRole('button', {name: /Mossbound Orchard Alcove/}).click();
      const prompt = await second.locator('#puzzle-content .puzzle-prompt').textContent();
      const asked = /name its (.+), and the way opens/.exec(prompt)[1].replaceAll(' ', '_');
      await second.locator('#puzzle-answer').fill(String(find(held.world).properties[asked]));
      await second.getByRole('button', {name: 'Submit', exact: true}).click();
      // In the solving session the count leaves with the answer box, before any reload.
      await expect(second.locator('#puzzle-result')).toHaveText('Correct.');
      await expect(second.locator('#attempt-info')).toHaveText('');
      await expect(second.locator('#puzzle-solved-line')).toHaveText('This question is answered. It asked:');
      await expect(second.locator('#puzzle-answer')).toBeHidden();

      // The first session reads its open question again and offers no box.
      await expect(page.locator('#puzzle-solved-line')).toContainText('This question is answered. It asked:');
      await expect(answerBox).toBeHidden();
    } finally { await other.close(); await server.close(); }
  });
}

test('an explorer jump beneath a seal lands on the sealing room and its puzzle, with one refusal', async ({page}) => {
  const samples = JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));
  const keeper = samples[0].before.name;
  const server = await serveUX();
  try {
    await page.addInitScript(() => {
      window.WebSocket = class extends WebSocket {
        constructor(...args) {
          super(...args);
          this.addEventListener('message', event => {
            const frame = JSON.parse(event.data);
            if (frame.type === 'move_denied') (window.sealFrames ||= []).push(frame);
          });
        }
      };
    });
    await enterUX(page, server, '/map', keeper);
    await expect(page.locator('#node-name')).toHaveText('Emberlit Orchard Terraces');
    // A traveler row or an observed outcome can name any place: here, one inside the sealed room.
    const world = await (await page.request.get(server.url + '/world?depth=8', {headers: {'X-Beta-Key': key}})).json();
    const find = (node, path) => /^Lucent Thorn Loom/.test(node.name) ? {name: node.name, address: path}
      : (node.children || []).map((child, i) => find(child, path + (i + 1))).find(Boolean);
    const loom = find(world.world, '');
    await page.evaluate(({name, address}) => jumpTo(name, address), loom);
    await expect(page.locator('#node-name')).toHaveText('Mossbound Orchard Alcove');
    await expect(page.locator('#seal-notice')).toHaveText(
      'This place is sealed. Type its key in the answer box below to enter. The key is written in Emberlit Orchard Terraces.');
    await expect(page.locator('#btn-puzzle')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#panel-puzzle')).toContainText('Mossbound Orchard Alcove is sealed');
    await disclose(page, 'History & journal');
    await expect(page.locator('#event-feed')).toContainText('▦ Mossbound Orchard Alcove is sealed');
    await expect(page.locator('#event-feed')).not.toContainText('Lucent Thorn Loom is sealed');
    expect(await page.evaluate(() => window.sealFrames.length)).toBe(1);
  } finally { await server.close(); }
});

for (const route of ['/app', '/map']) {
  test(`${route}: a room whose lock has been opened is no longer listed as sealed`, async ({page}) => {
    const samples = JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));
    const keeper = samples[0].before.name;
    const server = await serveUX();
    try {
      // The server says which locked rooms are open now; here one is opened in
      // the served world, as a human solve leaves it.
      await page.route(url => url.pathname === '/world', async intercepted => {
        const response = await intercepted.fetch();
        const body = await response.json();
        const open = node => {
          if (/^Mossbound Orchard Alcove/.test(node.name)) { expect(node.sealed).toBe(true); node.sealed = false; }
          (node.children || []).forEach(open);
        };
        open(body.world);
        await intercepted.fulfill({response, json: body});
      });
      await enterUX(page, server, route, keeper);
      const room = page.locator('enfolded-navigation').getByRole('button', {name: /Mossbound Orchard Alcove/});
      await expect(room).toContainText('Seal open');
      await expect(room).not.toContainText('Sealed · solve its puzzle to enter');
    } finally {
      await server.close();
    }
  });
}

for (const route of ['/app', '/map']) {
  test(`${route}: a passage redraws when only its seal state changes`, async ({page}) => {
    const samples = JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));
    const server = await serveUX();
    try {
      await enterUX(page, server, route, samples[0].before.name);
      const room = page.locator('enfolded-navigation').getByRole('button', {name: /Mossbound Orchard Alcove/});
      await expect(room).toContainText('Sealed · solve its puzzle to enter');
      // What a refreshed room hands the passages after a solve: the same
      // place, with nothing changed but the served seal state. In /app a
      // render still settling from arrival can hand the element its earlier
      // context back, so the hand-over is repeated until the label follows
      // it. A passage that never redraws on this change still fails.
      await expect(async () => {
        await page.evaluate(() => {
          const nav = document.querySelector('enfolded-navigation'), ctx = nav.ctx;
          nav.context = {...ctx, node: {...ctx.node, children: ctx.node.children.map(
            child => /^Mossbound Orchard Alcove/.test(child.name) ? {...child, sealed: false} : child)}};
        });
        await expect(room).toContainText('Seal open', {timeout: 1000});
      }).toPass({timeout: 10000});
    } finally {
      await server.close();
    }
  });

  test(`${route}: a lock shows the conditions it opened with beside the question, with no keyed link`, async ({page}) => {
    const samples = JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));
    const keeper = samples[0].before.name;
    const server = await serveUX();
    try {
      await enterUX(page, server, route, keeper);
      await page.locator('enfolded-navigation').getByRole('button', {name: /Mossbound Orchard Alcove/}).click();
      const evidence = page.locator('#question-evidence');
      await evidence.getByText('Conditions when this question opened', {exact: true}).click();
      // The keeper's conditions as the question saw them, in the game's words.
      await expect(evidence).toContainText('Emberlit Orchard Terraces');
      await expect(evidence).toContainText('weather');
      await expect(evidence).not.toContainText('has_');
      await expect(page.locator('a[href*="puzzle/evidence"]')).toHaveCount(0);
    } finally {
      await server.close();
    }
  });
}

// Opens the Mossbound lock from a second session, in the explorer.
async function solveElsewhere(context, server, keeper) {
  const second = await context.newPage();
  await enterUX(second, server, '/map', keeper);
  const held = await (await second.request.get(server.url + '/world?depth=8', {headers: {'X-Beta-Key': key}})).json();
  const find = node => node.name === keeper ? node : (node.children || []).map(find).find(Boolean);
  await second.locator('enfolded-navigation').getByRole('button', {name: /Mossbound Orchard Alcove/}).click();
  const prompt = await second.locator('#puzzle-content .puzzle-prompt').textContent();
  const asked = /name its (.+), and the way opens/.exec(prompt)[1].replaceAll(' ', '_');
  await second.locator('#puzzle-answer').fill(String(find(held.world).properties[asked]));
  await second.getByRole('button', {name: 'Submit', exact: true}).click();
  await expect(second.locator('#puzzle-result')).toHaveText('Correct.');
}

for (const route of ['/app', '/map']) {
  // What each client shows once it has received the solve notice for the room.
  const noticed = page => route === '/app'
    ? expect(page.locator('#seal-notice')).toHaveText('The seal has opened. You are inside.')
    : expect(page.locator('#seal-notice')).toBeHidden();
  const box = page => route === '/app' ? page.getByRole('textbox', {name: 'Puzzle answer', exact: true}) : page.locator('#puzzle-answer');

  test(`${route}: a wrong guess answered after someone else's solve does not leave the question open`, async ({page, browser}) => {
    const samples = JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));
    const keeper = samples[0].before.name;
    const server = await serveUX();
    const other = await browser.newContext();
    let release;
    const held = new Promise(resolve => { release = resolve; });
    try {
      // The server processes the guess; its finished response waits in the browser.
      await page.route(url => url.pathname === '/puzzle/attempt', async route => {
        const response = await route.fetch(); await held; await route.fulfill({response});
      });
      await enterUX(page, server, route, keeper);
      await page.locator('enfolded-navigation').getByRole('button', {name: /Mossbound Orchard Alcove/}).click();
      await box(page).fill('not the answer');
      const guessed = page.waitForRequest(request => new URL(request.url()).pathname === '/puzzle/attempt');
      await page.getByRole('button', {name: 'Submit', exact: true}).click();
      await guessed;
      await solveElsewhere(other, server, keeper);
      await noticed(page);
      release();
      await expect(page.locator('#puzzle-solved-line')).toContainText('This question is answered. It asked:');
      await expect(box(page)).toBeHidden();
    } finally { release(); await page.unrouteAll({behavior: 'wait'}).catch(() => {}); await other.close(); await server.close(); }
  });

  test(`${route}: an older read of the question arriving late does not undo the answered view`, async ({page, browser}) => {
    const samples = JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));
    const keeper = samples[0].before.name;
    const server = await serveUX();
    const other = await browser.newContext();
    let release, first = true;
    const held = new Promise(resolve => { release = resolve; });
    try {
      // The first, unsolved read is answered by the server and then held back.
      await page.route(url => url.pathname === '/puzzle', async route => {
        if (!first) return route.continue();
        first = false;
        const response = await route.fetch(); await held; await route.fulfill({response});
      });
      await enterUX(page, server, route, keeper);
      const asked = page.waitForRequest(request => new URL(request.url()).pathname === '/puzzle');
      await page.locator('enfolded-navigation').getByRole('button', {name: /Mossbound Orchard Alcove/}).click();
      await asked;
      await solveElsewhere(other, server, keeper);
      await expect(page.locator('#puzzle-solved-line')).toContainText('This question is answered. It asked:');
      release();
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)));
      await expect(page.locator('#puzzle-solved-line')).toContainText('This question is answered. It asked:');
      await expect(box(page)).toBeHidden();
    } finally { release(); await page.unrouteAll({behavior: 'wait'}).catch(() => {}); await other.close(); await server.close(); }
  });
}
