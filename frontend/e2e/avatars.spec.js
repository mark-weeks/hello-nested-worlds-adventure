import { test, expect } from '@playwright/test';
import { serveUX, enterUX } from './ux-fixture.js';
import { openAccount } from './disclosures.js';

async function checkIcons(page) {
  const links = page.locator('link[rel="icon"]');
  await expect(links).toHaveCount(2);
  const names = await links.evaluateAll(async icons => Promise.all(icons.map(async icon => {
    const image = new Image();
    image.src = icon.href;
    await image.decode();
    return new URL(icon.href).pathname.split('/').pop();
  })));
  expect(names.sort()).toEqual(['favicon.ico', 'favicon.svg']);
}

test('the small-screen chooser and Identity share artwork, separate previews from saves, and keep the tab icon', async ({ page }) => {
  const server = await serveUX();
  try {
    await page.setViewportSize({width: 320, height: 568});
    await page.goto(server.url + '/app');
    await checkIcons(page);
    await enterUX(page, server, '/app', 'Emberlit Orchard Terraces');
    const menu = await openAccount(page);
    const choices = menu.getByRole('menuitemradio');
    await expect(choices).toHaveCount(16);
    await expect.poll(() => choices.locator('img').evaluateAll(
      images => images.filter(i => i.complete && i.naturalWidth > 0).length
    )).toBe(16);
    expect(await menu.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom <= innerHeight)).toBe(true);
    await choices.first().press('ArrowDown');
    await expect(menu.getByRole('menuitemradio', { name: 'Moth' })).toBeFocused();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowLeft');
    await expect(menu.getByRole('menuitemradio', { name: 'Weaver' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu.getByRole('status')).toHaveText('Avatar saved.');
    await expect(page.locator('#btn-account img')).toHaveAttribute('src', '/app/avatars/weaver.svg');
    await page.keyboard.press('ArrowDown');
    const link = menu.getByRole('menuitem', { name: /Identity/ });
    await expect(link).toBeFocused();
    await link.press('Enter');

    const weaver = page.getByRole('radio', { name: 'Weaver' });
    await expect(weaver).toBeChecked();
    await checkIcons(page);
    await expect(page.getByRole('radio')).toHaveCount(16);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await weaver.press('ArrowLeft');
    await expect(page.getByRole('img', { name: 'Scout avatar' })).toBeVisible();
    await page.reload();
    await expect(weaver).toBeChecked();
    await page.getByRole('radio', {name: 'Pilot'}).check();
    await expect(page.getByRole('checkbox')).not.toBeChecked();
    await page.getByRole('button', {name: 'Save profile'}).click();
    await expect(page.getByText('Profile saved.')).toBeVisible();
    await page.getByRole('link', {name: 'Back to world'}).click();
    await expect(page.locator('#btn-account img')).toHaveAttribute('src', '/app/avatars/pilot.svg');
  } finally {
    await server.close();
  }
});
