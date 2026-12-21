import { expect, test } from '@playwright/test';
import { disclose } from './disclosures.js';
import { acknowledgeCurrentStudy } from './study-fixture.js';
import { key, serveUX } from './ux-fixture.js';

test('a returning invitation and live name changes keep one connection and truthful older chat', async ({page}) => {
  const server = await serveUX();
  const place = 'Emberlit Orchard Terraces';
  let send, viewer;
  let connections = 0;
  try {
    await page.routeWebSocket(/\/ws\?/, socket => {
      connections++;
      send = frame => socket.send(JSON.stringify(frame));
      const peer = socket.connectToServer();
      peer.onMessage(payload => {
        const frame = JSON.parse(payload);
        if (frame.type === 'welcome') {
          viewer = frame.participant_id;
          frame.blocks.push({id: 'hidden', name: 'Hidden'});
        }
        send(frame);
      });
    });
    await acknowledgeCurrentStudy(server.url, key);
    await page.addInitScript(({key, place}) => {
      localStorage.setItem('nw_beta_key', key);
      localStorage.setItem('nw_seen_intro', '1');
      localStorage.setItem('nw_player_name', 'Former name');
      localStorage.setItem('nw_last_node', place);
      localStorage.setItem('nw_view_depth', '11');
      localStorage.setItem('nw_sound_muted', '1');
    }, {key, place});
    await page.goto(server.url + '/app?key=' + key + '&name=Original');
    await expect(page.locator('#node-name')).toHaveAttribute('title', place, {timeout: 15_000});
    const account = page.locator('#btn-account');
    await expect(account).toHaveAccessibleName('Account menu for UX traveler');
    const savedName = () => page.evaluate(() => localStorage.getItem('nw_player_name'));
    expect(await savedName()).toBe('UX traveler');
    await disclose(page, 'Travelers & chat');
    const roster = page.getByRole('group', {name: 'Travelers', exact: true});
    const rename = (participant_id, name) => send({type: 'player_renamed', participant_id, name});
    // Two sessions for one participant and a different traveler with the
    // same display name. Neither the label nor the session identifies them.
    for (const [session_id, participant_id] of [['one', 'a'], ['two', 'a'], ['three', 'b']]) {
      send({type: 'player_join', session_id, participant_id, name: 'Rowan', node: place});
    }
    send({type: 'chat', participant_id: 'a', name: 'Rowan', text: 'Hello from here.'});
    await expect(roster.locator('.traveler').filter({hasText: 'Rowan'})).toHaveCount(2);
    rename('a', 'Aspen');
    rename('hidden', 'Still hidden');
    rename('offline', 'Not here');
    rename(viewer, 'Juniper');
    await expect(account).toHaveAccessibleName('Account menu for Juniper');
    expect(await savedName()).toBe('Juniper');
    await expect(roster.locator('.traveler').filter({hasText: 'Rowan'})).toHaveCount(1);
    await expect(roster).not.toContainText(/Still hidden|Not here/);
    await expect(roster.locator('.traveler').filter({hasText: 'Aspen'})).toContainText('Here');
    send({type: 'player_leave', session_id: 'one'});
    send({type: 'chat', participant_id: 'a', name: 'Aspen', text: 'Still here.'});
    const chat = page.getByRole('log', {name: 'Recent chat'});
    await expect(chat).toContainText('Aspen: Still here.');
    await expect(chat).toContainText('Rowan: Hello from here.');
    await expect(roster.locator('.traveler').filter({hasText: 'Aspen'})).toHaveCount(1);

    // This socket is still alive after another tab opens a new invitation.
    await page.evaluate(() => {
      localStorage.setItem('nw_beta_key', 'another-invitation');
      localStorage.setItem('nw_player_name', 'Other viewer');
    });
    rename(viewer, 'Larch');
    rename('b', 'Cedar');
    await expect(roster).toContainText('Cedar');
    expect(await savedName()).toBe('Other viewer');
    expect(connections).toBe(1);
  } finally {
    await page.goto('about:blank').catch(() => {});
    await server.close();
  }
});
