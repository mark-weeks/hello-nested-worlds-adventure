import { expect, test } from '@playwright/test';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// A stored UTC time can fall on the previous local day.
test.use({ timezoneId: "America/Los_Angeles" });

// The production bundle does not replay effects. Exercise the actual component
// in React development StrictMode rather than approximating it with DOM calls.
let dev, cache, url;
test.beforeAll(async () => {
  const frontend = path.resolve(import.meta.dirname, '..');
  cache = await mkdtemp(path.join(tmpdir(), 'enfolded-chronicle-vite-'));
  dev = await createServer({
    configFile: false, plugins: [react()], root: frontend,
    cacheDir: cache,
    server: { host: '127.0.0.1', port: 0, fs: { allow: [path.dirname(frontend)] } },
  });
  await dev.listen();
  url = `http://127.0.0.1:${dev.httpServer.address().port}/e2e/fixtures/chronicle-strict-mode.html`;
});
test.afterAll(async () => {
  await dev?.close();
  if (cache) await rm(cache, { recursive: true, force: true });
});

for (const closeWith of ['button', 'Escape']) {
  test(`Chronicle restores its opener after ${closeWith} in development StrictMode`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/chronicle?*', r => r.fulfill({ json: {
      entries: [], total: 0, era_now: 'Quiet', next_before: null,
    } }));
    await page.goto(url);
    const opener = page.getByRole('button', { name: 'View full chronicle' });
    const dialog = page.getByRole('dialog', { name: 'World Chronicle' });
    for (let visit = 0; visit < 2; visit++) {
      await opener.focus(); await page.keyboard.press('Enter');
      await expect(dialog).toBeVisible();
      await expect(page.getByTestId('effect-setups')).toHaveText('2');
      expect(await dialog.evaluate(el => el.matches(':modal'))).toBe(true);
      if (closeWith === 'Escape') await page.keyboard.press('Escape');
      else await dialog.getByRole('button', { name: 'close', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
    }
    expect(errors).toEqual([]);
  });
}

test("Chronicle distinguishes pending, unavailable and truly empty world history", async ({ page }) => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  let calls = 0;
  await page.route("**/chronicle?*", async route => {
    if (++calls === 1) {
      await pending;
      return route.fulfill({status: 503, json: {error: "temporarily unavailable"}});
    }
    return route.fulfill({json: {total: 0, entries: [], next_before: null, era_now: "Quiet"}});
  });
  await page.goto(url);
  await page.getByRole("button", {name: "View full chronicle"}).click();
  const dialog = page.getByRole("dialog");
  try {
    await expect(dialog.getByRole("status")).toHaveText("Loading world history…");
    await expect(dialog).not.toContainText("You would be first");
    await expect(dialog.getByRole("button", {name: "further back"})).toHaveCount(0);
  } finally { release(); }
  await expect(dialog.getByRole("status")).toContainText("unreadable");
  await expect(dialog).not.toContainText("No public events");
  await dialog.getByRole("button", {name: "Try again"}).click();
  await expect(dialog).toContainText("No public events have been recorded in this world yet.");
  await expect(dialog.getByRole("button", {name: "Try again"})).toHaveCount(0);
});

test("Chronicle folds arrivals across pages only within one era and retains every record", async ({ page }) => {
  const arrival = (id, era, receiver, source = 5) => ({
    id, era, at: "2026-12-10 02:34:56.123456",
    narration: { phase: "arrival", receiver, source_event_id: source,
      text: `A ripple from Fen reached ${receiver}. Source action #${source}.` },
  });
  await page.route("**/chronicle?*", r => {
    const back = new URL(r.request().url()).searchParams.get("before");
    return r.fulfill({ json: {
      total: 5, era_now: "Spring", next_before: back ? null : 10,
      entries: back ? [arrival(9, "Spring", "Cove"), arrival(8, "Spring", "Mire"), arrival(7, "Winter", "Hill")]
        : [arrival(11, "Spring", "Mire"), arrival(10, "Spring", "Lake", 6)],
    } });
  });
  await page.goto(url);
  await page.getByRole("button", { name: "View full chronicle" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("summary")).toHaveCount(2);
  const current = dialog.locator("details").first();
  await current.locator("summary").click();
  await dialog.getByRole("button", { name: "further back" }).click();
  await expect(dialog.locator("summary")).toHaveCount(3);
  await expect(current.locator("summary")).toContainText("It has reached 1 other place too.");
  await expect(current.locator("p")).toHaveCount(3);
  await expect(current.locator("summary time")).toHaveText("12-09 18:34");
  await expect(current.locator("p").nth(1)).toHaveText("12-09 18:34 · Event #9 · A ripple from Fen reached Cove. Source action #5.");
  await expect(current.locator("p time").nth(1)).toHaveAttribute("datetime", "2026-12-10T02:34:56.123456Z");
  await expect(current.locator("p").nth(1)).toBeVisible();
  await expect(dialog.locator("summary").last()).toContainText("Hill.");
});
