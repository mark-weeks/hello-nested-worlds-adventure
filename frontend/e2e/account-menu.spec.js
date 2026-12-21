// The page corner on the living scene and the world map: mute, volume and the
// avatar button whose menu holds the player's own things.
import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {serveBrowser} from './server.js';
import {serveUX,enterUX,key} from './ux-fixture.js';
import {acknowledgeCurrentStudy} from './study-fixture.js';
import {openAccount} from './disclosures.js';
const samples=JSON.parse(await readFile(new URL('./fixtures/visual-language.json',import.meta.url),'utf8'));
const region=samples[0].before.name;
const expectAvatar = (button, id) => expect(button.locator('img')).toHaveAttribute('src', '/app/avatars/' + id + '.svg');
const otherKey='nw_'+'b'.repeat(32);
// Two invited players in one world, for what happens when a browser changes invitation.
async function startTwo(){
  const directory=await mkdtemp(path.join(tmpdir(),'enfolded-account-'));
  const database=path.join(directory,'worlds.db');
  const seeded=spawnSync(process.env.ENFOLDED_PYTHON || 'python',['-c',`
from pathlib import Path
import sys
import persistence
persistence._DB_PATH=Path(sys.argv[1])
persistence.mint_invite_key('nw_'+'a'*32,'Ada')
persistence.mint_invite_key('nw_'+'b'*32,'Bea')
from multiverse import store
store.ensure_born(382)
`,database],{cwd:path.resolve(import.meta.dirname,'../..'),encoding:'utf8'});
  if(seeded.status!==0)throw new Error(seeded.stderr);
  const server=await serveBrowser({database});
  return {...server,close:async()=>{await server.close();await rm(directory,{recursive:true,force:true});}};
}
const profile=async server=>(await (await fetch(server.url+'/profile',{headers:{'X-Beta-Key':key}})).json()).profile;

test('Identity explains invalid names in the editor and sends only the corrected name', async ({page}) => {
  const server = await serveUX();
  try {
    const writes = [];
    await acknowledgeCurrentStudy(server.url, key);
    const before = await profile(server);
    await page.route(url => url.pathname === '/profile', route => route.fulfill({
      json: {profile: before, can_rename: true, name_limit: 4},
    }));
    await page.route(url => url.pathname === '/profile/name', route => {
      const {name} = route.request().postDataJSON();
      writes.push(name);
      return route.fulfill({json: {participant: {id: before.id, name}}});
    });
    await enterUX(page, server, '/identity', region);
    await page.getByRole('button', {name: 'Edit name'}).click();
    const name = page.getByLabel('New traveler name');
    const status = page.locator('#name-status');
    for (const invalid of ['', '   ', 'x'.repeat(33)]) {
      await name.fill(invalid);
      await expect(name).not.toHaveAttribute('aria-invalid', 'true');
      await expect(status).toBeEmpty();
      await name.press('Enter');
      await expect(status).toHaveText('Enter a name with 1 to 32 characters.');
      await expect(name).toHaveAccessibleDescription(/Enter a name with 1 to 32 characters\./);
      await expect(name).toHaveAttribute('aria-invalid', 'true');
      await expect(name).toBeFocused();
      await expect(name).toHaveValue(invalid);
    }
    expect(writes).toEqual([]);
    await expect(name).toHaveAccessibleDescription(/4 distinct names, including your current one/);
    const corrected = 'x'.repeat(31) + '🌙';
    await name.fill(corrected);
    await page.getByRole('button', {name: 'Save name'}).click();
    await expect(status).toHaveText('Name saved.');
    await expect(page.locator('#profile-name')).toHaveText(corrected);
    expect(writes).toEqual([corrected]);
  } finally { await server.close(); }
});

test('Identity counts distinct names and offers private reuse without saving on selection', async ({page}) => {
  const server = await startTwo();
  try {
    await page.setViewportSize({width: 390, height: 844});
    await acknowledgeCurrentStudy(server.url, key);
    await enterUX(page, server, '/identity', region);
    const edit = page.getByRole('button', {name: 'Edit name'});
    const name = page.getByLabel('New traveler name');
    await edit.click();
    for (const [value, used] of [['ADA', 1], ['Elm', 2], ['Oak', 3], ['Fir', 4]]) {
      await name.fill(value);
      await name.press('Enter');
      await expect(page.locator('#profile-name')).toHaveText(value);
      await edit.click();
      await expect(name).toHaveAccessibleDescription(new RegExp(used + ' of 4 names used'));
    }
    await page.reload();
    await edit.click();
    await expect(name).toHaveAccessibleDescription(/4 of 4 names used/);
    const reusable = page.getByRole('group', {name: 'Reuse a previous name'});
    await expect(reusable.getByRole('button')).toHaveText(['ADA', 'Elm', 'Oak']);
    await reusable.getByRole('button', {name: 'Elm'}).click();
    await expect(name).toBeFocused();
    await expect(name).toHaveValue('Elm');
    expect((await profile(server)).name).toBe('Fir');
    await page.getByRole('button', {name: 'Save name'}).click();
    await expect(page.locator('#profile-name')).toHaveText('Elm');
    await edit.click();
    await expect(reusable.getByRole('button')).toHaveText(['ADA', 'Fir', 'Oak']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await server.close(); }
});

test('Identity keeps a taken name editable and saves an available one separately from drafts', async ({page}) => {
  const server = await startTwo();
  try {
    await page.setViewportSize({width: 320, height: 640});
    await acknowledgeCurrentStudy(server.url, key);
    const before = await profile(server);
    const canRename = (await (await fetch(server.url + '/profile', {headers: {'X-Beta-Key': key}})).json()).can_rename;
    // The client and server can roll out separately. Exercise the contract
    // with a fixture only on a server that predates the name endpoint.
    if (!canRename) {
      await page.route(url => url.pathname === '/profile', route => route.fulfill({
        json: {profile: before, can_rename: true},
      }));
      await page.route(url => url.pathname === '/profile/name', route => {
        const {name} = route.request().postDataJSON();
        return name === 'Ｂｅａ'
          ? route.fulfill({status: 409, json: {error: 'That name is taken. Choose another name.'}})
          : route.fulfill({json: {participant: {id: before.id, name}}});
      });
    }
    const writes = [];
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.startsWith('/profile')) {
        writes.push(request.postDataJSON());
      }
    });
    await enterUX(page, server, '/identity', region);
    await page.getByLabel('Bio', {exact: true}).fill('Still a draft.');
    await page.getByRole('radio', {name: 'Fox'}).check();
    const edit = page.getByRole('button', {name: 'Edit name'});
    await edit.click();
    const name = page.getByLabel('New traveler name');
    await expect(name).toHaveValue('Ada');
    await name.fill('Ｂｅａ');
    await name.press('Enter');
    await expect(page.locator('#name-status')).toHaveText('That name is taken. Choose another name.');
    await expect(name).toBeFocused();
    await expect(name).toHaveValue('Ｂｅａ');
    await expect(page.locator('#profile-name')).toHaveText('Ada');
    await name.fill('  Juniper  ');
    await page.getByRole('button', {name: 'Save name'}).click();
    await expect(page.locator('#name-status')).toHaveText('Name saved.');
    await expect(page.locator('#profile-name')).toHaveText('Juniper');
    await expect(page.getByLabel('Bio', {exact: true})).toHaveValue('Still a draft.');
    await expect(page.getByRole('radio', {name: 'Fox'})).toBeChecked();
    expect(writes).toEqual(['Ｂｅａ', 'Juniper'].map(name => ({name, expected_name: 'Ada', seed: ''})));
    if (canRename) expect(await profile(server)).toEqual({...before, name: 'Juniper'});
    await edit.click();
    await name.fill('Pear');
    await name.press('Escape');
    await expect(edit).toBeFocused();
    expect(writes).toHaveLength(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await server.close(); }
});

for(const route of ['/app','/']) test(`${route}: the corner holds sound and the account menu, and the panel keeps play`,async({page})=>{
  const server=await serveUX();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  try{
    await page.setViewportSize({width:1440,height:960});
    await enterUX(page,server,route,region);
    await expect(page.locator('#node-name')).toBeVisible();
    const corner=page.getByRole('group',{name:'Sound and account',exact:true});
    const account=corner.getByRole('button',{name:'Account menu for UX traveler',exact:true});
    await expect(corner.getByRole('button',{name:'Mute sound',exact:true})).toBeVisible();
    await expect(corner.getByRole('slider',{name:'Score volume',exact:true})).toBeVisible();
    // Top right of the page, clear of the place name.
    const box=await corner.boundingBox(),name=await page.locator('#node-name').boundingBox();
    expect(box.y).toBeLessThan(24);expect(1440-(box.x+box.width)).toBeLessThan(32);
    expect(name.y).toBeGreaterThanOrEqual(box.y+box.height);
    // The saved avatar is what the button shows.
    await expectAvatar(account,'lantern');

    const menu=await openAccount(page);
    await expect(menu.locator('.account-who')).toContainText('UX traveler');
    await expect(menu.getByRole('menuitemradio')).toHaveCount(16);
    await expect(menu.getByRole('menuitemradio',{name:'Lantern',exact:true})).toBeFocused();
    const links=menu.getByRole('menuitem');
    await expect(links).toHaveText([/^Identity/,'Journal','Privacy & recording',"Player's Guide ↗",'Ideas']);
    await expect(links.nth(0)).toHaveAttribute('href','/identity');
    await expect(links.nth(1)).toHaveAttribute('href',/^\/journal\?seed=382&node=[^#]+$/);
    await expect(links.nth(2)).toHaveAttribute('href','/privacy');
    await expect(links.nth(3)).toHaveAttribute('href','/guide');
    await expect(links.nth(4)).toHaveAttribute('href','/ideas');

    // Each of these now has one home: none is left in the right panel.
    const panel=page.locator('.world-panel');
    await expect(panel.getByText('Sound & help',{exact:true})).toHaveCount(0);
    await expect(panel.getByRole('link')).toHaveCount(0);
    await expect(panel.getByRole('slider')).toHaveCount(0);
    await expect(panel.locator('summary').filter({hasText:/^(Conditions here|History)$/})).toHaveCount(2);
    await expect(panel.getByRole('button',{name:'Travelers & chat',exact:true})).toBeVisible();
    expect(errors).toEqual([]);
  }finally{await server.close();}
});

test('the account menu works from the keyboard and closes without losing the player\'s place',async({page})=>{
  const server=await serveUX();
  try{
    await page.setViewportSize({width:1440,height:960});
    await enterUX(page,server,'/app',region);
    const account=page.locator('#btn-account');
    await account.focus();await page.keyboard.press('ArrowDown');
    const menu=page.getByRole('menu',{name:'Account',exact:true});
    await expect(menu.getByRole('menuitemradio',{name:'Lantern',exact:true})).toBeFocused();
    await page.keyboard.press('End');
    await expect(menu.getByRole('menuitem',{name:'Ideas',exact:true})).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitemradio',{name:'Lantern',exact:true})).toBeFocused();
    await page.keyboard.press('ArrowUp');await page.keyboard.press('ArrowUp');
    await expect(menu.getByRole('menuitem',{name:"Player's Guide ↗",exact:true})).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(account).toBeFocused();
    await expect(account).toHaveAttribute('aria-expanded','false');

    // A press elsewhere closes it too, and the press still does its own work.
    await account.click();await expect(menu).toBeVisible();
    const view=page.locator('enfolded-navigation').getByRole('button',{name:'World map',exact:true});
    await view.click();
    await expect(menu).toHaveCount(0);
    await expect(page.getByRole('region',{name:'World map',exact:true})).toBeVisible();
  }finally{await server.close();}
});

for (const move of [false, true]) test(`opening Account before the profile arrives keeps keyboard focus on ${move ? 'the chosen link' : 'the avatar'}`, async ({page}) => {
  const server = await serveUX();
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  try {
    await page.route('**/profile?*', async route => { await hold; await route.continue(); });
    await enterUX(page, server, '/app', region);
    await page.locator('#btn-account').press('ArrowDown');
    const menu = page.getByRole('menu', {name: 'Account', exact: true});
    await expect(menu.getByRole('menuitem', {name: 'Loading avatar…'})).toBeFocused();
    const link = menu.getByRole('menuitem', {name: 'Ideas', exact: true});
    if (move) {
      await page.keyboard.press('End');
      await expect(link).toBeFocused();
    }
    release();
    const avatar = menu.getByRole('menuitemradio', {name: 'Lantern', exact: true});
    await expect(avatar).toBeVisible();
    await expect(move ? link : avatar).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#btn-account')).toBeFocused();
  } finally { release(); await server.close(); }
});

test('choosing an avatar saves the avatar alone, keeps the keyboard in the menu and survives a reload',async({page})=>{
  const server=await serveUX();
  try{
    await enterUX(page,server,'/app',region);
    await expect(page.locator('#node-name')).toBeVisible();
    await expectAvatar(page.locator('#btn-account'),'lantern');
    // The Identity page publishes a bio after this tab read the profile.
    const saved=await fetch(server.url+'/profile/save',{method:'POST',headers:{'X-Beta-Key':key,'Content-Type':'application/json'},
      body:JSON.stringify({bio:'Walks the cold places.',goals:'Open every seal.',avatar:'lantern',published:true,seed:382})});
    expect(saved.ok).toBe(true);
    const sent=[];page.on('request',r=>{if(r.method()==='POST' && new URL(r.url()).pathname.startsWith('/profile'))sent.push([new URL(r.url()).pathname,r.postDataJSON()]);});
    const menu=await openAccount(page);
    await page.keyboard.press('ArrowRight');
    await expect(menu.getByRole('menuitemradio',{name:'Leaf',exact:true})).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu.getByRole('status')).toHaveText('Avatar saved.');
    await expect(menu.getByRole('menuitemradio',{name:'Leaf',exact:true})).toHaveAttribute('aria-checked','true');
    await expect(menu.getByRole('menuitemradio',{name:'Leaf',exact:true})).toBeFocused();
    await expectAvatar(page.locator('#btn-account'),'leaf');
    expect(sent).toEqual([['/profile/avatar',{avatar:'leaf',seed:382}]]);
    expect(await profile(server)).toMatchObject({avatar:'leaf',bio:'Walks the cold places.',goals:'Open every seal.',published:true});
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(page.locator('#btn-account')).toBeFocused();
    await page.reload();
    await expectAvatar(page.locator('#btn-account'),'leaf');

    // A refused save says so in the menu, leaves the avatar as it was, and Escape still closes.
    await page.route('**/profile/avatar',r=>r.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'Choose an available avatar.'})}));
    const again=await openAccount(page);
    await page.keyboard.press('ArrowRight');await page.keyboard.press('Enter');
    await expect(again.getByRole('status')).toHaveText('Choose an available avatar.');
    await expect(again.getByRole('menuitemradio',{name:'Star',exact:true})).toBeFocused();
    await expectAvatar(page.locator('#btn-account'),'leaf');
    expect((await profile(server)).avatar).toBe('leaf');
    await page.keyboard.press('Escape');
    await expect(again).toHaveCount(0);
  }finally{await server.close();}
});

test('a profile read that failed is asked again when the menu opens',async({page})=>{
  const server=await serveUX();
  try{
    let reads=0;
    await page.route('**/profile?*',r=>++reads===1 ? r.fulfill({status:503,contentType:'application/json',body:'{"error":"busy"}'}) : r.continue());
    await enterUX(page,server,'/app',region);
    await expect(page.locator('#node-name')).toBeVisible();
    await expect.poll(()=>reads).toBe(1);
    await expect(page.locator('#btn-account')).toHaveText('U');
    // Opened from the keyboard, the read is asked again and the keyboard ends on the avatar shown.
    await page.locator('#btn-account').focus();await page.keyboard.press('ArrowDown');
    const menu=page.getByRole('menu',{name:'Account',exact:true});
    await expect(menu.getByRole('menuitemradio')).toHaveCount(16);
    expect(reads).toBe(2);
    await expectAvatar(page.locator('#btn-account'),'lantern');
    await expect(menu.getByRole('menuitemradio',{name:'Lantern',exact:true})).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(page.locator('#btn-account')).toBeFocused();

    // While the service stays down the menu says so and offers the read again.
    await page.unroute('**/profile?*');
    let down=true;
    await page.route('**/profile?*',r=>down ? r.fulfill({status:503,contentType:'application/json',body:'{"error":"busy"}'}) : r.continue());
    await page.reload();
    await expect(page.locator('#btn-account')).toHaveText('U');
    const closed=await openAccount(page);
    const retry=closed.getByRole('menuitem',{name:'Your avatar could not be loaded. Try again',exact:true});
    await expect(retry).toBeVisible();
    await expect(closed.getByRole('menuitemradio')).toHaveCount(0);
    await expect(retry).toBeFocused();
    down=false;
    await page.keyboard.press('Enter');
    await expect(closed.getByRole('menuitemradio')).toHaveCount(16);
    await expect(retry).toHaveCount(0);
    await expect(closed.getByRole('menuitemradio',{name:'Lantern',exact:true})).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(closed.getByRole('menuitemradio',{name:'Leaf',exact:true})).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(closed).toHaveCount(0);
  }finally{await server.close();}
});

// Every tab shares the stored invitation, so opening a second invitation in
// another tab changes it under the first tab, at any moment.
const SWITCHED='This browser is now using a different invitation. Reload this page before changing the avatar.';
for(const timing of ['before the world welcomed this tab','between a failed profile read and its retry','while the profile was being read','after the menu loaded','while the save was in flight']) test(`an avatar never reaches another account when the invitation changes ${timing}`,async({context,page})=>{
  const server=await startTwo();
  const of=async k=>(await (await fetch(server.url+'/profile',{headers:{'X-Beta-Key':k}})).json()).profile;
  const save=(k,bio)=>fetch(server.url+'/profile/save',{method:'POST',headers:{'X-Beta-Key':k,'Content-Type':'application/json'},body:JSON.stringify({bio,avatar:'lantern',published:false,seed:382})});
  try{
    for(const k of [key,otherKey])await acknowledgeCurrentStudy(server.url,k);
    await save(key,'Ada bio');await save(otherKey,'Bea bio');
    // The second tab: the same browser, so the same stored invitation.
    const second=await context.newPage();
    await second.goto(server.url+'/guide');
    const switchInvite=()=>second.evaluate(k=>localStorage.setItem('nw_beta_key',k),otherKey);
    let releaseWelcome=null,releaseRead=null,releaseSave=null,reads=0;
    const asked=[];page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/profile'))asked.push(r.headers()['x-beta-key']);});
    if(timing==='before the world welcomed this tab')await page.routeWebSocket(/\/ws\?/,socket=>{
      const peer=socket.connectToServer();const held=[];let open=false;
      releaseWelcome=()=>{open=true;for(const m of held)socket.send(m);};
      peer.onMessage(m=>{if(open)socket.send(m);else held.push(m);});
      socket.onMessage(m=>peer.send(m));
    });
    if(timing==='between a failed profile read and its retry')await page.route('**/profile?*',r=>++reads===1 ? r.fulfill({status:503,contentType:'application/json',body:'{"error":"busy"}'}) : r.continue());
    if(timing==='while the profile was being read')await page.route('**/profile?*',async r=>{await new Promise(done=>{releaseRead=done;});await r.continue();});
    if(timing==='while the save was in flight')await page.route('**/profile/avatar',async r=>{await new Promise(done=>{releaseSave=done;});await r.continue();});
    await page.addInitScript(({key,node})=>{
      if(sessionStorage.getItem('entered'))return;sessionStorage.setItem('entered','1');
      localStorage.setItem('nw_beta_key',key);localStorage.setItem('nw_seen_intro','1');localStorage.setItem('nw_player_name','Ada');localStorage.setItem('nw_last_node',node);
    },{key,node:region});
    await page.goto(server.url+'/app');
    await expect(page.locator('#node-name')).toBeVisible();
    const account=page.locator('#btn-account');
    if(timing==='before the world welcomed this tab'){
      await expect.poll(()=>!!releaseWelcome).toBe(true);
      await switchInvite();releaseWelcome();
      await expect(page.getByText('● Connected to the shared world')).toBeVisible();
    }
    if(timing==='between a failed profile read and its retry'){
      await expect.poll(()=>reads).toBe(1);
      await switchInvite();
    }
    if(timing==='while the profile was being read'){
      await expect.poll(()=>!!releaseRead).toBe(true);
      await switchInvite();releaseRead();
    }
    const late=['after the menu loaded','while the save was in flight'].includes(timing);
    if(late)await expectAvatar(account,'lantern');
    if(timing==='after the menu loaded')await switchInvite();
    const menu=await openAccount(page);
    await expect(menu.locator('.account-who')).toContainText('Ada');
    if(!late){
      // Nothing of the other account is read or shown, and there is no avatar to choose.
      await expect(menu.getByRole('status')).toHaveText(SWITCHED);
      await expect(menu.getByRole('menuitemradio')).toHaveCount(0);
      await expect(menu.getByRole('menuitem',{name:/could not be loaded/})).toHaveCount(0);
      await expect(account).toHaveText('A');
      expect(await of(key)).toMatchObject({name:'Ada',avatar:'lantern',bio:'Ada bio'});
    }else{
      await menu.getByRole('menuitemradio',{name:'River',exact:true}).click();
      if(timing==='while the save was in flight'){
        // The save was already on its way under Ada's invitation: it lands on Ada.
        await expect.poll(()=>!!releaseSave).toBe(true);
        await switchInvite();releaseSave();
        await expect(menu.getByRole('status')).toHaveText('Avatar saved.');
        expect(await of(key)).toMatchObject({name:'Ada',avatar:'river',bio:'Ada bio'});
      }else{
        await expect(menu.getByRole('status')).toHaveText(SWITCHED);
        await expectAvatar(account,'lantern');
        expect(await of(key)).toMatchObject({name:'Ada',avatar:'lantern',bio:'Ada bio'});
      }
    }
    expect(await of(otherKey)).toMatchObject({name:'Bea',avatar:'lantern',bio:'Bea bio'});
    // This tab never asked for a profile under the other invitation.
    expect(asked.filter(k=>k!==key)).toEqual([]);
  }finally{await server.close();}
});

test('Identity and Journal open separate pages, including from old profile links',async({page})=>{
  const server=await serveUX();
  try{
    await page.setViewportSize({width:320,height:740});
    await enterUX(page,server,'/app',region);
    const menu=await openAccount(page);
    let journalReads=0;
    page.on('request',r=>{if(new URL(r.url()).pathname==='/journal/data')journalReads++;});
    await menu.getByRole('menuitem',{name:/^Identity/}).click();
    await expect(page).toHaveURL(server.url+'/identity');
    await expect(page).toHaveTitle('Identity · Enfolded');
    await expect(page.getByRole('heading',{name:'Your public identity',exact:true})).toBeInViewport();
    await expect(page.locator('#profile-name')).toHaveText('UX traveler');
    await expect(page.getByLabel('Bio',{exact:true})).toBeVisible();
    await expect(page.locator('#journal, #notes')).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.goto(server.url+'/journal?seed=382&node='+encodeURIComponent(region)+'#identity');
    await expect(page).toHaveURL(server.url+'/identity');
    await page.reload();
    await expect(page.locator('#profile-name')).toHaveText('UX traveler');
    expect(journalReads).toBe(0);
    await page.getByRole('link',{name:'Journal',exact:true}).click();
    await expect(page).toHaveTitle('Your journal · Enfolded');
    await expect(page.getByLabel('Question or observation')).toBeVisible();
    await expect(page.locator('#profile-form')).toHaveCount(0);
    expect(journalReads).toBe(1);
    await page.getByRole('link',{name:'Back to world'}).click();
    await expect(page.locator('#node-name')).toHaveAttribute('title',region);
  }finally{await server.close();}
});

test('Privacy shows the current recording terms, deletion contact and notice on a phone',async({page})=>{
  const server=await serveUX();
  try{
    await page.setViewportSize({width:320,height:740});
    await enterUX(page,server,'/',region);
    const menu=await openAccount(page);
    await menu.getByRole('menuitem',{name:'Privacy & recording'}).click();
    await expect(page).toHaveTitle('Privacy & recording · Enfolded');
    await expect(page.locator('#chat-recording-terms')).toContainText('private log that only operators can read');
    await expect(page.locator('#chat-recording-terms')).toContainText('Where to ask for deletion: Test facilitator.');
    await expect(page.locator('#report-terms')).toContainText('kept for 1 day');
    await page.getByText('Full participation notice',{exact:true}).click();
    await expect(page.locator('[data-participation-notice]')).toContainText('No remote model receives synthetic fixture data.');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.reload();
    await expect(page.locator('#chat-recording-terms')).toContainText('until you ask for deletion');
    await page.getByRole('link',{name:'Back to world'}).click();
    await expect(page.locator('#node-name')).toHaveAttribute('title',region);
  }finally{await server.close();}
});

test('on a phone the corner has its own row above the picture and the map toolbar, and a tap starts the score',async({browser})=>{
  const server=await serveUX();
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const page=await context.newPage();
  try{
    // The shared fixture enters muted; this player has made no sound choice.
    await page.addInitScript(()=>{Storage.prototype.setItem=new Proxy(Storage.prototype.setItem,{apply:(set,store,args)=>args[0]==='nw_sound_muted' && !window.__entered ? undefined : Reflect.apply(set,store,args)});});
    await enterUX(page,server,'/app',region);
    await expect(page.locator('#node-name')).toBeVisible();
    await page.evaluate(()=>{window.__entered=true;});
    const corner=page.getByRole('group',{name:'Sound and account',exact:true});
    const box=await corner.boundingBox(),art=await page.locator('.scene-art').boundingBox();
    expect(box.y+box.height).toBeLessThanOrEqual(art.y);
    expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    for(const control of await corner.locator('button').all()){const b=await control.boundingBox();expect(Math.min(b.width,b.height)).toBeGreaterThanOrEqual(44);}
    await page.locator('#node-name').tap();
    await expect.poll(()=>page.evaluate(()=>window._nwAmbience?.enabled && window._nwAmbience.ctx.state)).toBe('running');
    const menu=await openAccount(page);
    const m=await menu.boundingBox();
    expect(m.x).toBeGreaterThanOrEqual(0);expect(m.x+m.width).toBeLessThanOrEqual(390);
    await page.keyboard.press('Escape');
    // The map's own toolbar stays clear of the corner.
    await page.locator('enfolded-navigation').getByRole('button',{name:'World map',exact:true}).tap();
    const find=await page.getByRole('button',{name:'Find me',exact:true}).boundingBox();
    expect(find.y).toBeGreaterThanOrEqual(box.y+box.height);
  }finally{await context.close();await server.close();}
});
