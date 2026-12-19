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

test('moves that do not reach the goal cost an attempt, earn a hint and leave the board workable', async ({page}) => {
  const server = await serveUX();
  try {
    const interact = await open(page, server, 'Verdant Lantern Chapel');
    const board = interact.getByRole('group', {name: 'Lamps board, 3 by 3'});
    await board.getByRole('button', {name: /^Lamp B2,/}).click();
    await interact.getByRole('button', {name: 'Submit these moves', exact: true}).click();
    await expect(interact.getByText('These moves do not reach the goal. 2 attempts left.')).toBeVisible();
    await expect(interact.getByText(/^Hint: Pressing a lamp twice undoes it/)).toBeVisible();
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
    await box.fill('hasp');
    await submit.click();
    await solved(page);
  } finally { await server.close(); }
});
