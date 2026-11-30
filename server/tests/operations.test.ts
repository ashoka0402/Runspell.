import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { nodeHasExternalWrite } from '../../shared/index.js';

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
