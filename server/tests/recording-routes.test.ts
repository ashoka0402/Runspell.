import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import type { PoolClient } from 'pg';
import { registerRecordingRoutes } from '../src/recording/routes.js';

test('recording routes fail closed without managed session provider and validate consent', async () => {
  const app = Fastify();
  let checks = 0;
  registerRecordingRoutes(app, { inWorkspace: async (_request, _workspace, write, work) => {
    assert.equal(write, true); checks++;
    return work({ query: async () => ({ rowCount: 1 }) } as unknown as PoolClient, 'actor');
  } });
  const wid = '11111111-1111-4111-8111-111111111111';
  const connectionId = '22222222-2222-4222-8222-222222222222';
  const url = `/api/v1/workspaces/${wid}/recordings`;
  try {
    const missingConsent = await app.inject({ method: 'POST', url, payload: { connectionId, consent: false } });
    assert.equal(missingConsent.statusCode, 422);
    const arbitraryBrowser = await app.inject({ method: 'POST', url, payload: { connectionId, consent: true, cdpUrl: 'wss://attacker.example' } });
    assert.equal(arbitraryBrowser.statusCode, 422);
    const disabled = await app.inject({ method: 'POST', url, payload: { connectionId, consent: true } });
    assert.equal(disabled.statusCode, 503);
    assert.equal(disabled.json().code, 'RECORDING_SESSION_PROVIDER_NOT_CONFIGURED');
    assert.equal(checks, 1);
    const missing = await app.inject({ method: 'POST', url: `${url}/${connectionId}/convert`, payload: {} });
    assert.equal(missing.statusCode, 404);
  } finally { await app.close(); }
});
