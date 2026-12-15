import { disclose } from "./disclosures.js";
// Batch 4 in both shipped clients, against the real Python server: a selected
// node opens at its present event step, scrubs exactly back to birth, and
// redraws through the deterministic art surface without browser errors.
import { expect, test } from "@playwright/test";

function collectErrors(page) {
  const errors = [];
  page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
  page.on("console", message => {
    if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
  });
  return errors;
}

async function setRangeToBirth(locator) {
  await locator.fill("0");
}

async function waitForFirstWitness(page) {
  // An open socket is not a movement receipt. The history snapshot legitimately
  // has no first witness until the server has recorded that initial move.
  await expect.poll(async () => {
    const node = await page.evaluate(() => localStorage.getItem("nw_last_node"));
    if (!node) return false;
    const url = new URL("/wayback", page.url());
    url.searchParams.set("node_name", node);
    const snapshot = await (await page.request.get(url.href)).json();
    return snapshot.timeline?.first_witness != null;
  }).toBe(true);
}

test("explorer scrubs a node from present to birth", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("nw_seen_intro", "1");
    localStorage.setItem("nw_player_name", "WaybackExplorer");
  });
  const errors = collectErrors(page);
  let waybackRequests = 0;
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/wayback") waybackRequests += 1;
  });
  await page.goto("/map");
  await expect(page.locator("#node-name")).not.toHaveText("Select a place");
  await expect.poll(()=>page.evaluate(()=>ws?.readyState)).toBe(1);
  await waitForFirstWitness(page);

  await disclose(page,"History & journal");
  await page.click("#btn-wayback");
  await expect(page.locator("#wayback-modal")).toBeVisible();
  await expect(page.locator("#wayback-x")).toBeFocused();
  await expect(page.locator("#wayback-meta")).toContainText("first witnessed");
  await expect(page.locator("#wayback-lens"))
    .toHaveText("the node as it was, seen with today's eyes");

  const range = page.locator("#wayback-range");
  await expect.poll(async () => Number(await range.getAttribute("max")))
    .toBeGreaterThan(0);
  await setRangeToBirth(range);
  await expect(page.locator("#wayback-moment"))
    .toHaveText("the place rests in its born state");
  await expect(page.locator("#wayback-meta")).toContainText("birth");

  const beforeScrubBurst = waybackRequests;
  await range.evaluate(element => {
    const max = Number(element.max);
    for (let i = 0; i < 12; i += 1) {
      element.value = String(i % 2 ? max : 0);
      element.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  await expect.poll(() => waybackRequests).toBe(beforeScrubBurst + 1);

  await page.route(/\/wayback\?/, route => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ error: "archive unavailable" }),
  }));
  await page.click("#wayback-play");
  await expect(page.locator("#wayback-moment"))
    .toHaveText("The archive is unreadable right now.");
  await expect(page.locator("#wayback-play")).toHaveText("play evolution");
  await page.locator("#wayback-x").focus();
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator("#wayback-close")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#wayback-x")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#wayback-modal")).toBeHidden();
  await expect(page.locator("#btn-wayback")).toBeFocused();
  expect(errors).toEqual([]);
});

test("/app scrubs a node from present to birth", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("nw_seen_intro", "1");
    localStorage.setItem("nw_player_name", "WaybackViewer");
  });
  const errors = collectErrors(page);
  let waybackRequests = 0;
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/wayback") waybackRequests += 1;
  });
  await page.goto("/app");
  await expect(page.getByText("● Connected to the shared world")).toBeVisible({ timeout: 10_000 });
  await waitForFirstWitness(page);

  const trigger = page.getByRole("button", { name: "Replay History" });
  await disclose(page,"History & journal");
  let release;
  const opening = new Promise(resolve => { release = resolve; });
  await page.route(/\/wayback\?/, async route => {
    await opening;
    await route.continue();
  }, { times: 1 });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: /Replay History/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Close history replay" })).toBeFocused();
  const canvas = dialog.locator("canvas");
  const caption = dialog.locator("figcaption");
  const pixelAlpha = () => canvas.evaluate(el => el.getContext("2d").getImageData(0, 0, 1, 1).data[3]);
  await expect(canvas).toBeVisible();
  expect((await canvas.boundingBox()).height).toBeGreaterThanOrEqual(180);
  await expect(caption).toBeEmpty();
  await expect(dialog.getByRole("img")).toHaveCount(0);
  expect(await pixelAlpha()).toBe(0);
  const originalCanvas = await canvas.elementHandle();
  release();
  await expect(dialog).toContainText("first witnessed");
  await expect(dialog).toContainText("the node as it was, seen with today's eyes");
  await expect(dialog.getByRole("img")).toHaveAccessibleDescription(/.+/);
  expect(await pixelAlpha()).toBe(255);

  const range = dialog.getByRole("slider", { name: "History replay time" });
  await expect.poll(async () => Number(await range.getAttribute("max")))
    .toBeGreaterThan(0);
  await setRangeToBirth(range);
  await expect(dialog).toContainText("the place rests in its born state");
  await expect(dialog).toContainText("birth");

  const beforeScrubBurst = waybackRequests;
  await range.evaluate(element => {
    const max = Number(element.max);
    const setValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype, "value",
    ).set;
    for (let i = 0; i < 12; i += 1) {
      // Call the native prototype setter so React's controlled-input value
      // tracker observes each synthetic drag position.
      setValue.call(element, String(i % 2 ? max : 0));
      element.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  await expect(range).toBeEnabled();
  await expect.poll(() => waybackRequests).toBe(beforeScrubBurst + 1);

  const listen = dialog.getByRole("button", { name: "listen to this moment" });
  await listen.click();
  await expect(dialog.getByRole("button", { name: "return to present sound" }))
    .toBeEnabled();
  await page.route(/\/wayback\?/, route => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ error: "archive unavailable" }),
  }));
  await range.fill("0");
  await expect(dialog).toContainText("The archive is unreadable right now.");
  await expect(canvas).toBeVisible();
  expect(await originalCanvas.evaluate(el => el.isConnected)).toBe(true);
  await expect(caption).toBeEmpty();
  await expect(dialog.getByRole("img")).toHaveCount(0);
  expect(await pixelAlpha()).toBe(0);
  await expect(dialog.getByRole("button", { name: "listen to this moment" }))
    .toBeDisabled();

  await dialog.getByRole("button", { name: "Close history replay" }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(errors).toEqual([]);
});

test("explorer clears an old snapshot before a failed reopen", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("nw_seen_intro", "1");
    localStorage.setItem("nw_player_name", "WaybackFailureViewer");
  });
  const errors = collectErrors(page);
  await page.goto("/map");
  await expect(page.locator("#node-name")).not.toHaveText("Select a place");
  await waitForFirstWitness(page);

  await disclose(page,"History & journal");
  await page.click("#btn-wayback");
  await expect(page.locator("#wayback-meta")).toContainText("first witnessed");
  await page.click("#wayback-close");

  await page.route(/\/wayback\?/, route => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ error: "archive unavailable" }),
  }));
  await disclose(page,"History & journal");
  await page.click("#btn-wayback");
  await expect(page.locator("#wayback-moment"))
    .toHaveText("The archive is unreadable right now.");
  await expect(page.locator("#wayback-range")).toBeDisabled();
  await expect(page.locator("#wayback-properties")).toBeEmpty();
  await expect(page.locator("#wayback-listen")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.locator("#btn-wayback")).toBeFocused();
  expect(errors).toEqual([]);
});
