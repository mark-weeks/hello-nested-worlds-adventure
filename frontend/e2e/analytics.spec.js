// Optional product analytics (PostHog). The real bundle runs under the real
// page security policy; PostHog's two hosts are answered by the test, so
// nothing leaves the machine. Checks what a recording would hold, not only
// that one starts.
import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {serveBrowser} from './server.js';
import {enterUX,key} from './ux-fixture.js';
import {disclose} from './disclosures.js';
const samples=JSON.parse(await readFile(new URL('./fixtures/visual-language.json',import.meta.url),'utf8'));
const region=samples[0].before.name;
const TOKEN='phc_'+'E2eToken'.repeat(4);
const HOST='https://analytics.enfolded.invalid'; // never resolves: the server's own events go nowhere
const TYPED='typed-only-by-this-player',LOGGED='logged-only-to-the-console',SPOKEN='spoken-once-to-this-place';
// posthog-js sends nothing from a browser it takes for a bot, so this one
// presents as an ordinary Chrome.
test.use({userAgent:'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'});
const ordinary=page=>page.addInitScript(()=>{
  Object.defineProperty(Navigator.prototype,'webdriver',{get:()=>false});
  // The headless shell also names itself in its client-hint brands.
  const brands=[{brand:'Chromium',version:'140'},{brand:'Google Chrome',version:'140'}];
  Object.defineProperty(Navigator.prototype,'userAgentData',{get:()=>({brands,mobile:false,platform:'Linux',
    getHighEntropyValues:async()=>({brands,mobile:false,platform:'Linux',model:''}),toJSON:()=>({brands,mobile:false,platform:'Linux'})})});
});
const serve=(env={})=>serveBrowser({preseed:382,invite:key,player:'UX traveler',env:{NESTED_WORLDS_MATURATION_SCALE:'0',...env}});

// The recorder gzips parts of what it sends (and the SDK may gzip the whole
// request). Unpack every layer, so the checks below read what PostHog would.
const GZIP='\u001f\u008b';
function unpack(value){
  if(typeof value==='string'){
    if(!value.startsWith(GZIP))return value;
    try{return unpack(JSON.parse(gunzipSync(Buffer.from(value,'latin1')).toString('utf8')));}catch{return value;}
  }
  if(Array.isArray(value))return value.map(unpack);
  if(value && typeof value==='object')return Object.fromEntries(Object.entries(value).map(([name,inner])=>[name,unpack(inner)]));
  return value;
}
function readable(request){
  const raw=request.postDataBuffer();
  if(!raw)return '';
  let text;
  try{text=gunzipSync(raw).toString('utf8');}catch{text=raw.toString('utf8');}
  try{return JSON.stringify(unpack(JSON.parse(text)));}catch{return text;}
}

// Answer the analytics host and keep what the page tried to send them.
async function standIn(page){
  const sent=[];
  await page.route(url=>url.origin===HOST,route=>{
    const request=route.request();
    sent.push({url:request.url(),body:readable(request)});
    // The project's own settings ask for console and network capture, as a
    // new PostHog project does; the app's options must still win.
    const config={sessionRecording:{endpoint:'/s/',consoleLogRecordingEnabled:true,recordCanvas:true,
        networkPayloadCapture:{recordHeaders:true,recordBody:true}},
      capturePerformance:{network_timing:true,web_vitals:false},supportedCompression:['gzip'],featureFlags:{},flags:{},
      captureDeadClicks:false,heatmaps:false,surveys:false,autocapture_opt_out:false,errorsWhileComputingFlags:false};
    return route.fulfill({status:200,contentType:'application/json',
      headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Credentials':'true'},
      body:JSON.stringify(/\/(config|flags|decide)\b/.test(request.url()) ? config : {status:1})});
  });
  return sent;
}

function watch(page){
  const problems=[],outside=[];
  page.on('console',message=>{if(/Content Security Policy|Refused to/i.test(message.text()))problems.push(message.text());});
  page.on('pageerror',error=>problems.push(error.message));
  page.on('request',request=>{
    const url=new URL(request.url());
    if(!['127.0.0.1','analytics.enfolded.invalid'].includes(url.hostname) && !/^(data|blob):$/.test(url.protocol))outside.push(request.url());
  });
  return {problems,outside};
}

test('analytics on: the bundled recorder runs under the page policy and keeps private text out',async({page})=>{
  const server=await serve({NESTED_WORLDS_POSTHOG_KEY:TOKEN,NESTED_WORLDS_POSTHOG_HOST:HOST});
  try{
    const sent=await standIn(page),{problems,outside}=watch(page);
    const scripts=[];page.on('request',r=>{if(r.resourceType()==='script')scripts.push(new URL(r.url()));});
    await ordinary(page);
    await enterUX(page,server,'/app',region);
    await expect(page.locator('#node-name')).toBeVisible();
    // Say something to the place: the line stays on screen above its reply.
    await page.getByLabel('Message to this place',{exact:true}).fill(SPOKEN);
    await page.getByRole('button',{name:'Speak to this place',exact:true}).click();
    await expect(page.locator('#speak-said')).toHaveText('You: '+SPOKEN);
    // The line shows at once, over a placeholder; wait for the place's own reply.
    const answer=page.locator('#speak-said + [role=status] span').first();
    await expect(answer).toHaveText(/\S.{8,}/);
    const reply=(await answer.textContent()).trim();
    await disclose(page,'Travelers & chat');
    await expect(page.locator('#chat-log')).toContainText('No lines in this tab yet');
    const input=page.getByRole('textbox',{name:'Message to travelers'});
    await input.fill(TYPED);
    await page.evaluate(line=>console.log(line),LOGGED);
    await page.locator('#node-name').click();

    const all=()=>sent.map(entry=>entry.url+'\n'+entry.body).join('\n');
    // An event and a recording snapshot both arrive.
    await expect.poll(()=>sent.some(entry=>/\/(e|i\/v0\/e|batch)\/?(\?|$)/.test(new URL(entry.url).pathname+'?')),{timeout:20000}).toBe(true);
    await expect.poll(()=>sent.some(entry=>new URL(entry.url).pathname.startsWith('/s')),{timeout:20000}).toBe(true);
    // The recording really holds the page: a label nobody clicked is in it.
    const recorded=()=>sent.filter(entry=>new URL(entry.url).pathname.startsWith('/s')).map(entry=>entry.body).join('\n');
    await expect.poll(()=>recorded().includes('Conditions here'),{timeout:20000}).toBe(true);
    // The place's reply reached the recording, so the line above it would have too.
    await expect.poll(()=>recorded().includes(reply),{timeout:20000}).toBe(true);

    const everything=all();
    // The player is the chronicle's credential hash, never the invitation.
    const config=await (await fetch(server.url+'/analytics/config',{headers:{'X-Beta-Key':key}})).json();
    expect(config.distinct_id).toMatch(/^[0-9a-f]{16}$/);
    expect(everything).toContain(config.distinct_id);
    expect(everything).not.toContain(key);
    // Typed text is masked and the chat log is blocked out of the recording.
    expect(everything).not.toContain(TYPED);
    expect(everything).not.toContain(SPOKEN);
    expect(everything).not.toContain('No lines in this tab yet');
    // Console output and the app's own requests are not recorded.
    expect(everything).not.toContain(LOGGED);
    expect(everything).not.toContain('/analytics/config');
    // Every script came from this server; the policy refused nothing.
    expect(scripts.length).toBeGreaterThan(2);
    expect(scripts.filter(url=>url.hostname!=='127.0.0.1')).toEqual([]);
    expect(outside).toEqual([]);
    expect(problems).toEqual([]);
  }finally{await server.close();}
});

test('analytics off: the app neither loads the SDK nor calls out',async({page})=>{
  const server=await serve();
  try{
    const sent=await standIn(page),{problems,outside}=watch(page);
    const scripts=[];page.on('request',r=>{if(r.resourceType()==='script')scripts.push(r.url());});
    const asked=page.waitForResponse(response=>response.url().includes('/analytics/config'));
    await ordinary(page);
    await enterUX(page,server,'/app',region);
    expect(await (await asked).json()).toEqual({enabled:false});
    await expect(page.locator('#node-name')).toBeVisible();
    await page.locator('#node-name').click();
    await page.waitForTimeout(1500);
    expect(scripts.filter(url=>/posthog|no-external/.test(url))).toEqual([]);
    expect(sent).toEqual([]);
    expect(outside).toEqual([]);
    expect(problems).toEqual([]);
  }finally{await server.close();}
});
