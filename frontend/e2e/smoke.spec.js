import { disclose, openAccount } from "./disclosures.js";
// Both clients must actually render in a real browser, served by the real
// Python server under the production CSP. Any pageerror or console.error is
// a failure — the PixiJS-vs-CSP blank scene shipped precisely because
// nothing automated ever loaded the deployed bundle.
import { expect, test } from "@playwright/test";

function collectErrors(page) {
  const errors = [];
  page.on("pageerror", err => errors.push(`pageerror: ${err.message}`));
  page.on("console", msg => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

test("/register runs its logic under the production CSP", async ({ page }) => {
  // The page's behavior IS its script: without JS, #no-invite stays hidden
  // and the form does nothing. This page shipped with an inline <script>
  // once — blocked wholesale by script-src 'self' — and the self-service
  // invite flow silently failed (2026-07-19 ensemble evaluation). Both
  // assertions below only pass if the external script actually executed.
  const errors = collectErrors(page);

  // No invite token → the script must swap the panels.
  await page.goto("/register");
  await expect(page.locator("#no-invite")).toBeVisible();
  await expect(page.locator("#register")).toBeHidden();

  // A (bogus) invite token → form visible; submitting must reach the
  // server and render its player-facing refusal — proving the submit
  // handler attached and the fetch wiring works end-to-end.
  await page.goto("/register?invite=nwr_not_a_real_token");
  await expect(page.locator("#register")).toBeVisible();
  await page.fill("#name", "SmokeRegistrant");
  await page.locator('#register-age').check();
  await page.click("#go");
  await expect(page.locator("#error")).not.toHaveText("", { timeout: 10_000 });

  // The bogus token's 403 is the expected outcome above — Chromium logs
  // every non-2xx fetch as a console "Failed to load resource" error, so
  // that one line is allow-listed; anything else (a CSP violation, a
  // pageerror) still fails the run.
  expect(errors.filter(e => !/Failed to load resource/.test(e))).toEqual([]);
});

test("/app mounts the living scene under the production CSP", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("/app");

  // Real first-run onboarding: intro → name → world.
  await page.getByRole("button", { name: "Begin" }).click();
  await page.getByPlaceholder("Your name").fill("SmokeTester");
  await page.getByRole("button", { name: "Enter" }).click();

  // The scene draws its canvas under the same CSP as the deployed client.
  const canvas = page.locator("canvas").first();
  await expect(canvas).toBeVisible({ timeout: 15_000 });
  const size = await canvas.boundingBox();
  expect(size.width).toBeGreaterThan(100);
  expect(size.height).toBeGreaterThan(100);

  // The side panel carries a real node at some scale — non-linear entry
  // can drop the player anywhere in the eleven levels.
  await expect(page.locator(
    "text=/Multiverse|Universe|Galaxy|Planetary System|Planet|Region|Room|Object|Molecule|Atom|SubatomicParticle/",
  ).first()).toBeVisible({ timeout: 10_000 });

  expect(errors).toEqual([]);
});

test("/app puzzle tab loads immediately and preserves a solved result", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("nw_seen_intro", "1");
    localStorage.setItem("nw_player_name", "PuzzleTester");
  });
  await page.route("**/puzzle?*", async route => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        found: true,
        name: "The Remembered Door",
        kind: "RIDDLE",
        prompt: "What remains after the answer?",
        max_attempts: 3,
        difficulty: 2,
        solved: true,
        attempt: 1,
        solver: "Ada",
        contributors: ["Ada"],
      }),
    });
  });

  await page.goto("/app");
  await page.getByRole("button", { name: "Puzzle", exact: true }).click();
  await expect(page.getByText("The Remembered Door")).toBeVisible();
  const progress = page.getByRole("region", { name: "Progress and credit" });
  await expect(progress.getByText("Solved by Ada.")).toBeVisible();
  await expect(progress).toContainText("This puzzle stands alone.");
  await expect(progress.locator("summary")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Find puzzle here" })).toHaveCount(0);
  await expect(page.getByPlaceholder("Your answer…")).toBeDisabled();
  // An answered question reads as what was asked, and offers no box or count to act on.
  await expect(page.locator("#puzzle-solved-line")).toContainText("This question is answered. It asked:");
  await expect(page.getByPlaceholder("Your answer…")).toBeHidden();
  await expect(page.locator("#puzzle-attempts")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Submit", exact: true })).toHaveCount(0);
});

test("/app refreshes canonical properties after an immediate node action", async ({ page, request }) => {
  const response = await request.get("/world?depth=6");
  const data = await response.json();
  let region = data.world;
  while (region.children?.length) region = region.children[0];
  expect(region.level).toBe("Region");

  await page.addInitScript((nodeName) => {
    localStorage.setItem("nw_seen_intro", "1");
    localStorage.setItem("nw_player_name", "ActionTester");
    localStorage.setItem("nw_last_node", nodeName);
  }, region.name);
  let worldLoads = 0;
  page.on("request", req => {
    if (new URL(req.url()).pathname === "/world") worldLoads += 1;
  });

  await page.goto("/app");
  // Other actors still use the original transition path. A broadcast must
  // update this viewer's served properties without creating an action draft.
  await request.post('/act',{data:{node_name:region.name,verb:'ward',player_name:'Another traveler'}});
  await page.getByText("Conditions here",{exact:true}).click();

  await expect(page.getByText("warded", { exact: true })).toBeVisible();
  await expect.poll(() => worldLoads).toBeGreaterThanOrEqual(2);
});

test("/app defaults sound on, drops a pause from the old control and remembers a mute", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("nw_seen_intro", "1");
    localStorage.setItem("nw_player_name", "SoundTester");
    if (!sessionStorage.getItem("sound-test-started")) {
      // A pause saved by the folded "Sound & help" control, kept with no sign on screen.
      localStorage.setItem("nw_sound_preference", "off");
      localStorage.removeItem("nw_sound_muted");
      sessionStorage.setItem("sound-test-started", "1");
    }
  });
  await page.goto("/app");

  // The control is in the page corner with nothing to unfold.
  const sound = page.getByRole("button", { name: "Mute sound", exact: true });
  await expect(sound).toBeVisible();
  await expect(sound).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("slider", { name: "Score volume", exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("nw_sound_preference"))).toBeNull();
  await expect(page.getByText("Sound & help", { exact: true })).toHaveCount(0);

  // The first gesture anywhere starts the score.
  await page.locator("#node-name").click();
  await expect.poll(() => page.evaluate(() => window._nwAmbience?.enabled && window._nwAmbience.ctx.state)).toBe("running");

  await sound.click();
  await expect(sound).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => window._nwAmbience.enabled)).toBe(false);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("nw_sound_muted"))).toBe("1");

  await page.reload();
  await expect(sound).toHaveAttribute("aria-pressed", "true");
  await page.locator("#node-name").click();
  expect(await page.evaluate(() => !!window._nwAmbience?.enabled)).toBe(false);
  await sound.click();
  await expect(sound).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => page.evaluate(() => window._nwAmbience.enabled && window._nwAmbience.ctx.state)).toBe("running");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("nw_sound_muted"))).toBeNull();
});

test("/app opens a depth horizon automatically without losing the current node", async ({ page, request }) => {
  const response = await request.get("/world?depth=6");
  expect(response.ok()).toBeTruthy();
  const data = await response.json();
  let horizon = data.world;
  while (horizon.children?.length) horizon = horizon.children[horizon.children.length - 1];
  expect(horizon.level).toBe("Region");

  await page.addInitScript((nodeName) => {
    localStorage.setItem("nw_seen_intro", "1");
    localStorage.setItem("nw_player_name", "DepthTester");
    localStorage.setItem("nw_last_node", nodeName);
  }, horizon.name);

  const errors = collectErrors(page);
  await page.goto("/app");
  const horizonPhrase = horizon.name.replace(/-\d+$/, "");
  await expect(page.getByText(horizonPhrase, { exact: true }).first()).toBeVisible();
  await expect(page.locator("enfolded-navigation .children")).toBeVisible();
  await expect(page.getByRole("button", { name: "Look within ↓" })).toHaveCount(0);
  await disclose(page,"History");
  await expect(page.getByRole("button", { name: "View full chronicle" })).toBeVisible();
  await openAccount(page);
  await expect(page.getByRole('menuitem', { name: "Player's Guide ↗" })).toBeVisible();

  // Scene passages are real buttons, accessible even if the canvas fails.
  await page.locator("enfolded-navigation .children").getByRole("button").first().click();
  await expect(page.getByText("Room", { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("/app keeps the chosen destination when the previous horizon finishes opening", async ({ page, request }) => {
  const {world} = await (await request.get("/world?depth=6")).json();
  let parent = world;
  while (parent.children[0].children?.length) parent = parent.children[0];
  const horizon = parent.children[0];

  await page.addInitScript((name) => {
    localStorage.setItem("nw_seen_intro", "1");
    localStorage.setItem("nw_player_name", "Map traveler");
    localStorage.setItem("nw_last_node", name);

    // Pause a real, fully read world just before the client uses its data.
    const read = Response.prototype.json;
    Response.prototype.json = async function (...args) {
      const data = await read.apply(this, args);
      const url = new URL(this.url || location.href);
      if (url.pathname === "/world" && url.searchParams.get("depth") === "7") {
        await new Promise(resolve => { window.releaseHorizon = resolve; });
      }
      return data;
    };
  }, horizon.name);
  await page.goto("/app");
  await page.waitForFunction(() => typeof window.releaseHorizon === "function");
  const parentPassage = page.locator("enfolded-navigation .top button").first();
  await parentPassage.click();
  const heading = page.locator("#node-name");
  await expect(heading).toHaveAttribute("title", parent.name);
  await page.evaluate(async () => {
    window.releaseHorizon();
    // Let React paint the result of the released read before checking location.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await expect(heading).toHaveAttribute("title", parent.name);
  expect(await page.evaluate(() => localStorage.getItem("nw_last_node"))).toBe(parent.name);
});

async function mockSavedPosition(page, position) {
  // This fixture supplies only a position credential, not a minted participant.
  // Composition ownership is exercised with real invites in expressive.spec.js.
  await page.route('**/interventions?*', route => route.fulfill({
    contentType:'application/json', body:JSON.stringify({error:'Enter with a personal invite to compose.'}),
  }));
  await page.route("**/position?*", async route => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ position }),
      });
    } else {
      await route.continue();
    }
  });
}

async function deepSavedPosition(request, depth = 8) {
  const response = await request.get(`/world?depth=${depth}`);
  expect(response.ok()).toBeTruthy();
  const data = await response.json();
  let node = data.world;
  while (node.children?.length) node = node.children[node.children.length - 1];
  return { node: node.name, seed: data.seed, depth };
}

test("/app restores a server-saved node below the initial horizon", async ({ page, request }) => {
  const position = await deepSavedPosition(request);
  await mockSavedPosition(page, position);
  await page.addInitScript(() => {
    localStorage.setItem("nw_beta_key", "cross-device-app");
    localStorage.setItem("nw_seen_intro", "1");
    localStorage.setItem("nw_player_name", "DeepAppTraveler");
  });

  const histories = [];
  page.on("request", req => {
    if (new URL(req.url()).pathname === "/speech/history") histories.push(req.method());
  });
  const errors = collectErrors(page);
  await page.goto("/app");
  await expect(page.getByText(position.node.replace(/-\d+$/, ""), { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Object", { exact: true })).toBeVisible();
  await expect(page.getByText("● Connected to the shared world")).toBeVisible();
  expect(histories).toEqual([]); // A position credential has no personal transcript.
  expect(errors).toEqual([]);
});

