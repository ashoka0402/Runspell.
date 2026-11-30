import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { nodeHasExternalWrite } from '../../shared/index.js';
import { localLiveBlockers } from '../src/local-runtime-config.js';

test('the local API dispatch gate requires a development worker configuration and never reports secret values', () => {
  const config = {
    RUNSPELL_ENABLE_LIVE: 'true', RUNSPELL_FREE_ALLOWANCE_VERIFIED: 'true', RUNSPELL_NETWORK_POLICY_VERIFIED: 'true',
    RUNSPELL_MOCK_DATABASE_URL: 'postgresql://example.test/test', TRIGGER_PROJECT_REF: 'proj_test',
    TRIGGER_SECRET_KEY: 'tr_dev_sk_synthetic', RUNSPELL_CREDENTIAL_KEY: Buffer.alloc(32, 1).toString('base64'),
  };
  assert.deepEqual(localLiveBlockers(config), []);
  assert.deepEqual(localLiveBlockers({ ...config, TRIGGER_SECRET_KEY: 'tr_prod_sk_synthetic', TRIGGER_API_URL: 'https://example.test' }), [
    'TRIGGER_SECRET_KEY (development key)', 'TRIGGER_API_URL (expected https://api.trigger.dev)',
  ]);
  assert.deepEqual(localLiveBlockers({ ...config, RUNSPELL_FREE_ALLOWANCE_VERIFIED: 'false', RUNSPELL_CREDENTIAL_KEY: 'invalid' }), [
    'RUNSPELL_FREE_ALLOWANCE_VERIFIED', 'RUNSPELL_CREDENTIAL_KEY (invalid format)',
  ]);
});

test('read-only HTTP classification validates config before exempting GET', () => {
  assert.equal(nodeHasExternalWrite({ actionType: 'http.request', config: { url: 'https://example.com', method: 'GET', timeoutMs: 1000 } }), false);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(nodeHasExternalWrite({ actionType: 'http.request', config: { url: 'https://example.com', method, timeoutMs: 1000 } }), true);
  assert.throws(() => nodeHasExternalWrite({ actionType: 'http.request', config: { method: 'GET' } }));
  assert.throws(() => nodeHasExternalWrite({ actionType: 'unregistered.read', config: { method: 'GET' } }));
  assert.equal(nodeHasExternalWrite({ actionType: 'browser.click', config: {} }), true);
});

test('backup rehearsal rejects remote, production-named and non-PostgreSQL targets before connecting', () => {
  const script = fileURLToPath(new URL('../scripts/backup-local.mjs', import.meta.url));
  for (const value of ['postgresql://example.com/runspell_test', 'postgresql://localhost/runspell_test', 'postgresql://127.0.0.1/production', 'https://127.0.0.1/runspell_test']) {
    const result = spawnSync(process.execPath, [script, '--verify'], {
      env: { ...process.env, RUNSPELL_BACKUP_DATABASE_URL: value }, encoding: 'utf8', timeout: 10000, windowsHide: true,
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /authorized loopback runspell_ database/);
    assert.ok(!result.stdout.includes('Private backup saved'));
  }
});

test('operations alert checks emit a bounded alert without printing the credential', async () => {
  const workspace = '00000000-0000-4000-8000-000000000001';
  const token = 'test-only-operations-token';
  const server = createServer((request, response) => {
    if (request.url !== `/api/v1/workspaces/${workspace}/operations/health` || request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(401).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ alerts: [{ kind: 'unknown', count: 1 }] }));
  });
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const script = fileURLToPath(new URL('../scripts/check-alerts.mjs', import.meta.url));
    await assert.rejects(promisify(execFile)(process.execPath, [script, workspace], {
      env: { ...process.env, RUNSPELL_SOAK_URL: `http://127.0.0.1:${address.port}/api/v1/me`, RUNSPELL_SOAK_TOKEN: token },
      timeout: 8000, windowsHide: true,
    }), (error: { code?: number; stderr?: string }) => {
      assert.equal(error.code, 1);
      assert.deepEqual(JSON.parse(error.stderr ?? ''), { event: 'runspell.operation_alert', workspace, kind: 'unknown', count: 1 });
      return true;
    });
  } finally {
    server.close();
    await once(server, 'close');
  }
});
