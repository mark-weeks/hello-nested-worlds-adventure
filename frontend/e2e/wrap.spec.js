import { disclose } from "./disclosures.js";
// The wrap passage (ADR-008) in both real clients, against the real
// Python server: standing on a particle offers the descent onto the
// whole; standing on the root offers the ascent to the one hinge — and
// the first crossing in each direction speaks its authored line.
import { expect, test } from "@playwright/test";

function collectErrors(page) {
  const errors = [];
  page.on("pageerror", err => errors.push(`pageerror: ${err.message}`));
  page.on("console", msg => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

async function wrapInfo(request) {
  const response = await request.get("/world?depth=4");
  expect(response.ok()).toBeTruthy();
  const data = await response.json();
  expect(data.wrap?.hinge).toBeTruthy();
  expect(data.wrap?.root).toBeTruthy();
  // The hinge's address is its own field; the name does not carry it.
  expect(data.wrap?.hinge_address).toMatch(/^[1-9]{11}$/);
  expect(data.wrap?.hinge).not.toMatch(/-\d+$/);
  return data.wrap;
}

test("/app crosses the wrap in both directions", async ({ page, request }) => {
  const wrap = await wrapInfo(request);

  // Resume standing on the hinge particle itself (the client asks the
  // server for its address, eleven steps long, so the view opens to depth
  // 11 and the particle scale is rendered).
  await page.addInitScript((nodeName) => {
    localStorage.setItem("nw_seen_intro", "1");
    localStorage.setItem("nw_player_name", "WrapWalker");
    localStorage.setItem("nw_last_node", nodeName);
  }, wrap.hinge);

  // The name is shown as it reads; the address gets its own field.
  const hingePhrase = wrap.hinge;
  const hingeAddress = wrap.hinge_address;
  const rootPhrase = wrap.root;

  const errors = collectErrors(page);
  await page.goto("/app");
  await expect(page.getByText(hingePhrase, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(`⌖ ${hingeAddress}`, { exact: true })).toBeVisible();

  // Descend below the particle: surface at the Multiverse root, with the
  // authored line spoken (first crossing in this browser).
  const descend = page.getByRole("button", { name: "Descend into the whole ↓" });
  await expect(descend).toBeVisible();
  await descend.click();
  await expect(page.getByText(rootPhrase, { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Multiverse", { exact: true })).toBeVisible();
  await disclose(page,"History & journal");
  await expect(page.getByText(/the particle does not end/)).toBeVisible();

  // Ascend beyond the root: land back at the hinge — the same monument.
  const ascend = page.getByRole("button", { name: "Ascend beyond ↑" });
  await expect(ascend).toBeVisible();
  await ascend.click();
  await expect(page.getByText(hingePhrase, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/beyond the last membrane/)).toBeVisible();

  expect(errors).toEqual([]);
});

