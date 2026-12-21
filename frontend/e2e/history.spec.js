import { disclose } from "./disclosures.js";
// M3 through real browsers, HTTP, WebSockets, the committed bundle and reload.
import { expect, test } from "@playwright/test";
import {serveBrowser} from "./server.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

test.use({ viewport: { width: 1440, height: 1100 } });
const serve=database=>serveBrowser({database,pump:true,env:{
  NESTED_WORLDS_HOP_DELAY:'0',NESTED_WORLDS_MATURATION_SCALE:'0.03',
}});

for (const route of ["/app"]) {
  for (const mode of ["immediate", "delayed"]) {
    test(`${route} traces ${mode} actions through live arrival, chronicle and missed-notice reload`, async ({ page, request }) => {
      const directory = await mkdtemp(path.join(tmpdir(), "enfolded-m3-browser-"));
      let server;
      try {
        server = await serve(path.join(directory, "world.db"));
        const world = await (await request.get(server.url + "/world?depth=6")).json();
        const galaxy = world.world.children[0].children[0];
        const origin = mode === "delayed" ? galaxy : galaxy.children[0].children[0];
        const receiver = mode === "delayed" ? world.world.children[0] : galaxy.children[0];
        await page.addInitScript(node => {
          if (location.protocol !== "http:") return;
          localStorage.setItem("nw_seen_intro", "1");
          localStorage.setItem("nw_player_name", "M3Visitor");
          localStorage.setItem("nw_last_node", node);
          sessionStorage.setItem("nw_sound_invited", "1");
        }, origin.name);
        const notices = [];
        page.on("websocket", socket => socket.on("framereceived", ({ payload }) => {
          try { notices.push(JSON.parse(payload)); } catch { /* other transport frames */ }
        }));
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.goto(server.url + route);
        await disclose(page,"History");
        await page.waitForLoadState("networkidle");
        const reads = { world: 0, node: 0, history: 0 };
        page.on("request", req => {
          const endpoint = new URL(req.url()).pathname.slice(1);
          if (endpoint in reads) reads[endpoint]++;
        });
        // Keep testing the retained /act causal protocol and its live/history
        // presentation. New player interaction is covered in expressive.spec.
        const response = await request.post(server.url + '/act', {
          data: {seed:382,node_name:origin.name,player_name:'M3Visitor'},
        });
        const accepted = await response.json();
        expect(accepted.action_status).toBe("accepted");
        const originPage = await (await request.get(`${server.url}/chronicle?before=${accepted.event_id + 1}&limit=1`)).json();
        const action = originPage.entries[0];
        expect(action.narration.phase).toBe(mode === "delayed" ? "accepted" : "action");
        const feed = page.getByLabel("Recent events");
        const actionRow = feed.locator("details").filter({hasText: action.narration.text});
        await expect(actionRow.locator("summary")).toBeVisible();
        await expect(actionRow.locator("summary")).not.toContainText("Action #");
        await actionRow.locator("summary").click();
        await expect(actionRow.locator("p")).toContainText(action.narration.text);
        await expect.poll(() => notices.find(m => m.node === receiver.name && m.narration?.phase === "arrival"),
          { timeout: 15_000 }).toBeTruthy();
        const arrival = notices.find(m => m.node === receiver.name && m.narration?.phase === "arrival");
        expect(arrival.narration.source_event_id).toBe(accepted.event_id);
        expect(arrival.narration.actor_label).toBe("M3Visitor");
        expect(arrival.narration.origin).toBe(origin.name);
        expect(arrival.narration.text).not.toContain("chose");
        // Recent events show one line for the whole ripple (the reader stands at
        // its origin); each arrival stays in the place's own history and the chronicle.
        const ripple = feed.locator("details").filter({hasText: arrival.narration.text}).locator("summary");
        await expect(ripple).not.toContainText("Source action #");
        await expect(ripple).toContainText(/It has reached \d+ other places? too\./);
        const local = await (await request.get(`${server.url}/history?node_name=${encodeURIComponent(receiver.name)}`)).json();
        const storedArrival = local.mutations.find(e => e.id === arrival.event_id);
        expect(storedArrival.narration).toEqual(arrival.narration);
        expect(reads.world).toBe(0);
        expect(reads.history).toBe(0); // notices already carry bounded provenance

        // Leave before a later action and outcome: no socket hint reaches this
        // browser. The existing history/chronicle reads must recover the facts.
        await page.goto("about:blank");
        const other = await (await request.post(server.url + "/act", {
          data: { node_name: galaxy.name, player_name: "OtherVisitor" },
        })).json();
        expect(other.action_status).toBe("accepted");
        let outcome;
        await expect.poll(async () => {
          const history = await (await request.get(`${server.url}/history?node_name=${encodeURIComponent(galaxy.name)}`)).json();
          outcome = history.mutations.find(e => e.type === "SCALE_ACT_MATURED"
            && e.narration.source_event_id === other.event_id);
          return !!outcome;
        }, { timeout: 15_000 }).toBe(true);
        await page.goto(server.url + route);
        await disclose(page,"History");
        const outcomeRow = feed.locator("details").filter({hasText: outcome.narration.text});
        await outcomeRow.locator("summary").click();
        await expect(outcomeRow.locator("p")).toContainText(outcome.narration.text);
        await page.getByRole("button", { name: "View full chronicle" }).click();
        const dialog = page.getByRole("dialog", {name: "World Chronicle"});
        const recorded = dialog.locator("details").filter({hasText: outcome.narration.text});
        await recorded.locator("summary").click();
        await expect(recorded.locator("p")).toContainText(outcome.narration.text);
        // The earlier ripple must be in the chronicle as the same arrival,
        // even if the bounded recent feed no longer includes it.
        const group = dialog.locator("details").filter({hasText: arrival.narration.text});
        await expect(group.locator("summary")).not.toContainText("Source action #");
        await group.locator("summary").click();
        const evidence = group.locator("p").filter({hasText: arrival.narration.text})
          .filter({hasText: `Event #${arrival.event_id} ·`});
        await expect(evidence).toBeVisible();
        await expect(evidence.locator("time")).toHaveAttribute("datetime", storedArrival.at.replace(" ", "T") + "Z");
        await page.screenshot({ path: path.join(tmpdir(), `enfolded-m3-${"scene"}-${mode}.png`) });
        expect(errors).toEqual([]);
      } finally {
        await page.goto("about:blank").catch(() => {});
        await server?.close();
        await rm(directory, { recursive: true, force: true });
      }
    });
  }
}
