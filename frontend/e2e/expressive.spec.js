import { disclose } from "./disclosures.js";
import { tumblerCode } from "./tumbler.js";
import {acknowledgeCurrentStudy, studyEnvironment} from './study-fixture.js';
import { expect, test } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {createInterface} from 'node:readline';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const repo = path.resolve(import.meta.dirname, '../..');
const python = process.env.ENFOLDED_PYTHON || 'python';
const key = 'nw_' + 'a'.repeat(32);
const headers = {'X-Beta-Key': key};
const other = {'X-Beta-Key': 'nw_' + 'b'.repeat(32)};
const names = {
  region: 'Emberlit Orchard Terraces',
  instrument: 'Elder River Instrument',
  regulator: 'Amber Ember Mechanism',
  fold: 'Elder Lantern Fold',
  chain: 'Distant River Chain',
};
const phrase = name => name.replace(/-\d+$/, '');
const capture = name => path.join(tmpdir(), name);

async function start(intentions = false, partial = false) {
  const dir = await mkdtemp(path.join(tmpdir(), 'enfolded-expressive-'));
  const child = spawn(python, ['-u', '-c', `
import sys
from pathlib import Path
import persistence
persistence._DB_PATH=Path(sys.argv[1])/'worlds.db'
from multiverse import situation
situation.WINDOW_SECONDS=4
from persistence import interventions
interventions.HOP_SECONDS=1
situation.STEP_SECONDS=1
from persistence.situations import install
install(382)
if sys.argv[3] == '1':
    persistence.record_substance_change(382, situation.NODES['region'], 'TEST', None, {}, {'danger_level':1,'terrain':'plain'})
persistence.mint_invite_key('nw_'+'a'*32,'Ada')
persistence.mint_invite_key('nw_'+'b'*32,'Bea')
# A deterministic provider fixture exercises the production parser and endpoints.
# This is not live-model quality evidence.
if sys.argv[2] == '1':
    import os,json
    from types import SimpleNamespace
    from consciousness import runtime
    from consciousness.runtime import Completion
    from server import guard
    os.environ['NESTED_WORLDS_DISABLE_AI']='0'
    guard.consume_anthropic=lambda **kwargs: True
    calls={}
    def create(**kwargs):
        intention=json.loads(kwargs['messages'][0]['content'])['intention']
        calls[intention]=calls.get(intention,0)+1
        answer={'status':'unsupported','ambiguity':'none','steps':[]}
        if intention=='change it':
            answer={'status':'clarify','ambiguity':'action','steps':[]}
        if intention=='cut a pattern in this surface' and calls[intention]==1:
            answer={'status':'ready','ambiguity':'none','steps':[{'op':'engrave','amount':1}]}
        return Completion(json.dumps(answer), True)
    fixture=SimpleNamespace(name='fixture',configured=lambda:True,generate=create,cache_reference_tokens=lambda model:None,default_model=lambda task:'fixture-model')
    runtime.get_provider=lambda: fixture
from server import _Handler,_ThreadedServer,heartbeat
server=_ThreadedServer(('127.0.0.1',0),_Handler)
heartbeat._PUMP_INTERVAL=0.2  # Accelerate only this disposable browser fixture.
heartbeat.start_pump()
print(server.server_address[1],flush=True)
server.serve_forever()
`, dir, intentions ? '1' : '0', partial ? '1' : '0'], {cwd: repo, env: {...process.env, ...studyEnvironment, NESTED_WORLDS_CANONICAL_SEED: '382', NESTED_WORLDS_DISABLE_AI: '1', NESTED_WORLDS_DISABLE_IMAGES: '1', NESTED_WORLDS_HOP_DELAY: '0'}, stdio: ['ignore','pipe','pipe']});
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(stderr || 'Server did not start')), 15000);
    const lines=createInterface({input:child.stdout});
    lines.once('line',line=>{clearTimeout(timer);lines.close();resolve(Number(line.trim()));});
    child.once('exit', () => { clearTimeout(timer); reject(new Error(stderr)); });
  }).catch(async error => { child.kill('SIGKILL'); throw error; });
  const server = {url: `http://127.0.0.1:${port}`, async close() {
    const end = once(child, 'exit'); child.kill('SIGKILL'); await end;
    await rm(dir, {recursive: true, force: true});
  }};
  try {
    for (const credential of [key, 'nw_' + 'b'.repeat(32)])
      await acknowledgeCurrentStudy(server.url, credential);
    return server;
  } catch (error) {
    await server.close();
    throw error;
  }
}
async function enter(page, server, route = '/app', node = '') {
  await page.addInitScript(({key, node}) => {
    localStorage.setItem('nw_beta_key', key);
    localStorage.setItem('nw_player_name', 'Ada');
    localStorage.setItem('nw_seen_intro', '1');
    if (node) localStorage.setItem('nw_last_node', node);
  }, {key, node});
  await page.goto(server.url + route);
}

for(const route of ['/app']) {
  test(`${route}: compose, recover a lost acknowledgement, receive and return`,async({page})=>{
    const server=await start();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    try {
      await page.setViewportSize({width:1440,height:960});
      await enter(page,server,route,names.instrument);
      const composer=page.locator('enfolded-interventions');
      await expect(page.getByRole('region',{name:'Investigation'})).toHaveCount(0);
      await expect(page.getByText('Shape this place',{exact:true})).toHaveCount(0);
      await page.getByRole('button',{name:'Act',exact:true}).click();
      await expect(composer).toHaveCount(1);
      await expect(composer.getByRole('button',{name:'Charge',exact:true})).toHaveCount(0);
      await expect(composer.getByRole('button',{name:'Act: Engrave',exact:true})).toHaveCount(0);
      await expect(composer).not.toContainText('Where the consequences may travel');
      let dropped=false;
      await page.route('**/interventions/commit',async intercept=>{
        if(!dropped){ dropped=true;await intercept.fetch();await intercept.abort('failed'); }
        else await intercept.continue();
      });
      await composer.getByRole('button',{name:'Engrave',exact:true}).click();
      await expect(composer.getByRole('button',{name:'Recover earlier attempt',exact:true})).toBeEnabled();
      await page.reload();
      await page.getByRole('button',{name:'Act',exact:true}).click();
      // A reload moments after the lost reply asks for the receipt by itself:
      // no button to find, one attempt in the world (checked below).
      await expect(composer.getByRole('status')).toContainText('Engrave');
      await expect(composer.getByRole('button',{name:'Recover earlier attempt',exact:true})).toHaveCount(0);
      await composer.getByText('Recent actions',{exact:true}).click();
      await expect(composer).toContainText('All consequences settled',{timeout:15000});
      const result=await(await page.request.get(server.url+'/interventions?node='+names.instrument,{headers})).json();
      expect(result.recent.filter(r=>r.origin===names.instrument)).toHaveLength(1);
      expect(result.recent[0].summary).toBe('Engrave');
      expect(result.recent[0].arrivals).toHaveLength(4);
      await page.screenshot({path:capture(`enfolded-expressive-${route==='/app'?'scene':'map'}.png`)});
      await page.setViewportSize({width:390,height:844});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await page.screenshot({path:capture(`enfolded-expressive-${route==='/app'?'scene':'map'}-mobile.png`),fullPage:true});
      expect(errors).toEqual([]);
    }finally{await server.close();}
  });
}

test('recorded score loads, stays on one transport and changes its harmony',async({page})=>{
  const server=await start();
  try {
    await enter(page,server,'/app',names.instrument);
    await expect(page.locator('#node-name')).toHaveText(phrase(names.instrument));
    // The first gesture starts the score by default.
    await page.locator('#node-name').click();
    await expect(page.locator('#btn-sound')).toHaveAttribute('aria-pressed','false');
    // Only the scale being heard is decoded: an Object plays pizzicato, glockenspiel and
    // marimba, nine recordings. The bytes of all twenty-six are held for travel.
    await expect.poll(()=>page.evaluate(()=>Object.keys(window._nwAmbience?.buffers || {}).length)).toBe(9);
    await expect.poll(()=>page.evaluate(()=>Object.keys(window._nwAmbience?.encoded || {}).length)).toBe(26);
    const evidence=await page.evaluate(()=>{
      const score=window._nwAmbience,ctx=score.ctx;
      const step=score.step;
      score.setNode(382,{name:'Changed',senses:{family:1,polarity:-1,revision:'test',woven:true,echo:-3}});
      return {sameContext:score.ctx===ctx,stepUnchanged:score.step===step,third:score.pending.third,durations:Object.values(score.buffers).map(b=>b.duration)};
    });
    expect(evidence.sameContext).toBe(true);expect(evidence.stepUnchanged).toBe(true);expect(evidence.third).toBe(3);
    expect(evidence.durations.every(d=>d>.5)).toBe(true); // the shortest, a high pizzicato, rings for 0.64 s
    await page.click('#btn-sound');
    expect(await page.evaluate(()=>window._nwAmbience.enabled)).toBe(false);
  }finally{await server.close();}
});


test('the complete sampled graph renders non-silent audio without clipping', async({page})=>{
  await page.goto('/guide');
  const metrics=await page.evaluate(async()=>{
    await import('/clientlogic.js'); // the score reads the shared hash from it
    const {NodeAmbience}=await import('/score.js');
    const offline=new OfflineAudioContext(2,44100*18,44100);
    let time=0;
    const context=new Proxy(offline,{get(target,key){
      if(key==='currentTime')return time;
      if(key==='state')return 'running';
      if(key==='resume')return ()=>Promise.resolve();
      const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
    }});
    const score=new NodeAmbience();score.ctx=context;
    score.enable(382,{name:'Chain',level:'Molecule',senses:{family:2,tension:.8,energy:.8,woven:true,memory:'1234',atmosphere:'electric'}});
    clearInterval(score.timer);await score.loading;
    await score.warm();
    for(time=0;time<17;time+=.05)score.schedule();
    const result=await offline.startRendering();
    let peak=0,squares=0,finite=true;
    for(let c=0;c<2;c++)for(const x of result.getChannelData(c)){peak=Math.max(peak,Math.abs(x));squares+=x*x;finite=finite&&Number.isFinite(x);}
    return {peak,rms:Math.sqrt(squares/(result.length*2)),finite,held:Object.keys(score.encoded).length,samples:Object.keys(score.buffers).length};
  });
  // A Molecule decodes eleven recordings (glockenspiel, marimba, pizzicato, violin) and
  // holds the bytes of all twenty-six.
  expect(metrics.samples).toBe(11);expect(metrics.held).toBe(26);expect(metrics.finite).toBe(true);
  expect(metrics.rms).toBeGreaterThan(.001);expect(metrics.peak).toBeLessThan(.99);
  console.log('Sampled score render:',JSON.stringify(metrics));
});


test('unavailable recovery storage prevents an ambiguous commitment',async({page})=>{
  const server=await start();let submissions=0;
  page.on('request',request=>{if(new URL(request.url()).pathname==='/interventions/commit')submissions++;});
  try{
    await page.addInitScript(()=>{
      const set=Storage.prototype.setItem;
      Storage.prototype.setItem=function(key,value){if(String(key).startsWith('nw_arrangement:'))throw new Error('fixture quota');return set.call(this,key,value);};
    });
    await enter(page,server,'/app',names.instrument);
    const composer=page.locator('enfolded-interventions');
    await page.getByRole('button',{name:'Act',exact:true}).click();
    await composer.getByRole('button',{name:'Engrave',exact:true}).click();
    await expect(composer).toContainText('Nothing was submitted.');
    expect(submissions).toBe(0);
    await expect(composer.getByRole('button',{name:'Engrave',exact:true})).toBeEnabled();
  }finally{await server.close();}
});

for(const route of ['/app']) {
  test(`${route}: failed action loading can be retried and moot attempts are observed`,async({page})=>{
    const server=await start(); let reads=0, loaded;
    try {
      // Leave a real surface change, so repeating Polish has no material effect.
      expect((await page.request.post(server.url+'/position',{headers,data:{node:names.instrument,seed:382,depth:9}})).ok()).toBe(true);
      expect((await page.request.post(server.url+'/interventions/commit',{headers,data:{node:names.instrument,steps:[{op:'polish'}],version:3,request_id:'polished-surface'}})).ok()).toBe(true);
      await page.route('**/interventions?**',async request=>{
        if(++reads===1) return request.fulfill({status:429,contentType:'application/json',body:JSON.stringify({error:'The world keeps its own pace.'})});
        const response=await request.fetch(); loaded=await response.json();
        await request.fulfill({response});
      });
      await enter(page,server,route,names.instrument);
      await page.getByRole('button',{name:'Act',exact:true}).click();
      const composer=page.locator('enfolded-interventions');
      await expect(composer).toContainText('The world keeps its own pace.');
      const retry=composer.getByRole('button',{name:'Listen again',exact:true});
      await expect(retry).toBeVisible();
      await retry.focus(); await page.keyboard.press('Enter');
      await expect(composer.getByRole('button',{name:'Engrave',exact:true})).toBeVisible();
      await expect(composer).not.toContainText('The world keeps its own pace.');
      expect(loaded.choices).toHaveLength(4);
      await composer.getByRole('button',{name:'Polish',exact:true}).click();
      await expect(composer.getByRole('status')).toContainText('No new material change remains');
      await expect(composer.getByRole('status')).not.toContainText('takes hold');
      await page.setViewportSize({width:390,height:844});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await composer.screenshot({path:capture(`enfolded-action-retry-${route==='/app'?'scene':'map'}.png`)});
    } finally {await server.close();}
  });

  test(`${route}: one identity block follows another player's material change`,async({page})=>{
    const server=await start();
    try {
      await enter(page,server,route,names.instrument);
      const identity=page.locator('.node-identity');
      await expect(identity).toHaveCount(1);
      await expect(identity.getByRole('heading',{name:phrase(names.instrument),exact:true})).toBeVisible();
      await expect(identity.locator('#node-level')).toHaveText('Object');
      await expect(identity.locator('#node-address')).toContainText('11111111');
      await expect(identity.locator('#node-description')).toContainText('surface is');
      for(const id of ['node-name','node-level','node-address','node-description']) await expect(page.locator('#'+id)).toHaveCount(1);
      if(route==='/app') {
        const scene=page.getByRole('region',{name:'Living scene'});
        await expect(scene.getByRole('heading')).toHaveCount(0);
        await expect(page.getByText(phrase(names.instrument),{exact:true})).toHaveCount(1);
        await expect(scene.getByRole('img')).toHaveAccessibleDescription(/surface is/);
        await page.getByText('Conditions here',{exact:true}).click();
        await expect(page.getByText('aspect',{exact:true})).toHaveCount(0);
      }
      const before=await identity.locator('#node-description').textContent();
      // A distinct player acts via the real endpoint. The first viewer receives
      // the shared update without navigation, a reload or their own action.
      expect((await page.request.post(server.url+'/position',{headers:other,data:{node:names.instrument,seed:382,depth:9}})).ok()).toBe(true);
      const result=await page.request.post(server.url+'/interventions/commit',{headers:other,data:{node:names.instrument,steps:[{op:'engrave'}],version:3,request_id:'peer-description'}});
      expect(result.ok()).toBe(true);
      await expect(identity.locator('#node-description')).toContainText('surface is engraved');
      expect(await identity.locator('#node-description').textContent()).not.toBe(before);
      await expect(identity.getByRole('heading')).toHaveText(phrase(names.instrument));
      await page.reload();
      await expect(identity.locator('#node-description')).toContainText('surface is engraved');
      await page.setViewportSize({width:390,height:844});
      await expect(identity).toBeVisible();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await page.screenshot({path:capture(`enfolded-identity-${route==='/app'?'scene':'map'}-mobile.png`),fullPage:true});
    } finally {await server.close();}
  });
}

for(const route of ['/app']) {
  test(`${route}: returning to a cached object reveals a change made while away`, async ({page}) => {
    const server = await start();
    try {
      // Neither journey should need a deeper world tree.
      await page.addInitScript(() => localStorage.setItem('nw_view_depth', '11'));
      await enter(page, server, route, names.instrument);
      await expect(page.getByText('● Connected to the shared world')).toBeVisible();
      const description = page.locator('#node-description');
      await expect(description).toContainText('surface is polished');
      const nav = page.locator('enfolded-navigation');
      const reads = [];
      page.on('request', request => {
        const url = new URL(request.url());
        if (url.pathname === '/node') reads.push(url.searchParams.get('node_name'));
        if (url.pathname === '/world') reads.push('world');
      });
      await nav.getByRole('button', {name:/Molecule .*Distant River Chain/}).click();
      await expect(page.locator('#node-name')).toHaveText(names.chain);
      await page.request.post(server.url + '/position', {headers:other, data:{node:names.instrument,seed:382,depth:11}});
      const response = await page.request.post(server.url + '/interventions/commit', {
        headers:other, data:{node:names.instrument, steps:[{op:'engrave'}], version:3, request_id:'peer-away'},
      });
      expect((await response.json()).accepted).toBe(true);
      await expect(page.getByLabel('Recent events')).toContainText('Bea attempts Engrave');
      expect(reads).not.toContain(names.instrument);
      await nav.getByRole('button', {name:`↑ ${names.instrument}`}).click();
      await expect(description).toContainText('surface is engraved');
      expect(reads).toEqual([names.chain, names.instrument]);
    } finally { await server.close(); }
  });

  test(`${route}: a room solve changes the description of its region for a viewer there`, async ({page}) => {
    const server = await start();
    try {
      await enter(page, server, route, names.region);
      await expect(page.getByText('● Connected to the shared world')).toBeVisible();
      const description = page.locator('#node-description');
      const before = await description.textContent();
      const room = 'Mossbound Orchard Alcove';
      const params = {node_name:room, seed:382, depth:8};
      const question = await (await page.request.get(server.url + '/puzzle', {headers:other, params})).json();
      const reads = [];
      page.on('response', response => {
        const url = new URL(response.url());
        if (url.pathname === '/node' && url.searchParams.get('node_name') === names.region) reads.push(response);
      });
      const solved = await page.request.post(server.url + '/puzzle/attempt', {
        headers:other, data:{...params, puzzle_name:question.name, answer:tumblerCode(question.prompt)},
      });
      expect((await solved.json()).correct).toBe(true);
      // Only the staged hop changes this region. Its room's solve notice
      // and the origin animation concern the room, not the region.
      await expect(description).not.toHaveText(before);
      expect(reads).toHaveLength(1);
      const {node} = await reads[0].json();
      expect(node.properties.danger_level).toBe(6);
      await expect(description).toHaveText(node.senses.description);
    } finally { await server.close(); }
  });

  test(`${route}: intention clarification, refusal and lost receipt use the same Act surface`,async({page})=>{
    const server=await start(true), submissions=[];
    page.on('request',r=>{if(new URL(r.url()).pathname==='/interventions/commit')submissions.push(r.postDataJSON());});
    try {
      await enter(page,server,route,names.instrument);
      await page.getByRole('button',{name:'Act',exact:true}).click();
      const act=page.locator('enfolded-interventions');
      await expect(act.locator('.choices button')).toHaveCount(4);
      await act.getByText('Describe an intention',{exact:true}).click();
      const input=act.getByRole('textbox',{name:'Your intention'});
      const submit=act.getByRole('button',{name:'Interpret and attempt',exact:true});
      await expect(input).toHaveAccessibleDescription(/Only the actions listed here.*Please repair this object.*Submitting starts/);
      await input.fill('Mend, Polish');
      await expect(act.getByRole('button',{name:'Attempt Mend → Polish'})).toBeEnabled();
      expect(submissions).toEqual([]);
      await input.fill('change it');await submit.click();
      await expect(act.getByRole('status')).toContainText('Which action do you want to attempt?');
      await expect(input).toHaveValue('change it');await expect(input).toBeVisible();
      let current=await(await page.request.get(server.url+'/interventions?node='+encodeURIComponent(names.instrument),{headers})).json();
      expect(current.recent).toHaveLength(0);
      await input.fill('open it without destroying its pattern');await submit.click();
      await expect(act.getByRole('status')).toContainText('does not match any action here');
      await expect(input).toHaveValue('open it without destroying its pattern');
      await expect(input).toBeFocused();
      current=await(await page.request.get(server.url+'/interventions?node='+encodeURIComponent(names.instrument),{headers})).json();
      expect(current.recent).toHaveLength(0);
      let dropped=false;
      await page.route('**/interventions/commit',async intercept=>{
        if(!dropped){dropped=true;await intercept.fetch();await intercept.abort('failed');}else await intercept.continue();
      });
      await input.fill('cut a pattern in this surface');await submit.click();
      await expect(act.getByRole('button',{name:'Recover earlier attempt'})).toBeEnabled();
      await page.reload();
      await page.getByRole('button',{name:'Act',exact:true}).click();
      await expect(act.getByRole('status')).toContainText('Ada attempts Engrave');
      await expect(act.getByRole('button',{name:'Recover earlier attempt'})).toHaveCount(0);
      expect(submissions[2]).toEqual(submissions[3]);
      current=await(await page.request.get(server.url+'/interventions?node='+encodeURIComponent(names.instrument),{headers})).json();
      expect(current.recent).toHaveLength(1);
      expect(current.recent[0].summary).toBe('Engrave');
      expect(current.recent[0].arrivals.every(a=>a.status==='completed')).toBe(true);
      await expect(act).not.toContainText('Where the consequences may travel');
      await expect(act).toHaveCount(1);
      await page.setViewportSize({width:390,height:844});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await page.screenshot({path:capture(`enfolded-commit-discover-${route==='/app'?'scene':'map'}.png`),fullPage:true});
    }finally{await server.close();}
  });
}


for (const route of ['/app']) {
  test(`${route}: empty intentions stay local and partial outcomes stay truthful`, async ({page}) => {
    const server=await start(false,true);
    try {
      await enter(page,server,route,names.region);
      await page.getByRole('button',{name:'Act',exact:true}).click();
      const act=page.locator('enfolded-interventions');
      await expect(act.getByRole('button',{name:'Cultivate',exact:true})).toBeEnabled();
      await act.getByText('Describe an intention',{exact:true}).click();
      const entry=act.getByRole('textbox',{name:'Your intention'});
      const submit=act.locator('.intention button');
      await expect(submit).toBeDisabled();
      const writes=[];page.on('request',r=>{if(r.method()==='POST')writes.push(new URL(r.url()).pathname);});
      await entry.fill('   ');await entry.press('Enter');
      await expect(submit).toBeDisabled();
      expect(writes).toEqual([]);
      await entry.fill('cultivate');await expect(submit).toBeEnabled();
      await expect(submit).toHaveAccessibleName('Attempt Cultivate');
      const [response]=await Promise.all([
        page.waitForResponse(r=>new URL(r.url()).pathname==='/interventions/commit'),submit.click(),
      ]);
      expect(response.request().postDataJSON()).toMatchObject({intention:'cultivate',version:3});
      const receipt=await response.json();expect(receipt.changed).toEqual({terrain:'terraced'});
      await expect(act.getByRole('status')).toContainText('Cultivate: The land settles into terraces.');
      await expect(act.getByRole('status')).not.toContainText('danger');
      const current=await(await page.request.get(server.url+'/node?node_name='+encodeURIComponent(names.region),{headers})).json();
      expect(current.node.properties.danger_level).toBe(1);
      await page.reload();
      await page.getByRole('button',{name:'Act',exact:true}).click();
      await act.getByText('Recent actions',{exact:true}).click();
      await expect(act).toContainText('Cultivate: The land settles into terraces.');
      await expect(act).not.toContainText('Less danger');
      await act.getByText('The attempted action takes hold. Cultivate: The land settles into terraces.',{exact:true}).scrollIntoViewIfNeeded();
      await page.screenshot({path:capture(`enfolded-partial-${route==='/app'?'scene':'map'}.png`),fullPage:true});
    } finally {await server.close();}
  });
}
