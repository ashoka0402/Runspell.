import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import { startRecording, recordingToNodes } from '../src/recording/recorder.js';
import { browserAdapters } from '../src/runtime/browser.js';
import { PrivateArtifactStore } from '../src/runtime/artifacts.js';

test('GHOST records real Chrome interactions without values and replays reviewed read-only result twice', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const root = await mkdtemp(join(tmpdir(), 'runspell-recording-'));
  try {
    const page = await browser.newPage();
    const url = 'https://controlled.example/invoice';
    let navigations = 0;
    await page.route('https://controlled.example/**', route => {
      navigations++;
      return route.fulfill({ contentType: 'text/html', body: '<title>Controlled recorder test</title><input id="search"><input id="password" type="password"><input id="mfa" autocomplete="one-time-code"><button id="show" onclick="document.querySelector(\'#result\').hidden=false">Show invoice</button><p id="result" hidden>TEST-INV-42</p>' });
    });
    await page.goto(url);
    const policy = { workspaceId: 'test', actorWorkspaceId: 'test', managedSession: true, consent: true, allowedUrls: [url] };
    await assert.rejects(startRecording(page, { ...policy, consent: false }), /NOT_AUTHORIZED/);
    await assert.rejects(startRecording(page, { ...policy, actorWorkspaceId: 'other' }), /NOT_AUTHORIZED/);
    const recorder = await startRecording(page, policy);
    await page.locator('#search').fill('PRIVATE CUSTOMER NAME');
    await page.locator('#search').fill('UPDATED PRIVATE NAME');
    await page.locator('#password').fill('super-secret-password');
    await page.locator('#mfa').fill('123456');
    await page.locator('#show').click();
    for (let attempt = 0; attempt < 100 && recorder.snapshot().actions.length < 3; attempt++) await delay(10);
    const recording = await recorder.stop();
    assert.deepEqual(recording.actions, [ { kind: 'navigate', url }, { kind: 'fill', selector: '#search' }, { kind: 'click', selector: '#show' } ]);
    const raw = JSON.stringify(recording);
    for (const secret of ['PRIVATE', 'super-secret', '123456', '#password', '#mfa']) assert.ok(!raw.includes(secret));
    const graph = recordingToNodes(recording);
    assert.equal(graph.nodes.length, 3);
    assert.ok(graph.warnings.some(warning => warning.includes('expected result selector')));
    const click = graph.nodes.find(node => node.actionType === 'browser.click')!;
    click.config.expectedSelector = '#result'; // Explicit review supplies the outcome assertion.
    const extraction = { id: 'extract', label: 'Read visible invoice', actionType: 'browser.extract', actionVersion: 1 as const, config: { fields: { invoiceId: '#result' } }, inputs: {} };
    const adapters = browserAdapters(page, 'test', new PrivateArtifactStore(root), ['https://controlled.example']);
    for (let replay = 0; replay < 2; replay++) {
      await page.goto(url); // Real navigation to an intercepted, explicitly controlled browser fixture.
      await adapters['browser.click']!(click, {}, 'reviewed-test', AbortSignal.timeout(5000));
      const result = await adapters['browser.extract']!(extraction, {}, 'reviewed-test', AbortSignal.timeout(5000));
      assert.deepEqual(result, { data: { invoiceId: 'TEST-INV-42' }, url });
    }
    assert.equal(navigations, 3);
    await page.locator('#search').fill('after stop');
    assert.deepEqual(recorder.snapshot().actions, recording.actions);
  } finally { await browser.close(); await rm(root, { recursive: true, force: true }); }
});
