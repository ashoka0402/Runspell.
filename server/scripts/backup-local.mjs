import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

// Local rehearsal only. Never restores over an existing database.
const source = new URL(process.env.RUNSPELL_BACKUP_DATABASE_URL ?? 'postgresql://invalid');
if (source.protocol !== 'postgresql:' || source.hostname !== '127.0.0.1' || !source.pathname.startsWith('/runspell_')) {
  throw new Error('Set RUNSPELL_BACKUP_DATABASE_URL to an authorized loopback runspell_ database.');
}
const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith('PG')));
const env = { ...inherited, PGHOST: source.hostname, PGPORT: source.port || '5432', PGUSER: decodeURIComponent(source.username), PGPASSWORD: decodeURIComponent(source.password), PGDATABASE: decodeURIComponent(source.pathname.slice(1)) };
const run = (command, args, database = env.PGDATABASE) => {
  const result = spawnSync(command, args, { env: { ...env, PGDATABASE: database }, encoding: 'utf8', timeout: 120000, windowsHide: true });
  if (result.error || result.status !== 0) throw new Error(`${command} failed; inspect database permissions and tool availability. No credentials are logged.`);
  return result.stdout.trim();
};
const directory = resolve('.runtime/backups');
mkdirSync(directory, { recursive: true, mode: 0o700 });
const file = resolve(directory, `${Date.now()}-${randomUUID()}.dump`);
run('pg_dump', ['-Fc', '--no-password', '-f', file]);
if (!statSync(file).size) throw new Error('Backup is empty.');
console.log(`Private backup saved: ${file}`);
if (process.argv.includes('--verify')) {
  const scratch = `runspell_restore_${randomUUID().replaceAll('-', '')}`;
  const count = ['-X', '-w', '-At', '-v', 'ON_ERROR_STOP=1', '-c', 'SELECT count(*) FROM runspell.workflows'];
  const expected = run('psql', count);
  run('createdb', ['--no-password', scratch]);
  try {
    run('pg_restore', ['--exit-on-error', '--no-owner', '--no-privileges', '-d', scratch, file], scratch);
    if (run('psql', count, scratch) !== expected) throw new Error('Restored workflow count differs; run rehearsal against a quiescent database.');
    console.log('Restore rehearsal passed in an isolated scratch database. Role/policy and application smoke checks remain separate release gates.');
  } finally {
    run('dropdb', ['--no-password', scratch]);
  }
}
