// A returning player whose browser holds no invite key (a bookmark, a private
// window, another device, cleared site data) meets the latched invite gate.
// Both real clients, served by the real server, must say how to return
// instead of loading forever or printing the gate's bare refusal, and a
// failed /speak must answer with the authored line, never a raw error.
import { expect, test } from "@playwright/test";
import { serveBrowser } from "./server.js";
import { disclose } from "./disclosures.js";
import { acknowledgeCurrentStudy } from "./study-fixture.js";

const KEY = "nw_" + "e".repeat(32);
const UNKNOWN_KEY = "nw_" + "f".repeat(32);
const NAME = "Returning traveler";
const INVITE = "The world opens only to an invitation, and this browser holds "
  + "none. To return, open the invite link you were sent, here on this device.";
const REFUSED = "The invitation this browser holds does not open the world. If "
  + "you were sent another invite link, open it here on this device.";
const UNREACHED = "The world could not be reached. Try opening the view again.";
const SPEAK_UNREACHED = "Your words did not reach this place. Try speaking again.";
const LOADING = "Opening the shared world…";
const QUIET = "The worlds are quiet today. Try again tomorrow.";
const PACE = "the world asks for a quieter pace — a breath, then try again";
const inviteLink = route => `${route}?key=${KEY}&name=${encodeURIComponent(NAME)}`;

// Minting a key latches the gate: every data read now needs a live key.
const serve = async () => {
  const server = await serveBrowser({ preseed: 382, invite: KEY, player: NAME });
  try {
    await acknowledgeCurrentStudy(server.url, KEY);
    return server;
  } catch (error) {
    await server.close();
    throw error;
  }
};

function watchErrors(page) {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  return errors;
}

// Hold every /world read until `release()`; `reads()` counts them.
async function holdWorld(page) {
  let reads = 0;
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const worldRead = url => url.pathname === "/world";
  await page.route(worldRead, async route => {
    reads += 1;
    await held;
    await route.continue();
  });
  return { reads: () => reads, release: () => release(), stop: () => page.unroute(worldRead) };
}

// A returning browser that kept its onboarding but not its key.
async function returning(page, key = null) {
  await page.addInitScript(({ key, name }) => {
    if (location.protocol !== "http:") return;
    localStorage.setItem("nw_seen_intro", "1");
    localStorage.setItem("nw_player_name", name);
    localStorage.setItem("nw_sound_preference", "off");
    if (key && !new URLSearchParams(location.search).has("key")) {
      localStorage.setItem("nw_beta_key", key);
    }
  }, { key, name: NAME });
}

for (const route of ["/", "/app"]) test(`${route} on a new device says how to return, then opens from the invite link`, async ({ page }) => {
  const server = await serve();
  const errors = watchErrors(page);
  try {
    // Nothing stored at all: no key, no name, no introduction seen. Record
    // whether onboarding is ever drawn, however briefly.
    await page.addInitScript(() => {
      window.__onboardingDrawn = false;
      new MutationObserver(() => {
        const begin = [...document.querySelectorAll("button")].some(b => b.textContent === "Begin");
        if (begin || document.querySelector('input[placeholder="Your name"]')) {
          window.__onboardingDrawn = true;
        }
      }).observe(document, { childList: true, subtree: true });
    });
    // The gate's answer is slow: the player has time to click.
    const world = await holdWorld(page);
    await page.goto(server.url + route);
    await expect.poll(world.reads).toBe(1);
    await expect(page.getByText(LOADING)).toBeVisible();
    await expect(page.getByRole("button", { name: "Begin", exact: true })).toHaveCount(0);
    await expect(page.getByPlaceholder("Your name", { exact: true })).toHaveCount(0);
    world.release();
    await expect(page.getByRole("alert")).toHaveText(INVITE);
    await expect(page.getByText(LOADING)).toHaveCount(0);
    // The gate comes before onboarding: no name to choose, nothing to begin,
    // and the introduction is still unseen for the invite link.
    await expect(page.getByPlaceholder("Your name", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Begin", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Open the view again" })).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(/forbidden/i);
    expect(await page.evaluate(() => window.__onboardingDrawn)).toBe(false);
    expect(await page.evaluate(() => localStorage.getItem("nw_seen_intro"))).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem("nw_player_name"))).toBeNull();
    await world.stop();

    // Doing what the line says opens the world on this device.
    await page.goto(server.url + inviteLink("/app"));
    await page.getByRole("button", { name: "Begin", exact: true }).click();
    await expect(page.locator("#node-name")).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("nw_beta_key"))).toBe(KEY);
    expect(errors).toEqual([]);
  } finally {
    await server.close();
  }
});

test("/app shows a keyless browser the retry before onboarding when /world fails", async ({ page }) => {
  const server = await serve();
  const errors = watchErrors(page);
  try {
    // Nothing stored: no key, no name, no introduction seen. The first read
    // meets a 502 (a deploy in progress), so the gate has not answered.
    const worldRead = url => url.pathname === "/world";
    await page.route(worldRead, route => route.fulfill({
      status: 502, contentType: "text/html", body: "<html>Bad Gateway</html>",
    }));
    await page.goto(server.url + "/app");
    await expect(page.getByRole("alert")).toHaveText(UNREACHED);
    await expect(page.getByRole("button", { name: "Begin", exact: true })).toHaveCount(0);
    await expect(page.getByPlaceholder("Your name", { exact: true })).toHaveCount(0);
    await page.unroute(worldRead);
    // Asking again meets the latched gate: its line, still before onboarding.
    await page.getByRole("button", { name: "Open the view again" }).click();
    await expect(page.getByRole("alert")).toHaveText(INVITE);
    await expect(page.getByRole("button", { name: "Begin", exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("nw_seen_intro"))).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem("nw_player_name"))).toBeNull();
    expect(errors).toEqual([]);
  } finally {
    await page.unrouteAll({ behavior: "wait" }).catch(() => {});
    await server.close();
  }
});

test("/app answers a world it cannot draw with a retry that answers its click at once", async ({ page }) => {
  const server = await serve();
  const errors = watchErrors(page);
  let release = () => {};
  try {
    await returning(page, KEY);
    // The server answers, but with no world in the body (refused by the
    // shared rule), or with a seed and a tree that cannot be walked (refused
    // when the entry path is drawn).
    const worldRead = url => url.pathname === "/world";
    for (const body of ["{}", JSON.stringify({ seed: 382, world: { children: 5 } })]) {
      await page.route(worldRead, route => route.fulfill({
        status: 200, contentType: "application/json", body,
      }));
      await page.goto(server.url + "/app");
      await expect(page.getByRole("alert")).toHaveText(UNREACHED);
      await expect(page.getByText(LOADING)).toHaveCount(0);
      await page.unroute(worldRead);
    }

    // A slow position hydrate: the retry must answer before it returns, and
    // a second click must not start a second arrival.
    let positionReads = 0;
    let worldReads = 0;
    page.on("request", request => {
      if (new URL(request.url()).pathname === "/world") worldReads += 1;
    });
    const held = new Promise(resolve => { release = resolve; });
    const positionRead = url => url.pathname === "/position";
    await page.route(positionRead, async route => {
      // The hydrate reads; the scene's own arrival writes (POST) afterwards.
      if (route.request().method() === "GET") {
        positionReads += 1;
        await held;
      }
      await route.continue();
    });
    await page.getByRole("button", { name: "Open the view again" }).dblclick();
    await expect(page.getByText(LOADING)).toBeVisible();
    await expect(page.getByRole("button", { name: "Open the view again" })).toHaveCount(0);
    release();
    await expect(page.locator("#node-name")).toBeVisible();
    await page.unroute(positionRead);
    expect(positionReads).toBe(1);
    expect(worldReads).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" }).catch(() => {});
    await server.close();
  }
});

test("/app answers a proxy's 403 page with the retry, not an invitation line", async ({ page }) => {
  const server = await serve();
  const errors = watchErrors(page);
  try {
    await returning(page, KEY);
    const worldRead = url => url.pathname === "/world";
    await page.route(worldRead, route => route.fulfill({
      status: 403, contentType: "text/html", body: "<html><body>Forbidden</body></html>",
    }));
    await page.goto(server.url + "/app");
    await expect(page.getByRole("alert")).toHaveText(UNREACHED);
    await expect(page.getByRole("button", { name: "Open the view again" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText(REFUSED);
    await page.unroute(worldRead);
    await page.getByRole("button", { name: "Open the view again" }).click();
    await expect(page.locator("#node-name")).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await page.unrouteAll({ behavior: "wait" }).catch(() => {});
    await server.close();
  }
});

test("/app keeps a refused invitation neutral", async ({ page }) => {
  const server = await serve();
  const errors = watchErrors(page);
  try {
    await returning(page, UNKNOWN_KEY);
    await page.goto(server.url + "/app");
    await expect(page.getByRole("alert")).toHaveText(REFUSED);
    await expect(page.getByText(LOADING)).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(/forbidden/i);
    expect(errors).toEqual([]);
  } finally {
    await server.close();
  }
});

test("/app answers an unreachable world with a retry, and a failed speech with the authored line", async ({ page }) => {
  const server = await serve();
  const errors = watchErrors(page);
  try {
    await returning(page, KEY);
    const worldRead = url => url.pathname === "/world";
    await page.route(worldRead, route => route.abort("failed"));
    await page.goto(server.url + "/app");
    await expect(page.getByRole("alert")).toHaveText(UNREACHED);
    await expect(page.getByText(LOADING)).toHaveCount(0);

    await page.unroute(worldRead);
    await page.getByRole("button", { name: "Open the view again" }).click();
    await expect(page.locator("#node-name")).toBeVisible();

    await page.route(url => ["/speak", "/agent/voice"].includes(url.pathname),
      route => route.abort("failed"));
    await page.getByRole("textbox", { name: "Message to this place" }).fill("Who keeps this place?");
    await page.getByRole("button", { name: /^Speak to / }).click();
    await expect(page.getByText(SPEAK_UNREACHED, { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await page.unrouteAll({ behavior: "wait" }).catch(() => {});
    await server.close();
  }
});

test("the original explorer says how to return without a key, opens from the invite link, and keeps a failed speech in fiction", async ({ page }) => {
  const server = await serve();
  const errors = watchErrors(page);
  try {
    await returning(page);
    await page.goto(server.url + "/map");
    await expect(page.locator("#status")).toHaveText(INVITE);
    await expect(page.locator("#node-description")).toHaveText(INVITE);
    await expect(page.locator("body")).not.toContainText(/forbidden/i);
    // No place can be chosen on an empty map, so asking to speak keeps the line.
    await page.locator("#message").fill("Who keeps this place?");
    await page.locator("#btn-do-speak").click();
    await expect(page.locator("#status")).toHaveText(INVITE);

    await page.goto(server.url + inviteLink("/map"));
    await expect(page.locator("#status")).toContainText("shared world");
    await expect(page.locator("#node-name")).not.toHaveText("Select a place");
    expect(await page.evaluate(() => localStorage.getItem("nw_beta_key"))).toBe(KEY);

    await page.route(url => ["/speak", "/agent/voice"].includes(url.pathname),
      route => route.abort("failed"));
    await page.locator("#message").fill("Who keeps this place?");
    await page.locator("#btn-do-speak").click();
    await expect(page.locator("#speak-response")).toHaveText(SPEAK_UNREACHED);
    await expect(page.locator("#status")).toHaveText(SPEAK_UNREACHED);
    await expect(page.locator("#speak-response")).not.toContainText(/network error/i);
    expect(errors).toEqual([]);
  } finally {
    await page.unrouteAll({ behavior: "wait" }).catch(() => {});
    await server.close();
  }
});

test("the original explorer keeps a refused invitation neutral", async ({ page }) => {
  const server = await serve();
  try {
    await returning(page, UNKNOWN_KEY);
    await page.goto(server.url + "/map");
    await expect(page.locator("#status")).toHaveText(REFUSED);
    await expect(page.locator("body")).not.toContainText(/forbidden/i);
  } finally {
    await server.close();
  }
});

test("the original explorer keeps its line for a world it cannot draw, and for a refusal after it", async ({ page }) => {
  const server = await serve();
  const errors = watchErrors(page);
  try {
    await returning(page, KEY);
    const worldRead = url => url.pathname === "/world";
    // The server answers, but with no world in the body (refused by the
    // shared rule), or with a seed and a tree the map cannot draw (refused
    // while the tree is drawn).
    for (const body of ["{}", JSON.stringify({ seed: 382, world: { children: 5 } })]) {
      await page.route(worldRead, route => route.fulfill({
        status: 200, contentType: "application/json", body,
      }));
      await page.goto(server.url + "/map");
      await expect(page.locator("#status")).toHaveText(UNREACHED);
      await expect(page.locator("#node-description")).toHaveText(UNREACHED);
      await page.locator("#message").fill("Who keeps this place?");
    await page.locator("#btn-do-speak").click();
      await expect(page.locator("#status")).toHaveText(UNREACHED);
      await page.unroute(worldRead);
    }

    // The next read is refused by the gate: its line must hold too.
    await page.route(worldRead, route => route.fulfill({
      status: 403, contentType: "application/json", body: JSON.stringify({ error: "forbidden" }),
    }));
    await disclose(page, "Sound & help");
    await page.click("#btn-advanced");
    await page.locator("#gen-btn").click();
    await expect(page.locator("#status")).toHaveText(REFUSED);
    await page.locator("#message").fill("Who keeps this place?");
    await page.locator("#btn-do-speak").click();
    await expect(page.locator("#status")).toHaveText(REFUSED);
    expect(errors).toEqual([]);
  } finally {
    await page.unrouteAll({ behavior: "wait" }).catch(() => {});
    await server.close();
  }
});

// Speech meets the gate (a key that no longer opens the world) or a server
// error. The real server's gate answers the first; the second is the body of
// the server's own dispatch failure. Neither raw word reaches the place's
// voice, and the server's own reply is still shown.
const speechRead = url => ["/speak", "/agent/voice"].includes(url.pathname);
async function answerSpeech(page) {
  let calls = 0;
  await page.route(speechRead, route => {
    calls += 1;
    if (calls === 1) {
      // The gate's own 403, from the real server: the key it sees is unknown.
      return route.continue({ url: route.request().url().replace(KEY, UNKNOWN_KEY) });
    }
    if (calls === 2) {
      return route.fulfill({
        status: 500, contentType: "application/json",
        body: JSON.stringify({ error: "internal server error" }),
      });
    }
    if (calls === 3) {
      return route.fulfill({
        status: 429, contentType: "application/json", body: JSON.stringify({ error: PACE }),
      });
    }
    return route.continue();
  });
}

test("/app answers a refused or failed speech with authored lines, and keeps the server's own", async ({ page }) => {
  const server = await serve();
  const errors = watchErrors(page);
  try {
    await returning(page, KEY);
    await page.goto(server.url + "/app");
    await expect(page.locator("#node-name")).toBeVisible();
    await answerSpeech(page);
    const say = page.getByRole("button", { name: /^Speak to / });
    await page.getByRole("textbox", { name: "Message to this place" }).fill("Who keeps this place?");
    for (const line of [REFUSED, SPEAK_UNREACHED, PACE, QUIET]) {
      await say.click();
      await expect(page.getByText(line, { exact: true })).toBeVisible();
    }
    await expect(page.locator("body")).not.toContainText(/forbidden|internal server error/i);
    expect(errors).toEqual([]);
  } finally {
    await page.unrouteAll({ behavior: "wait" }).catch(() => {});
    await server.close();
  }
});

test("the original explorer answers a refused or failed speech with authored lines, and keeps the server's own", async ({ page }) => {
  const server = await serve();
  const errors = watchErrors(page);
  try {
    await returning(page, KEY);
    await page.goto(server.url + "/map");
    await expect(page.locator("#status")).toContainText("places · shared world");
    await expect(page.locator("#node-name")).not.toHaveText("Select a place");
    await answerSpeech(page);
    const box = page.locator("#speak-response");
    const status = page.locator("#status");
    for (const [line, bar] of [
      [REFUSED, REFUSED], [SPEAK_UNREACHED, SPEAK_UNREACHED], [PACE, "Ready"], [QUIET, "Ready"],
    ]) {
      await page.locator("#message").fill("Who keeps this place?");
    await page.locator("#btn-do-speak").click();
      await expect(box).toHaveText(line);
      await expect(status).toHaveText(bar);
    }
    await expect(page.locator("body")).not.toContainText(/forbidden|internal server error/i);
    expect(errors).toEqual([]);
  } finally {
    await page.unrouteAll({ behavior: "wait" }).catch(() => {});
    await server.close();
  }
});

test("the original explorer asks again for a deeper view after a paced or undrawable read", async ({ page, request }) => {
  const server = await serve();
  const errors = watchErrors(page);
  try {
    const world = await (await request.get(`${server.url}/world?depth=8&key=${KEY}`)).json();
    let deep = world.world;
    while (deep.address.length < 8) deep = deep.children[0];
    await returning(page, KEY);
    await page.goto(server.url + "/map");
    await expect(page.locator("#status")).toContainText("depth 6");

    // The deepening read toward a place below the horizon is paced.
    const worldRead = url => url.pathname === "/world";
    let paced = 0;
    await page.route(worldRead, route => {
      paced += 1;
      return route.fulfill({
        status: 429, contentType: "application/json", body: JSON.stringify({ error: PACE }),
      });
    });
    await page.evaluate(name => jumpTo(name), deep.name);
    expect(paced).toBe(1);
    await expect(page.locator("#status")).toHaveText(PACE);
    // The view stays at the depth actually drawn.
    await expect(page.locator("#depth")).toHaveValue("6");
    expect(await page.evaluate(() => localStorage.getItem("nw_view_depth"))).toBe("6");
    await page.unroute(worldRead);

    // The next deepening read answers with a tree the map cannot draw.
    let undrawable = 0;
    await page.route(worldRead, route => {
      undrawable += 1;
      return route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ seed: 382, world: { children: 5 } }),
      });
    });
    await page.evaluate(name => jumpTo(name), deep.name);
    expect(undrawable).toBe(1);
    await expect(page.locator("#status")).toHaveText(UNREACHED);
    await expect(page.locator("#depth")).toHaveValue("6");
    expect(await page.evaluate(() => localStorage.getItem("nw_view_depth"))).toBe("6");
    await page.unroute(worldRead);

    // The same jump asks again, and arrives.
    let reads = 0;
    page.on("request", r => { if (new URL(r.url()).pathname === "/world") reads += 1; });
    await page.evaluate(name => jumpTo(name), deep.name);
    expect(reads).toBe(1);
    await expect(page.locator("#status")).toContainText("depth 8");
    await expect(page.locator("#node-address")).toContainText(deep.address);
    expect(errors).toEqual([]);
  } finally {
    await page.unrouteAll({ behavior: "wait" }).catch(() => {});
    await server.close();
  }
});
