import { expect, test } from '@playwright/test';
import { enterUX, serveUX } from './ux-fixture.js';

// Places of the launch world whose question is a board or the Resonant Word.
const open = async (page, server, place) => {
  await enterUX(page, server, '/app', place);
  await expect(page.locator('#node-name')).toHaveAttribute('title', place);
  const interact = page.getByRole('region', {name: 'Interact here'});
  await interact.getByRole('button', {name: 'Puzzle', exact: true}).click();
  return interact;
};
const solved = page => expect(page.locator('#puzzle-solved-line')).toContainText('This question is answered. It asked:');

test('a lamp board is worked by pressing lamps, by pointer or keyboard, and its moves are the answer', async ({page}) => {
  const server = await serveUX();
  try {
    const interact = await open(page, server, 'Verdant Lantern Chapel');
    const board = interact.getByRole('group', {name: 'Lamps board, 3 by 3'});
    await expect(board.getByRole('button')).toHaveCount(9);
    // A board has no answer box: nothing is typed.
    await expect(page.getByRole('textbox', {name: 'Puzzle answer', exact: true})).toBeHidden();
    const submit = interact.getByRole('button', {name: 'Submit these moves', exact: true});
    await expect(submit).toBeDisabled();
    await expect(board.getByRole('button', {name: 'Lamp A1, dark', exact: true})).toBeVisible();
    await expect(board.getByRole('button', {name: 'Lamp B1, lit', exact: true})).toBeVisible();

    // A press flips the lamp and its neighbours; Undo takes it back.
    await board.getByRole('button', {name: 'Lamp B2, dark', exact: true}).click();
    await expect(board.getByRole('button', {name: 'Lamp B1, dark', exact: true})).toBeVisible();
    await expect(page.locator('#board-status')).toHaveText('1 move made.');
    await interact.getByRole('button', {name: 'Undo', exact: true}).click();
    await expect(page.locator('#board-status')).toHaveText('No moves yet.');
    await expect(board.getByRole('button', {name: 'Lamp B1, lit', exact: true})).toBeVisible();

    await board.getByRole('button', {name: /^Lamp A2,/}).click();
    await board.getByRole('button', {name: /^Lamp C3,/}).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#board-status')).toHaveText('2 moves made. Every lamp is lit. Submit to answer.');
    await expect(page.locator('#board-moves')).toHaveText('Your moves: A2 C3');
    await expect(board.getByRole('button', {name: /, dark$/})).toHaveCount(0);
    await submit.click();
    await solved(page);
    await expect(page.locator('#puzzle-board')).toHaveCount(0);
  } finally { await server.close(); }
});

test('moves that do not reach the goal cost an attempt and leave the board workable without showing a hint', async ({page}) => {
  const server = await serveUX();
  try {
    const interact = await open(page, server, 'Verdant Lantern Chapel');
    const board = interact.getByRole('group', {name: 'Lamps board, 3 by 3'});
    await board.getByRole('button', {name: /^Lamp B2,/}).click();
    await interact.getByRole('button', {name: 'Submit these moves', exact: true}).click();
    await expect(interact.getByText('These moves do not reach the goal. 2 attempts left.')).toBeVisible();
    await expect(interact).not.toContainText(/Hint:|Pressing a lamp twice undoes it/);
    await interact.getByRole('button', {name: 'Start over', exact: true}).click();
    await expect(board.getByRole('button', {name: 'Lamp B1, lit', exact: true})).toBeVisible();
  } finally { await server.close(); }
});

test('a sliding frame moves only tiles beside the gap and is solved in reading order', async ({page}) => {
  const server = await serveUX();
  try {
    const interact = await open(page, server, 'Lucent Orchard Reliquary');
    const board = interact.getByRole('group', {name: 'Sliding frame board, 3 by 3'});
    await expect(board.getByRole('button', {name: 'Tile 7', exact: true})).toBeDisabled();
    await expect(board.getByRole('button', {name: 'Tile 3, beside the gap', exact: true})).toBeEnabled();
    for (const tile of [3, 6, 4, 5, 7, 4, 5, 8]) await board.getByRole('button', {name: new RegExp(`^Tile ${tile}\\b`)}).click();
    await expect(page.locator('#board-status')).toHaveText('8 moves made. The tiles are in order. Submit to answer.');
    await interact.getByRole('button', {name: 'Submit these moves', exact: true}).click();
    await solved(page);
  } finally { await server.close(); }
});

test('sliding tiles from the keyboard keeps focus on the board', async ({page}) => {
  const server = await serveUX();
  try {
    const interact = await open(page, server, 'Lucent Orchard Reliquary');
    const board = interact.getByRole('group', {name: 'Sliding frame board, 3 by 3'});
    // Each slide replaces the pressed button with the gap. Focus follows the
    // tile, so consecutive slides need no pointer and Tab stays in the board.
    await board.getByRole('button', {name: /^Tile 3\b/}).focus();
    await page.keyboard.press('Enter');
    await expect(board.getByRole('button', {name: /^Tile 3\b/})).toBeFocused();
    await board.getByRole('button', {name: /^Tile 6\b/}).focus();
    await page.keyboard.press('Enter');
    await expect(board.getByRole('button', {name: /^Tile 6\b/})).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(board.getByRole('button', {name: /^Tile 6\b/})).toBeFocused();
    await expect(page.locator('#board-status')).toHaveText('3 moves made.');
    // Undo back to nothing switches Undo off; focus returns to a tile.
    const undo = interact.getByRole('button', {name: 'Undo', exact: true});
    await undo.focus();
    for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
    await expect(page.locator('#board-status')).toHaveText('No moves yet.');
    await expect(board.getByRole('button', {name: /beside the gap$/}).first()).toBeFocused();
  } finally { await server.close(); }
});

test('a board takes no more moves than the server reads, and a list at that limit is still judged', async ({page}) => {
  const server = await serveUX();
  try {
    // The served limit is 400; four keeps the test short.
    let served;
    await page.route(url => url.pathname === '/puzzle', async route => {
      const response = await route.fetch();
      const body = await response.json();
      served = body.max_moves;
      await route.fulfill({response, json: {...body, max_moves: 4}});
    });
    const interact = await open(page, server, 'Verdant Lantern Chapel');
    const board = interact.getByRole('group', {name: 'Lamps board, 3 by 3'});
    await expect(board.getByRole('button')).toHaveCount(9);
    expect(served).toBe(400);
    const press = name => board.getByRole('button', {name: new RegExp(`^Lamp ${name},`)}).click();
    for (let i = 0; i < 4; i++) await press('B2');
    await expect(page.locator('#board-status')).toHaveText('4 moves made. That is the most moves a board takes (4). Undo some, or start over.');
    // A fifth press is not taken, and the lamps stay as they were.
    await press('A2');
    await expect(page.locator('#board-moves')).toHaveText('Your moves: B2 B2 B2 B2');
    await expect(board.getByRole('button', {name: 'Lamp A2, dark', exact: true})).toBeVisible();
    // Undo stays available, and a list of exactly the limit is accepted.
    const undo = interact.getByRole('button', {name: 'Undo', exact: true});
    await undo.click(); await undo.click();
    await press('A2'); await press('C3');
    await expect(page.locator('#board-status')).toHaveText('4 moves made. Every lamp is lit. Submit to answer.');
    await interact.getByRole('button', {name: 'Submit these moves', exact: true}).click();
    await solved(page);
  } finally { await page.unrouteAll({behavior: 'wait'}).catch(() => {}); await server.close(); }
});

test('turning channels shows where the water reaches and is solved by turning tiles', async ({page}) => {
  const server = await serveUX();
  try {
    const interact = await open(page, server, 'Bright Salt Mirror');
    const board = interact.getByRole('group', {name: 'Turning channels board, 3 by 3'});
    await expect(board.getByRole('button', {name: 'Channel A1, the spring, open south, water reaches it', exact: true})).toBeVisible();
    await expect(board.getByRole('button', {name: /^Channel C3, the basin, open north, dry$/})).toBeVisible();
    for (const cell of 'a1 a1 a1 b1 a2 a2 b2 b2 a3 a3 b3 b3 b3 c3 c3 c3'.split(' ')) await board.locator(`[data-cell="${cell}"]`).click();
    await expect(board.getByRole('button', {name: /^Channel C3, the basin, .*water reaches it$/})).toBeVisible();
    await expect(page.locator('#board-status')).toContainText('The water reaches the basin. Submit to answer.');
    await interact.getByRole('button', {name: 'Submit these moves', exact: true}).click();
    await solved(page);
  } finally { await server.close(); }
});

test('the Resonant Word keeps what it answered to each miss in view', async ({page}) => {
  const server = await serveUX();
  try {
    const interact = await open(page, server, 'Amber Ember Mechanism');
    const box = page.getByRole('textbox', {name: 'Puzzle answer', exact: true});
    const submit = interact.getByRole('button', {name: 'Submit', exact: true});
    // No world conditions belong to this question.
    await expect(page.locator('#question-evidence')).toHaveCount(0);
    await box.fill('harp');
    await submit.click();
    const echoes = page.locator('#puzzle-echoes li');
    await expect(echoes).toHaveCount(1);
    await expect(echoes.first()).toContainText('HARP echoes.');
    await expect(echoes.first()).toContainText('Ringing true in place: H (1), A (2), P (4).');
    await expect(interact.getByText('Not the word. 5 attempts left.')).toBeVisible();
    await box.fill('heap');
    await submit.click();
    await expect(echoes).toHaveCount(2);
    // On return, the current traveler's echoes are still there. The draft
    // itself is not restored.
    await page.reload();
    await interact.getByRole('button', {name: 'Puzzle', exact: true}).click();
    await expect(echoes).toHaveCount(2);
    await expect(echoes.first()).toContainText('HARP echoes.');
    await expect(echoes.last()).toContainText('HEAP echoes.');
    await expect(box).toHaveValue('');
    await box.fill('hasp');
    await submit.click();
    await solved(page);
    await expect(echoes).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem('nw_puzzle_echoes'))).toBeNull();
  } finally { await server.close(); }
});
