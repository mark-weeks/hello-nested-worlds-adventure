import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { displayName } from '../src/names.js';
import { disclose } from './disclosures.js';
import { tumblerCode } from './tumbler.js';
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
    // The journey stops at the room the map shows as sealed, so the room is
    // what the server is asked for and what it refuses.
    expect(displayName(denial.node)).toBe('Mossbound Orchard Alcove');
    expect(displayName(denial.sealed_by)).toBe('Mossbound Orchard Alcove');
    const place = page.locator('#node-name');
    await expect(place).toHaveAttribute('title', denial.sealed_by);
    await expect(roomMarker).toHaveAttribute('aria-current', 'location');
    await expect(roomMarker).toHaveAccessibleName(/Seal threshold · You are outside/);
    await expect(childMarker).toHaveAccessibleName(/Beyond a seal/);
    await disclose(page, 'History');
    const feed = page.getByLabel('Recent events');
    // The notice stays in history. The question belongs only at the seal.
    const sealNotice = feed.getByText('▦ Mossbound Orchard Alcove is sealed — its question lists the tries that give its code', {exact: true});
    const sealPrompt = feed.getByText(denial.prompt, {exact: true});
    await expect(sealNotice).toHaveCount(1);
    await expect(sealPrompt).toHaveCount(0);
    await expect(feed).not.toContainText('Lucent Thorn Loom is sealed');

    const puzzle = await puzzleRead;
    expect(new URL(puzzle.url()).searchParams.get('node_name')).toBe(denial.sealed_by);
    const interact = page.getByRole('region', {name: 'Interact here'});
    await expect(interact.getByRole('button', {name: 'Puzzle', exact: true})).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#seal-notice')).toHaveText(
      'Mossbound Orchard Alcove is sealed. Type its key in the answer box below to enter. Its key is a code, worked out from the tries its question lists. Lucent Thorn Loom lies beyond the seal.');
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
    // The server's refusal has not been delivered, and the threshold is
    // already drawn: neither the room's inside nor the place beyond it shows.
    await expect(place).toHaveAttribute('title', denial.sealed_by);
    await expect(page.locator('#node-level')).toHaveText('Room · sealed · you are outside');
    await expect(page.locator('#seal-notice')).toContainText('Lucent Thorn Loom lies beyond the seal.');
    await expect(interact.getByRole('button', {name: 'Puzzle', exact: true})).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('textbox', {name: 'Puzzle answer', exact: true})).toHaveValue('');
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
    await expect(sealPrompt).toHaveCount(0);
  } finally {
    await server.close();
  }
});

for (const route of ['/app']) {
  test(`${route}: a question answered from another session stops looking answerable`, async ({page, browser}) => {
    const samples = JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));
    const keeper = samples[0].before.name;
    const server = await serveUX();
    const other = await browser.newContext();
    try {
      await enterUX(page, server, route, keeper);
      await page.locator('enfolded-navigation').getByRole('button', {name: /Mossbound Orchard Alcove/}).click();
      const answerBox = page.getByRole('textbox', {name: 'Puzzle answer', exact: true});
      await expect(answerBox).toBeEnabled();
      await expect(page.locator('#puzzle-solved-line')).toHaveCount(0);

      // The same lock is opened from a second session.
      const second = await other.newPage();
      await solveIn(second, server, keeper);
      // In the solving session the count leaves with the answer box, before any reload.
      await expect(second.locator('#puzzle-attempts')).toHaveCount(0);
      await expect(second.locator('#puzzle-solved-line')).toContainText('This question is answered. It asked:');
      await expect(second.getByRole('textbox', {name: 'Puzzle answer', exact: true})).toBeHidden();

      // The first session reads its open question again and offers no box.
      await expect(page.locator('#puzzle-solved-line')).toContainText('This question is answered. It asked:');
      await expect(answerBox).toBeHidden();
    } finally { await other.close(); await server.close(); }
  });
}

for (const route of ['/app']) {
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

for (const route of ['/app']) {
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

  test(`${route}: a seal's question carries its own clues and offers no conditions to read`, async ({page}) => {
    const samples = JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));
    const keeper = samples[0].before.name;
    const server = await serveUX();
    try {
      await enterUX(page, server, route, keeper);
      await page.locator('enfolded-navigation').getByRole('button', {name: /Mossbound Orchard Alcove/}).click();
      const interact = page.getByRole('region', {name: 'Interact here'});
      await expect(interact.getByText(/A tumbler seal keeps Mossbound Orchard Alcove\. Its code is three different digits/)).toBeVisible();
      // The code is deduced from the listed tries, not read from the place
      // above, so the question names no place to visit and no conditions.
      await expect(page.locator('#seal-notice')).not.toContainText('written in');
      await expect(page.locator('#question-evidence')).toHaveCount(0);
      await expect(page.locator('a[href*="puzzle/evidence"]')).toHaveCount(0);
    } finally {
      await server.close();
    }
  });
}

async function answerSeal(page) {
  const question = page.getByRole('region', {name: 'Interact here'}).getByText(/A tumbler seal keeps/);
  await page.getByRole('textbox', {name: 'Puzzle answer', exact: true}).fill(tumblerCode(await question.textContent()));
  await page.getByRole('button', {name: 'Submit', exact: true}).click();
  await expect(page.locator('#puzzle-solved-line')).toContainText('This question is answered. It asked:');
}

// Opens the Mossbound lock in the given page, as another session of the scene.
async function solveIn(second, server, keeper) {
  await enterUX(second, server, '/app', keeper);
  await second.locator('enfolded-navigation').getByRole('button', {name: /Mossbound Orchard Alcove/}).click();
  await answerSeal(second);
}

for (const view of ['scene', 'map']) {
  test(`automatic entry from the ${view} saves the opened room across reload`, async ({page}) => {
    const samples = JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));
    const keeper = samples[0].before.name;
    const server = await serveUX();
    const saved = async () => {
      const response = await page.request.get(server.url + '/position', {headers: {'X-Beta-Key': key}});
      return (await response.json()).position?.node;
    };
    try {
      if (view === 'scene') {
        // The attempt response must suffice if the live solve notice is missed.
        await page.routeWebSocket(/\/ws\?/, socket => {
          const upstream = socket.connectToServer();
          upstream.onMessage(message => {
            if (JSON.parse(message).type !== 'puzzle_solved') socket.send(message);
          });
        });
      }
      await enterUX(page, server, '/app', keeper);
      const heading = page.locator('#node-name');
      await expect(heading).toHaveAttribute('title', keeper, {timeout: 15000});
      await expect.poll(saved).toBe(keeper);
      if (view === 'map') {
        await page.getByRole('button', {name: 'World map', exact: true}).click();
        const map = page.getByRole('group', {name: 'World map'});
        await map.getByRole('button', {name: /Mossbound Orchard Alcove/}).click();
      } else {
        await page.locator('enfolded-navigation').getByRole('button', {name: /Mossbound Orchard Alcove/}).click();
      }
      await expect(heading).toHaveText('Mossbound Orchard Alcove');
      await expect(page.locator('#node-level')).toContainText('you are outside');
      const room = await heading.getAttribute('title');
      expect(await saved()).toBe(keeper);
      await answerSeal(page);
      await expect(page.locator('#seal-notice')).toContainText('You are inside.');
      await expect.poll(saved).toBe(room);
      await expect.poll(() => page.evaluate(() => sessionStorage.getItem('nw_threshold'))).toBeNull();
      await page.reload();
      await expect(heading).toHaveAttribute('title', room, {timeout: 15000});
      await expect(page.locator('#node-level')).toHaveText('Room');
      await expect(page.locator('#seal-notice')).toHaveCount(0);
    } finally { await server.close(); }
  });
}

async function solveElsewhere(context, server, keeper) {
  await solveIn(await context.newPage(), server, keeper);
}

test('repeated reloads keep an opened room until its arrival save succeeds', async ({page}) => {
  const samples = JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));
  const server = await serveUX();
  const saved = async () => {
    const response = await page.request.get(server.url + '/position', {headers: {'X-Beta-Key': key}});
    return (await response.json()).position?.node;
  };
  try {
    const keeper = samples[0].before.name;
    await enterUX(page, server, '/app', keeper);
    await expect.poll(saved).toBe(keeper);
    await page.locator('enfolded-navigation').getByRole('button', {name: /Mossbound Orchard Alcove/}).click();
    await expect(page.locator('#node-level')).toContainText('you are outside');
    const room = await page.locator('#node-name').getAttribute('title');
    // Reads still work. Lose every save of this room on both the solving
    // page and the first reload, where there is no longer a seal notice.
    const position = url => url.pathname === '/position';
    const entering = request => request.method() === 'POST' && position(new URL(request.url()))
      && request.postDataJSON().node === room;
    await page.route(position, route => entering(route.request()) ? route.abort() : route.continue());
    for (const enter of [() => answerSeal(page), () => page.reload()]) {
      await Promise.all([page.waitForEvent('requestfailed', entering), enter()]);
      await expect(page.locator('#node-name')).toHaveAttribute('title', room);
      await expect(page.locator('#node-level')).toHaveText('Room');
      expect(await saved()).toBe(keeper);
      expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('nw_threshold'))?.room)).toBe(room);
    }
    await page.unroute(position);
    await page.reload();
    await expect(page.locator('#node-name')).toHaveAttribute('title', room, {timeout: 15000});
    await expect(page.locator('#node-level')).toHaveText('Room');
    await expect.poll(saved).toBe(room);
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('nw_threshold'))).toBeNull();
  } finally { await server.close(); }
});

for (const route of ['/app']) {
  // What each client shows once it has received the solve notice for the room.
  const noticed = page => expect(page.locator('#seal-notice')).toHaveText('The seal has opened. You are inside.');
  const box = page => page.getByRole('textbox', {name: 'Puzzle answer', exact: true});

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

test('a place beyond a seal is never drawn, and a reload stays at the threshold', async ({page}) => {
  const samples = JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));
  const keeper = samples[0].before.name;
  const server = await serveUX();
  try {
    // Every heading the scene ever shows is recorded, so a place drawn for
    // a fraction of a second is caught as surely as one that stays.
    await page.addInitScript(() => {
      window.headings = [];
      new MutationObserver(() => {
        const title = document.getElementById('node-name')?.getAttribute('title');
        const level = document.getElementById('node-level')?.textContent;
        if (title) window.headings.push(`${level} | ${title}`);
      }).observe(document, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['title']});
    });
    await enterUX(page, server, '/app', keeper);
    await expect(page.getByText('● Connected to the shared world')).toBeVisible();
    await page.getByRole('button', {name: 'World map', exact: true}).click();
    const map = page.getByRole('group', {name: 'World map'});
    const roomMarker = map.getByRole('button', {name: /Mossbound Orchard Alcove/});
    const childMarker = map.getByRole('button', {name: /Lucent Thorn Loom/});
    await map.getByRole('button', {name: /Emberlit Orchard Terraces/}).focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await expect(roomMarker).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(childMarker).toBeFocused();
    await page.keyboard.press('Enter');
    const place = page.locator('#node-name');
    await expect(place).toHaveText('Mossbound Orchard Alcove');
    await expect(page.locator('#node-level')).toHaveText('Room · sealed · you are outside');
    await expect(page.locator('#seal-notice')).toContainText('Mossbound Orchard Alcove is sealed.');
    await expect(page.locator('#seal-notice')).toContainText('Lucent Thorn Loom lies beyond the seal.');
    // The lock says how hard it is in words.
    await expect(page.locator('#puzzle-difficulty')).toHaveText(/^ ?Difficulty [1-4] of 4$/);
    const room = await place.getAttribute('title');
    const seen = await page.evaluate(() => window.headings);
    expect(seen.filter(h => /Lucent Thorn Loom/.test(h))).toEqual([]);
    // The room is only ever shown from outside.
    expect(seen.filter(h => h.endsWith(`| ${room}`) && !h.startsWith('Room · sealed · you are outside'))).toEqual([]);

    // Choosing the place beyond again from the threshold changes nothing on screen.
    await page.evaluate(() => { window.headings = []; });
    await roomMarker.focus();
    await page.keyboard.press('ArrowRight');
    await expect(childMarker).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#seal-notice')).toContainText('Lucent Thorn Loom lies beyond the seal.');
    await expect(place).toHaveAttribute('title', room);
    expect((await page.evaluate(() => window.headings)).filter(h => /Lucent Thorn Loom/.test(h))).toEqual([]);

    // The server saved no position at the seal; the tab still returns to it.
    const saved = await page.request.get(server.url + '/position', {headers: {'X-Beta-Key': key}});
    expect((await saved.json()).position.node).toBe(keeper);
    await page.reload();
    await expect(place).toHaveAttribute('title', room);
    await expect(page.locator('#node-level')).toHaveText('Room · sealed · you are outside');
    await expect(page.locator('#seal-notice')).toContainText('Mossbound Orchard Alcove is sealed.');
    await expect(roomMarker).toHaveAccessibleName(/Seal threshold · You are outside/);
    await expect(page.locator('#seal-notice')).toContainText('Lucent Thorn Loom lies beyond the seal.');
    const after = await page.evaluate(() => window.headings);
    expect(after.filter(h => !h.endsWith(`| ${room}`))).toEqual([]);
    expect(after.filter(h => !h.startsWith('Room · sealed · you are outside'))).toEqual([]);

    // Walking away forgets the threshold: the next reload resumes where the player stands.
    // (The map view itself is kept across a reload.)
    await map.getByRole('button', {name: /Emberlit Orchard Terraces/}).click();
    await expect(place).toHaveAttribute('title', keeper);
    await expect(page.locator('#seal-notice')).toHaveCount(0);
    await page.reload();
    await expect(place).toHaveAttribute('title', keeper);
    await expect(page.locator('#seal-notice')).toHaveCount(0);
  } finally {
    await server.close();
  }
});

test('a link to a place beyond a seal arrives at the threshold and never draws the place', async ({page}) => {
  const samples = JSON.parse(await readFile(new URL('./fixtures/visual-language.json', import.meta.url), 'utf8'));
  const keeper = samples[0].before.name;
  const server = await serveUX();
  try {
    await enterUX(page, server, '/app', keeper);
    await expect(page.getByText('● Connected to the shared world')).toBeVisible();
    const world = await (await page.request.get(server.url + '/world?depth=8', {headers: {'X-Beta-Key': key}})).json();
    const find = (node, test) => test(node) ? node : (node.children || []).reduce((hit, child) => hit || find(child, test), null);
    const room = find(world.world, node => /^Mossbound Orchard Alcove/.test(node.name));
    const beyond = room.children.find(node => /^Lucent Thorn Loom/.test(node.name));
    expect(room.sealed).toBe(true);
    await page.addInitScript(() => {
      window.headings = [];
      new MutationObserver(() => {
        const title = document.getElementById('node-name')?.getAttribute('title');
        const level = document.getElementById('node-level')?.textContent;
        if (title) window.headings.push(`${level} | ${title}`);
      }).observe(document, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['title']});
    });
    // The refusal is held back, so only the client's own stop keeps the place undrawn.
    let refusal;
    const held = new Promise(resolve => { refusal = resolve; });
    await page.routeWebSocket(/\/ws\?/, socket => {
      const upstream = socket.connectToServer();
      socket.onMessage(message => upstream.send(message));
      upstream.onMessage(async message => {
        if (typeof message === 'string' && message.includes('"move_denied"')) await held;
        socket.send(message);
      });
    });
    await page.goto(server.url + `/app?node=${encodeURIComponent(beyond.name)}`);
    await expect(page.locator('#node-name')).toHaveAttribute('title', room.name);
    await expect(page.locator('#node-level')).toHaveText('Room · sealed · you are outside');
    await expect(page.locator('#seal-notice')).toContainText('Lucent Thorn Loom lies beyond the seal.');
    refusal();
    await expect(page.getByText('● Connected to the shared world')).toBeVisible();
    await expect(page.locator('#node-name')).toHaveAttribute('title', room.name);
    const seen = await page.evaluate(() => window.headings);
    expect(seen.filter(h => /Lucent Thorn Loom/.test(h))).toEqual([]);
    expect(seen.filter(h => h.endsWith(`| ${room.name}`) && !h.startsWith('Room · sealed · you are outside'))).toEqual([]);

    // A reload keeps the threshold the link stopped at, and where it was heading.
    await page.reload();
    await expect(page.locator('#node-name')).toHaveAttribute('title', room.name);
    await expect(page.locator('#node-level')).toHaveText('Room · sealed · you are outside');
    await expect(page.locator('#seal-notice')).toContainText('Lucent Thorn Loom lies beyond the seal.');

    // The threshold belongs to the invitation it was reached with. When the
    // tab's remembered copy carries another invitation's mark (another tab
    // changed the invitation, both viewers standing at the same place), the
    // reload goes where the server says this viewer stands.
    // The mark is changed as the next page starts, before the app reads it,
    // so nothing the open page still writes can put its own mark back.
    await page.addInitScript(() => {
      if (sessionStorage.getItem('test_other_invite')) return;
      sessionStorage.setItem('test_other_invite', '1');
      const kept = JSON.parse(sessionStorage.getItem('nw_threshold'));
      if (!kept || !/^[0-9a-f]{8}$/.test(kept.invite)) { window.noMark = true; return; }
      sessionStorage.setItem('nw_threshold', JSON.stringify({...kept, invite: kept.invite === '00000000' ? '00000001' : '00000000'}));
    });
    await page.reload();
    await expect(page.locator('#node-name')).toHaveAttribute('title', keeper);
    await expect(page.locator('#seal-notice')).toHaveCount(0);
    expect(await page.evaluate(() => window.noMark)).toBeFalsy();
  } finally {
    await server.close();
  }
});
