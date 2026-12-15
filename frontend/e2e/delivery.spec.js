import { disclose } from "./disclosures.js";
import {acknowledgeCurrentStudy, studyEnvironment} from './study-fixture.js';
// Real browser actions, durable pending work, server process death/restart,
// missed notification and authoritative reload in both shipped clients.
import { expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {createInterface} from "node:readline";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// The viewer's own status line carries the receipt's words, with the pending
// tail kept current: its due time while it travels, or that it has settled.
const shown = flavor => {
  const tail = 'Consequences are pending.';
  if (!flavor.endsWith(tail)) return flavor;
  const head = flavor.slice(0, -tail.length).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${head}Consequences (are pending(, due [^.]+)?|have settled)\\.$`);
};

test.use({ viewport: { width: 1440, height: 1100 },extraHTTPHeaders:{"X-Beta-Key":"nw_"+"a".repeat(32)} });

const python = process.env.ENFOLDED_PYTHON || "python";
const repo = path.resolve(import.meta.dirname, "../..");

async function startServer(db, pump, port = 0, maturationScale = "0.02") {
  const source = `
import sys
from pathlib import Path
import persistence
persistence._DB_PATH = Path(sys.argv[1])
if not persistence.lookup_invite_key('nw_'+'a'*32):
    persistence.mint_invite_key('nw_'+'a'*32,'Ada')
    persistence.mint_invite_key('nw_'+'b'*32,'Bea')
from server import _Handler, _ThreadedServer, heartbeat
server = _ThreadedServer(('127.0.0.1', int(sys.argv[2])), _Handler)
if sys.argv[3] == '1':
    heartbeat.start_pump()
print(server.server_address[1], flush=True)
server.serve_forever()
`;
  const child = spawn(python, ["-u", "-c", source, db, String(port), pump ? "1" : "0"], {
    cwd: repo,
    env: { ...process.env, ...studyEnvironment, NESTED_WORLDS_CANONICAL_SEED: "382",
      NESTED_WORLDS_DISABLE_AI: "1", NESTED_WORLDS_DISABLE_IMAGES: "1",
      NESTED_WORLDS_HOP_DELAY: "0", NESTED_WORLDS_MATURATION_SCALE: maturationScale },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", chunk => { stderr += chunk; });
  let boundPort;
  try {
    boundPort = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server startup timeout: ${stderr}`)), 15_000);
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("exit", code => { clearTimeout(timer); reject(new Error(`server exited ${code}: ${stderr}`)); });
    const lines=createInterface({input:child.stdout});
    lines.once("line",line=>{clearTimeout(timer);lines.close();resolve(Number(line.trim()));});
    });
  } catch (error) {
    await kill({ child });
    throw error;
  }
  const server = { child, port: boundPort, url: `http://127.0.0.1:${boundPort}` };
  try {
    for (const credential of Object.values(credentials))
      await acknowledgeCurrentStudy(server.url, credential);
    return server;
  } catch (error) {
    await kill(server);
    throw error;
  }
}

async function kill(server) {
  if (!server || server.child.exitCode !== null || server.child.signalCode !== null) return;
  const exited = once(server.child, "exit");
  server.child.kill("SIGKILL");
  await exited;
}

for (const [route, maturationScale] of [["/map", "0.02"], ["/app", "0.02"], ["/map", "0.001"], ["/app", "0.001"], ["/map", "0"]]) {
  test(`${route} preserves act timing (scale ${maturationScale}) across server death and reload`, async ({ page, request }) => {
    const directory = await mkdtemp(path.join(tmpdir(), "enfolded-delivery-"));
    const db = path.join(directory, "worlds.db");
    let server;
    try {
      server = await startServer(db, false, 0, maturationScale);
      const data = await (await request.get(`${server.url}/world?depth=3`)).json();
      const galaxy = data.world.children[0].children[0];
      const bornDensity = galaxy.properties.star_density;
      await page.addInitScript(name => {
        localStorage.setItem("nw_seen_intro", "1");
        localStorage.setItem("nw_player_name", "RecoveryBrowser");
        localStorage.setItem("nw_beta_key", "nw_"+"a".repeat(32));
        localStorage.setItem("nw_last_node", name);
      }, galaxy.name);
      await page.goto(`${server.url}${route}`);
      if (route === "/map") {
        await page.locator("#btn-act").click();
        await expect.poll(()=>page.evaluate(()=>ws?.readyState)).toBe(1);
      }
      else await page.getByRole("button", { name: "Act", exact: true }).click();
      // Retained actors/CLI may still create original /act work. Its old timing
      // and historic deltas must survive a renderer/UI upgrade.
      const response = await request.post(server.url+'/act',{data:{node_name:galaxy.name,player_name:'RecoveryBrowser'}});
      const accepted = await response.json();
      const immediate = maturationScale === "0";
      const expectedDensity = immediate ? accepted.changed.star_density
        : Math.min(999, bornDensity + Math.max(1, Math.floor(bornDensity / 20)));
      if (!immediate) expect(accepted.changed).toBeNull();
      if (immediate) expect(accepted.matures_in).toBeNull();
      else if (maturationScale === "0.001") expect(accepted.matures_in).toBe(0);
      else expect(accepted.matures_in).toBeGreaterThan(0);
      if (immediate) {
        await expect(page.locator("#node-props")).toContainText(String(expectedDensity));
      } else if (route === "/map") {
        await expect(page.locator("enfolded-interventions")).toContainText("still traveling");
        await expect(page.locator("#node-props")).toContainText(String(bornDensity));
      }
      const pending = await (await request.get(`${server.url}/world?depth=3`)).json();
      expect(pending.world.children[0].children[0].properties.star_density)
        .toBe(immediate ? accepted.changed.star_density : bornDensity);
      const port = server.port;
      await page.goto("about:blank"); // Deliberately miss the maturation broadcast.
      await kill(server);
      server = await startServer(db, true, port, maturationScale);
      await expect.poll(async () => {
        const current = await (await request.get(`${server.url}/world?depth=3`)).json();
        return current.world.children[0].children[0].properties.star_density;
      }, { timeout: 15_000 }).toBe(expectedDensity);
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(`${server.url}${route}`);
      const phrase = galaxy.name.replace(/-\d+$/, "");
      if (route === "/map") {
        await expect(page.locator("#node-name")).toContainText(phrase);
        await expect(page.locator("#node-props")).toContainText(String(expectedDensity));
      } else {
        await expect(page.getByText(phrase, { exact: true }).first()).toBeVisible();
        await page.getByText("Conditions here",{exact:true}).click();
        await expect(page.getByText(String(expectedDensity), { exact: true }).first()).toBeVisible();
      }
      expect(errors).toEqual([]);
    } finally {
      await page.goto("about:blank").catch(() => {});
      await kill(server);
      await rm(directory, { recursive: true, force: true });
    }
  });
}

async function changeProperties(db, name, properties) {
  const child = spawn(python, ["-c", `
import json, sys
from pathlib import Path
import persistence
persistence._DB_PATH = Path(sys.argv[1])
persistence.record_substance_change(382, sys.argv[2], 'TEST_CHANGE', None, {}, json.loads(sys.argv[3]))
`, db, name, JSON.stringify(properties)], { cwd: repo });
  const [code] = await once(child, "exit");
  expect(code).toBe(0);
}

const credentials={Ada:'nw_'+'a'.repeat(32),Bea:'nw_'+'b'.repeat(32)};
async function enter(page,url,route,node,name='Ada') {
  await page.addInitScript(({node,name,key})=>{
    localStorage.setItem('nw_seen_intro','1');localStorage.setItem('nw_player_name',name);
    localStorage.setItem('nw_last_node',node);localStorage.setItem('nw_beta_key',key);
    sessionStorage.setItem('nw_sound_invited','1');
  },{node,name,key:credentials[name]});
  await page.goto(url+route);
  if(route==='/map') {
    await page.locator('#btn-act').click();
    // The explorer reads /position before it opens the world, so its /world
    // read can land after enter() returns. Wait for the drawn world's status
    // ("Opening the shared world…" comes earlier) so later request counts and
    // actions start from a loaded page.
    await expect(page.locator('#status')).toHaveText(/^\d+ places · shared world · depth \d+$/);
  }
  else await page.getByRole('button',{name:'Act',exact:true}).click();
  return page.locator('enfolded-interventions');
}
async function kindle(page,act) {
  const [reply]=await Promise.all([
    page.waitForResponse(r=>new URL(r.url()).pathname==='/interventions/commit'),
    act.getByRole('button',{name:'Kindle',exact:true}).click(),
  ]);
  return reply.json();
}

for(const route of ['/map','/app']) {
  test(`${route} keeps new delayed contributions through restart and changed conditions`,async({page,request})=>{
    const directory=await mkdtemp(path.join(tmpdir(),'enfolded-v2-delivery-')),db=path.join(directory,'worlds.db');let server;
    try {
      server=await startServer(db,false);
      const world=await(await request.get(server.url+'/world?depth=3')).json(),galaxy=world.world.children[0].children[0];
      const before=galaxy.properties.star_density;
      const act=await enter(page,server.url,route,galaxy.name);
      const first=await kindle(page,act);
      const second=await kindle(page,act);
      expect(first.accepted).toBe(true);expect(first.changed).toEqual({});expect(second.id).not.toBe(first.id);
      await act.getByText('Recent actions',{exact:true}).click();
      await expect(act).toContainText('Consequences pending');
      await page.reload();if(route==='/map')await page.locator('#btn-act').click();else await page.getByRole('button',{name:'Act',exact:true}).click();
      await act.getByText('Recent actions',{exact:true}).click();await expect(act).toContainText('Consequences pending');
      await page.goto('about:blank');const port=server.port;await kill(server);
      // Another action lands during the wait. Each contribution acts on that
      // current state, never overwriting it with its earlier absolute preview.
      await changeProperties(db,galaxy.name,{star_density:before+100});
      server=await startServer(db,true,port);
      const once=before+100+Math.max(1,Math.floor((before+100)/20));
      const expected=once+Math.max(1,Math.floor(once/20));
      await expect.poll(async()=>{
        const node=await(await request.get(server.url+'/node?node_name='+encodeURIComponent(galaxy.name))).json();
        return node.node.properties.star_density;
      },{timeout:15000}).toBe(expected);
      await page.goto(server.url+route);
      await disclose(page,'History & journal');
      // The settled work reads as fiction in both chronicles, never as a bare row label.
      if(route==='/map'){
        await expect(page.locator('#node-props')).toContainText(String(expected));
        await page.locator('#btn-chronicle').click();
        await expect(page.locator('#chronicle-entries')).toContainText('Ada attempts Kindle');
        await expect(page.locator('#chronicle-entries')).toContainText('The attempted action settles');
      } else {
        await page.getByText('Conditions here',{exact:true}).click();await expect(page.getByText(String(expected),{exact:true}).first()).toBeVisible();
        await page.getByRole('button',{name:'View full chronicle'}).click();
        await expect(page.getByText(/Ada attempts Kindle/).first()).toBeVisible();
        await expect(page.getByText(/The attempted action settles/).first()).toBeVisible();
      }
    }finally {await page.goto('about:blank').catch(()=>{});await kill(server);await rm(directory,{recursive:true,force:true});}
  });
}

for(const route of ['/map','/app']) for(const endpoint of ['/interventions/commit','/node']) {
  test(`${route} keeps a late ${endpoint} reply attached to its original place`,async({page,request})=>{
    const directory=await mkdtemp(path.join(tmpdir(),'enfolded-v2-navigation-')),db=path.join(directory,'worlds.db');let server,release;
    try {
      server=await startServer(db,false);
      const world=await(await request.get(server.url+'/world?depth=3')).json(),galaxy=world.world.children[0].children[0];
      const act=await enter(page,server.url,route,galaxy.name);
      const held=new Promise(resolve=>{release=resolve;});let reached;
      const requested=new Promise(resolve=>{reached=resolve;});
      await page.routeWebSocket(/\/ws\?/,socket=>{const peer=socket.connectToServer();peer.onMessage(message=>{if(JSON.parse(message).type!=='intervention_changed')socket.send(message);});});
      await page.route(url=>url.pathname===endpoint,async route=>{const response=await route.fetch();reached();await held;await route.fulfill({response});});
      await act.getByRole('button',{name:'Kindle',exact:true}).click();await requested;
      if(route==='/app')await page.locator('enfolded-navigation .top button').first().click();
      else await page.evaluate(()=>{
        const root=[...document.querySelectorAll('#graph .node')].find(el=>el.__data__?.data?.level==='Multiverse');
        root.dispatchEvent(new MouseEvent('click',{bubbles:true}));
      });
      const arrived=page.waitForResponse(r=>new URL(r.url()).pathname===endpoint);release();await arrived;
      await expect(act.getByRole('button',{name:route==='/app'?'Calibrate':'Attune',exact:true})).toBeVisible();
      await expect(act.getByRole('button',{name:'Kindle',exact:true})).toHaveCount(0);
      await expect(act.getByRole('status')).not.toContainText('Kindle');
      // An unknown acknowledgement remains stored for the source place; it
      // cannot materialize as the new place's plan or be resubmitted there.
      await expect(act.getByRole('button',{name:'Act: Kindle',exact:true})).toHaveCount(0);
    }finally {release?.();await page.unrouteAll({behavior:'wait'}).catch(()=>{});await page.goto('about:blank').catch(()=>{});await kill(server);await rm(directory,{recursive:true,force:true});}
  });
}

for(const order of ['HTTP first','socket first']) {
  test(`/app coalesces the accepted action and socket echo: ${order}`,async({page,request})=>{
    const directory=await mkdtemp(path.join(tmpdir(),'enfolded-acceptance-')),db=path.join(directory,'worlds.db');
    let server,releaseHttp,releaseSocket;const heldHttp=new Promise(resolve=>{releaseHttp=resolve;});
    let received;const receiptReady=new Promise(resolve=>{received=resolve;});
    try {
      server=await startServer(db,false);
      await page.routeWebSocket(/\/ws\?/,socket=>{
        const peer=socket.connectToServer();
        peer.onMessage(message=>{
          if(order==='HTTP first' && JSON.parse(message).type==='intervention_changed')releaseSocket=()=>socket.send(message);
          else socket.send(message);
        });
      });
      await page.route(url=>url.pathname==='/interventions/commit',async route=>{
        const response=await route.fetch();received(await response.json());
        if(order==='socket first')await heldHttp;
        await route.fulfill({response});
      });
      const world=await(await request.get(server.url+'/world?depth=3')).json(),galaxy=world.world.children[0].children[0];
      const act=await enter(page,server.url,'/app',galaxy.name);
      await expect(page.getByText('● Connected to the shared world')).toBeVisible();
      let reads=0;page.on('request',r=>{if(new URL(r.url()).pathname==='/node')reads++;});
      await act.getByRole('button',{name:'Kindle',exact:true}).click();const receipt=await receiptReady;
      if(order==='socket first'){
        await expect(page.getByText(receipt.flavor,{exact:true})).toHaveCount(1);
        await expect.poll(()=>reads).toBe(1);releaseHttp();
      }
      await expect(act.getByRole('status')).toHaveText(shown(receipt.flavor));
      if(order==='HTTP first'){
        await expect.poll(()=>typeof releaseSocket).toBe('function');releaseSocket();
      }
      // Both the event feed and the player's own receipt have rendered: the
      // two asynchronous delivery paths have completed, with one node read.
      await expect(page.getByText(receipt.flavor,{exact:true})).toHaveCount(1);
      await expect(act.getByRole('status')).toHaveText(shown(receipt.flavor));
      expect(reads).toBe(1);
    }finally {
      releaseHttp();await page.unrouteAll({behavior:'wait'}).catch(()=>{});
      await page.goto('about:blank').catch(()=>{});await kill(server);await rm(directory,{recursive:true,force:true});
    }
  });
}

for(const route of ['/map','/app']) {
  test(`${route} co-viewers keep their own action replies while the shared state updates`,async({browser,request})=>{
    // Page entry under load (up to ~19 s) plus one 15 s maturation and a 5 s
    // pump tick; the delivery and visibility bounds below stay as tight as before.
    test.setTimeout(60000);
    const directory=await mkdtemp(path.join(tmpdir(),'enfolded-v2-viewers-')),db=path.join(directory,'worlds.db');let server;const contexts=[];
    try {
      server=await startServer(db,true,0,'0.05');
      const world=await(await request.get(server.url+'/world?depth=3')).json(),galaxy=world.world.children[0].children[0];
      await changeProperties(db,galaxy.name,{star_density:418,kindled:false});
      const pages=[],acts=[];
      for(const name of ['Ada','Bea']) {const ctx=await browser.newContext();contexts.push(ctx);const page=await ctx.newPage();pages.push(page);acts.push(await enter(page,server.url,route,galaxy.name,name));}
      const [ada,bea]=pages,[a,b]=acts;
      const reads=pages.map(()=>({world:0,node:0}));pages.forEach((page,i)=>page.on('request',req=>{const ep=new URL(req.url()).pathname.slice(1);if(ep in reads[i])reads[i][ep]++;}));
      // Bea has a control focused when Ada acts: the first record must still
      // appear, without taking her focus.
      const beaKindle=b.getByRole('button',{name:'Kindle',exact:true});await beaKindle.focus();
      const own=await kindle(ada,a);await expect(a.getByRole('status')).toHaveText(shown(own.flavor));
      await expect(b.getByRole('status')).toHaveText('');
      // The other player's pending work is visible on demand, not a forced route,
      // while it is still pending: the row is shown before any consequence lands.
      await expect(b.getByText('Recent actions',{exact:true})).toBeVisible({timeout:10000});
      await expect(beaKindle).toBeFocused();
      await b.getByText('Recent actions',{exact:true}).click();
      const adaRow=b.locator('article').filter({hasText:'Ada · Kindle'});
      await expect(adaRow).toContainText('Consequences pending');
      await expect(adaRow.getByRole('button',{name:/^Observed/})).toHaveCount(0);
      expect((await(await request.get(server.url+'/node?node_name='+encodeURIComponent(galaxy.name))).json()).node.properties.star_density).toBe(418);
      const other=await kindle(bea,b);expect(other.id).not.toBe(own.id);
      await expect(a.getByRole('status')).toHaveText(shown(own.flavor));await expect(b.getByRole('status')).toHaveText(shown(other.flavor));
      await expect.poll(async()=> (await(await request.get(server.url+'/node?node_name='+encodeURIComponent(galaxy.name))).json()).node.properties.star_density,{timeout:25000}).toBe(459);
      for(const page of pages) {
        if(route==='/map')await expect(page.locator('#node-props')).toContainText('459');
        else {await page.getByText('Conditions here',{exact:true}).click();await expect(page.getByText('459',{exact:true}).first()).toBeVisible();}
      }
      await expect(a.getByRole('status')).toHaveText(shown(own.flavor));await expect(b.getByRole('status')).toHaveText(shown(other.flavor));
      expect(reads.every(r=>r.world===0 && r.node>=2 && r.node<8),JSON.stringify(reads)).toBe(true);
    }finally {for(const ctx of contexts)await ctx.close();await kill(server);await rm(directory,{recursive:true,force:true});}
  });
}

for(const route of ['/map','/app']) {
  test(`${route}: another player's action changes an accepted delayed combination`,async({page,request})=>{
    const directory=await mkdtemp(path.join(tmpdir(),'enfolded-live-conditions-')),db=path.join(directory,'worlds.db');let server;
    try {
      server=await startServer(db,false);
      const world=await(await request.get(server.url+'/world?depth=3')).json(),galaxy=world.world.children[0].children[0];
      await changeProperties(db,galaxy.name,{shape:'elliptical',star_density:400});
      const other={'X-Beta-Key':'nw_'+'b'.repeat(32)};
      expect((await request.post(server.url+'/position',{headers:other,data:{node:galaxy.name,seed:382,depth:3}})).ok()).toBe(true);
      const first=await request.post(server.url+'/interventions/commit',{headers:other,data:{node:galaxy.name,version:3,steps:[{op:'spiral'}],request_id:'peer-spiral'}});
      expect((await first.json()).accepted).toBe(true);
      const act=await enter(page,server.url,route,galaxy.name);
      await act.getByRole('button',{name:'Chain several actions',exact:true}).click();
      await act.getByRole('button',{name:'Spiral',exact:true}).click();
      await act.getByRole('button',{name:'Scatter',exact:true}).click();
      const [reply]=await Promise.all([
        page.waitForResponse(r=>new URL(r.url()).pathname==='/interventions/commit'),
        act.getByRole('button',{name:'Attempt chain',exact:true}).click(),
      ]);
      const accepted=await reply.json();expect(accepted.phase).toBe('pending');expect(accepted.changed).toEqual({});
      await expect(act.getByRole('status')).toContainText('Consequences are pending');
      // A real restart keeps both accepted actions. The first one changes the
      // conditions before the second settles; no injected mutation during wait.
      await page.goto('about:blank');const port=server.port;await kill(server);server=await startServer(db,true,port);
      await expect.poll(async()=>{
        const record=await(await request.get(server.url+'/interventions?node='+encodeURIComponent(galaxy.name))).json();
        return record.recent.find(r=>r.id===accepted.id)?.arrivals[0]?.flavor || '';
      },{timeout:15000}).toContain('Spiral: No new material change remains');
      const node=await(await request.get(server.url+'/node?node_name='+encodeURIComponent(galaxy.name))).json();
      expect(node.node.properties.shape).toBe('spiral');expect(node.node.properties.star_density).toBe(360);
      await page.goto(server.url+route);
      if(route==='/map')await page.locator('#btn-act').click();else await page.getByRole('button',{name:'Act',exact:true}).click();
      await act.getByText('Recent actions',{exact:true}).click();
      await expect(act).toContainText('Attempt accepted');await expect(act).toContainText('Observed ·');
      await expect(act).toContainText('Spiral: No new material change remains');
      await expect(act).toContainText('Scatter: The stars drift apart');
      const recovery=await request.post(server.url+'/interventions/commit',{data:{node:galaxy.name,version:3,steps:[{op:'spiral'},{op:'scatter'}],request_id:reply.request().postDataJSON().request_id}});
      expect(await recovery.json()).toEqual(accepted);
    }finally{await page.goto('about:blank').catch(()=>{});await kill(server);await rm(directory,{recursive:true,force:true});}
  });
}
