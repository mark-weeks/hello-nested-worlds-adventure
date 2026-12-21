import {expect, test} from '@playwright/test';
import {disclose} from './disclosures.js';
import {enterUX, serveUX} from './ux-fixture.js';

const orchard = 'Emberlit Orchard Terraces';
const placeLine = 'The last frost left a silver seam in my bark.';
const agentLine = 'I mend the orchard paths after the rain.';
const delayedQuestion = 'How did the path look yesterday?';
const agentEndpoint = url => url.pathname === '/agent/voice';

for (const entry of ['/']) {
  test(`${entry} identifies generated place and agent replies until the next exchange`, async ({page}) => {
    const server = await serveUX();
    let releaseEarlierReply;
    const earlierReply = new Promise(resolve => { releaseEarlierReply = resolve; });
    try {
      await page.route(url => url.pathname === '/history' && url.searchParams.get('node_name') === orchard,
        route => route.fulfill({json: {mutations: [
          {type: 'AGENT_VISIT', data: {agent: 'Tessera', persona: 'tender'}},
        ]}}));
      await page.route(url => url.pathname === '/speak', route =>
        route.fulfill({json: {response: placeLine, ai: true}}));
      await page.route(agentEndpoint, async route => {
        const {message} = route.request().postDataJSON();
        if (message === 'Are you human?') return route.continue();
        if (message === delayedQuestion) await earlierReply;
        return route.fulfill({json: {agent: 'Tessera', persona: 'tender', node: orchard, response: agentLine, ai: true}});
      });

      await enterUX(page, server, entry, orchard);
      await expect(page.locator('#node-name')).toHaveText('Emberlit Orchard Terraces');
      const panel = page.getByRole('region', {name: 'Interact here'});
      const response = panel.getByRole('status');
      const disclosure = response.getByText('AI-generated reply', {exact: true});
      const message = panel.getByLabel(/^Message to /);

      await message.fill('What do you remember?');
      await panel.getByRole('button', {name: 'Speak to this place', exact: true}).click();
      await expect(response.getByText(placeLine, {exact: true})).toBeVisible();
      await expect(disclosure).toBeVisible();

      const targetAgent = panel.getByRole('button', {name: 'Tessera · tender'});
      // The scene folds its addressees behind Change; the explorer lists them.
      const address = async target => {
        await panel.getByRole('button', {name: 'Change who you are speaking to', exact: true}).click();
        await target.click();
      };
      await address(targetAgent);
      await expect(response).toHaveCount(0);
      const speakToAgent = panel.getByRole('button', {name: 'Speak to Tessera'});
      await message.fill('What brought you here?');
      await speakToAgent.click();
      await expect(response.getByText(agentLine, {exact: true})).toBeVisible();
      await expect(disclosure).toBeVisible();

      // A pending reply still belongs to this agent after changing addressees.
      // The next question can be drafted while waiting.
      await message.fill(delayedQuestion);
      await Promise.all([
        page.waitForRequest(request => agentEndpoint(new URL(request.url()))),
        speakToAgent.click(),
      ]);
      await expect(response).toHaveText('…');
      await expect(disclosure).toBeHidden();
      await address(panel.getByRole('button', {name: 'This place', exact: true}));
      await expect(response).toHaveCount(0);
      await address(targetAgent);
      await expect(response).toHaveText('…');
      await message.fill('Are you human?');
      await expect(panel.getByRole('button', {name: '…', exact: true})).toBeDisabled();
      releaseEarlierReply();
      await expect(response.getByText(agentLine, {exact: true})).toBeVisible();
      await expect(disclosure).toBeVisible();
      await expect(message).toHaveValue('Are you human?');
      const [identityReply] = await Promise.all([
        page.waitForResponse(reply => agentEndpoint(new URL(reply.url()))),
        speakToAgent.click(),
      ]);
      const identity = await identityReply.json();
      expect(identity).toMatchObject({agent: 'Tessera', response: expect.stringContaining('an AI'), ai: false});
      await expect(response).toHaveText(identity.response);
      await expect(disclosure).toBeHidden();

      // The earlier generated answer keeps its label, separate from this authored one.
      await expect(panel.locator('.speech-turn').filter({hasText: delayedQuestion})).toContainText('AI-generated reply');

      await panel.getByRole('button', {name: 'Act', exact: true}).click();
      await disclose(page, 'Describe an intention');
      await expect(panel.getByText(/AI can interpret other wording when enabled\./)).toBeVisible();
    } finally {
      releaseEarlierReply();
      await page.unrouteAll({behavior: 'wait'});
      await server.close();
    }
  });
}

test('/ a late failed reply does not put its line back for a different addressee', async ({page}) => {
  const server = await serveUX();
  let fail;
  const failed = new Promise(resolve => { fail = resolve; });
  try {
    await page.route(url => url.pathname === '/history' && url.searchParams.get('node_name') === orchard,
      route => route.fulfill({json: {mutations: [{type: 'AGENT_VISIT', data: {agent: 'Tessera', persona: 'tender'}}]}}));
    await page.route(url => url.pathname === '/speak', route => route.fulfill({json: {response: placeLine, ai: true}}));
    await page.route(agentEndpoint, async route => { await failed; await route.fulfill({status: 503, json: {error: 'unavailable'}}); });
    await enterUX(page, server, '/', orchard);
    const panel = page.getByRole('region', {name: 'Interact here'});
    const response = panel.getByRole('status');
    const box = panel.getByLabel(/^Message to /);
    await panel.getByRole('button', {name: 'Change who you are speaking to', exact: true}).click();
    await panel.getByRole('button', {name: 'Tessera · tender'}).click();
    await expect(box).toHaveAccessibleName('Message to Tessera');
    await box.fill('A question for the traveler only.');
    const [pending] = await Promise.all([
      page.waitForRequest(request => agentEndpoint(new URL(request.url()))),
      panel.getByRole('button', {name: 'Speak to Tessera'}).click(),
    ]);
    // The sent line leaves the box and stays readable above the reply.
    await expect(box).toHaveValue('');
    await expect(panel.locator('#speak-said')).toHaveText('You: A question for the traveler only.');
    await panel.getByRole('button', {name: 'Change who you are speaking to', exact: true}).click();
    await panel.getByRole('button', {name: 'This place', exact: true}).click();
    await expect(box).toHaveAccessibleName('Message to this place');
    await box.fill('What do you remember?');
    await panel.getByRole('button', {name: 'Speak to this place', exact: true}).click();
    await expect(response.getByText(placeLine, {exact: true})).toBeVisible();
    await expect(box).toHaveValue('');
    fail();
    const late = await pending.response();
    if (late) await late.finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(box).toHaveValue('');
    await expect(response.getByText(placeLine, {exact: true})).toBeVisible();
  } finally {
    fail();
    await page.unrouteAll({behavior: 'wait'}).catch(() => {});
    await server.close();
  }
});
