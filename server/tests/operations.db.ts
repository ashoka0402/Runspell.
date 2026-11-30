import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

test('local backup restores actual PostgreSQL data into a scratch database and preserves source', async () => {
  const port = process.env.RUNSPELL_TEST_PG_PORT;
  assert.ok(port, 'Run through npm run test:db against its disposable cluster.');
  const settings = { host: '127.0.0.1', port: Number(port), user: 'runspell_test_admin' };
  const admin = new pg.Pool({ ...settings, database: 'postgres' });
  const name = `runspell_backup_${randomUUID().replaceAll('-', '')}`;
  const directory = await mkdtemp(join(tmpdir(), 'runspell-backup-rehearsal-'));
  const source = new pg.Pool({ ...settings, database: name });
  const inspectionName = `runspell_inspect_${randomUUID().replaceAll('-', '')}`;
  const inspection = new pg.Pool({ ...settings, database: inspectionName });
  let created = false;
  let inspectionCreated = false;
  try {
    await admin.query(`CREATE DATABASE ${name}`); created = true;
    await source.query('CREATE SCHEMA runspell; CREATE TABLE runspell.workflows(id integer PRIMARY KEY, definition jsonb NOT NULL)');
    await source.query('INSERT INTO runspell.workflows VALUES($1,$2),($3,$4)', [1, { name: 'Synthetic invoice', draft: { threshold: 50000 } }, 2, { name: 'Synthetic PR', draft: { readOnly: true } }]);
    await source.query(`ALTER TABLE runspell.workflows ENABLE ROW LEVEL SECURITY;
      CREATE POLICY fixture_visibility ON runspell.workflows TO runspell_runtime USING (id = 1);
      GRANT USAGE ON SCHEMA runspell TO runspell_runtime;
      GRANT SELECT ON runspell.workflows TO runspell_runtime;`);
    const before = (await admin.query("SELECT datname FROM pg_database WHERE datname LIKE 'runspell_restore_%' ORDER BY datname")).rows;
    const script = fileURLToPath(new URL('../scripts/backup-local.mjs', import.meta.url));
    const rehearsal = spawnSync(process.execPath, [script, '--verify'], {
      cwd: directory, env: { ...process.env, RUNSPELL_BACKUP_DATABASE_URL: `postgresql://runspell_test_admin@127.0.0.1:${port}/${name}` },
      encoding: 'utf8', timeout: 120000, windowsHide: true,
    });
    assert.equal(rehearsal.status, 0, rehearsal.stderr);
    assert.match(rehearsal.stdout, /Restore rehearsal passed in an isolated scratch database/);
    assert.match(rehearsal.stdout, /Compared workflow count, row policies and application grants/);
    const backups = await readdir(join(directory, '.runtime', 'backups'));
    assert.equal(backups.length, 1);
    assert.equal((await readFile(join(directory, '.runtime', 'backups', backups[0]!))).subarray(0, 5).toString(), 'PGDMP');
    const expectedRows = [
      { id: 1, definition: { name: 'Synthetic invoice', draft: { threshold: 50000 } } },
      { id: 2, definition: { name: 'Synthetic PR', draft: { readOnly: true } } },
    ];
    assert.deepEqual((await source.query('SELECT id,definition FROM runspell.workflows ORDER BY id')).rows, expectedRows);
    await admin.query(`CREATE DATABASE ${inspectionName}`); inspectionCreated = true;
    const restored = spawnSync('pg_restore', ['--exit-on-error', '--no-owner', '-w', '-h', '127.0.0.1', '-p', port, '-U', settings.user, '-d', inspectionName, join(directory, '.runtime', 'backups', backups[0]!)], {
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('PG'))), encoding: 'utf8', timeout: 120000, windowsHide: true,
    });
    assert.equal(restored.status, 0, restored.stderr);
    assert.deepEqual((await inspection.query('SELECT id,definition FROM runspell.workflows ORDER BY id')).rows, expectedRows);
    const client = await inspection.connect();
    try {
      await client.query('BEGIN; SET LOCAL ROLE runspell_runtime');
      assert.deepEqual((await client.query('SELECT id,definition FROM runspell.workflows ORDER BY id')).rows, expectedRows.slice(0, 1));
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
    assert.deepEqual((await admin.query("SELECT datname FROM pg_database WHERE datname LIKE 'runspell_restore_%' ORDER BY datname")).rows, before);
  } finally {
    await source.end();
    await inspection.end();
    if (inspectionCreated) await admin.query(`DROP DATABASE ${inspectionName}`);
    if (created) await admin.query(`DROP DATABASE ${name}`);
    await admin.end();
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep));
    await rm(directory, { recursive: true, force: true });
  }
});
