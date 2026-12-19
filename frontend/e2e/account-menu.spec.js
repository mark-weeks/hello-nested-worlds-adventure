// The page corner on the living scene and the world map: mute, volume and the
// avatar button whose menu holds the player's own things.
import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {serveUX,enterUX,key} from './ux-fixture.js';
import {openAccount} from './disclosures.js';
const samples=JSON.parse(await readFile(new URL('./fixtures/visual-language.json',import.meta.url),'utf8'));
const region=samples[0].before.name;
const profile=async server=>(await (await fetch(server.url+'/profile',{headers:{'X-Beta-Key':key}})).json()).profile;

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
    await expect(account).toHaveText('🏮');

    const menu=await openAccount(page);
    await expect(menu.locator('.account-who')).toContainText('UX traveler');
    await expect(menu.getByRole('menuitemradio')).toHaveCount(4);
    await expect(menu.getByRole('menuitemradio',{name:'Lantern',exact:true})).toBeFocused();
    const links=menu.getByRole('menuitem');
    await expect(links).toHaveText([/^Identity/,'Journal',"Player's Guide ↗",'Ideas']);
    await expect(links.nth(0)).toHaveAttribute('href',/^\/journal\?seed=382&node=.+#identity$/);
    await expect(links.nth(1)).toHaveAttribute('href',/^\/journal\?seed=382&node=[^#]+$/);
    await expect(links.nth(2)).toHaveAttribute('href','/guide');
    await expect(links.nth(3)).toHaveAttribute('href','/ideas');

    // Each of these now has one home: none is left in the right panel.
    const panel=page.locator('.world-panel');
    await expect(panel.getByText('Sound & help',{exact:true})).toHaveCount(0);
    await expect(panel.getByRole('link')).toHaveCount(0);
    await expect(panel.getByRole('slider')).toHaveCount(0);
    await expect(panel.locator('summary').filter({hasText:/^(Conditions here|History|Travelers & chat)$/})).toHaveCount(3);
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

test('choosing an avatar saves it to the profile, keeps the rest of the profile and survives a reload',async({page})=>{
  const server=await serveUX();
  try{
    await enterUX(page,server,'/app',region);
    await expect(page.locator('#node-name')).toBeVisible();
    // The Journal page wrote a bio after this tab read the profile.
    const saved=await fetch(server.url+'/profile/save',{method:'POST',headers:{'X-Beta-Key':key,'Content-Type':'application/json'},
      body:JSON.stringify({bio:'Walks the cold places.',goals:'Open every seal.',avatar:'lantern',published:false,seed:382})});
    expect(saved.ok).toBe(true);
    const menu=await openAccount(page);
    await menu.getByRole('menuitemradio',{name:'River',exact:true}).click();
    await expect(menu.getByRole('status')).toHaveText('Avatar saved.');
    await expect(menu.getByRole('menuitemradio',{name:'River',exact:true})).toHaveAttribute('aria-checked','true');
    await expect(page.locator('#btn-account')).toHaveText('≋');
    expect(await profile(server)).toMatchObject({avatar:'river',bio:'Walks the cold places.',goals:'Open every seal.',published:false});
    await page.reload();
    await expect(page.locator('#btn-account')).toHaveText('≋');

    // A refused save says so in the menu and leaves the avatar as it was.
    await page.route('**/profile/save*',r=>r.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'Choose an available avatar and profile visibility.'})}));
    const again=await openAccount(page);
    await again.getByRole('menuitemradio',{name:'Star',exact:true}).click();
    await expect(again.getByRole('status')).toHaveText('Choose an available avatar and profile visibility.');
    await expect(page.locator('#btn-account')).toHaveText('≋');
    expect((await profile(server)).avatar).toBe('river');
  }finally{await server.close();}
});

test('Identity opens the public profile on the Journal page',async({page})=>{
  const server=await serveUX();
  try{
    await page.setViewportSize({width:1280,height:700});
    await enterUX(page,server,'/app',region);
    const menu=await openAccount(page);
    await menu.getByRole('menuitem',{name:/^Identity/}).click();
    await expect(page).toHaveURL(url=>url.pathname==='/journal' && url.hash==='#identity');
    await expect(page.getByRole('heading',{name:'Your public identity',exact:true})).toBeInViewport();
  }finally{await server.close();}
});

test('on a phone the corner has its own row above the picture and the map toolbar, and a tap starts the score',async({browser})=>{
  const server=await serveUX();
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const page=await context.newPage();
  try{
    await enterUX(page,server,'/app',region);
    await expect(page.locator('#node-name')).toBeVisible();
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
