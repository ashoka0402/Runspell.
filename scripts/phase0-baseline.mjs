import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const root = fileURLToPath(new URL('../', import.meta.url));
const npm = 'npm';
const flags = new Set(process.argv.slice(2));
const knownFlags = new Set(['--include-db', '--include-browser']);
for (const flag of flags) {
  if (!knownFlags.has(flag)) throw new Error(`Unknown option: ${flag}`);
}

const checks = [
  { name: 'typecheck', command: npm, args: ['run', 'typecheck'] },
  { name: 'unit', command: npm, args: ['test'] },
  { name: 'frontend', command: npm, args: ['run', 'test:frontend'] },
  { name: 'build', command: npm, args: ['run', 'build'] },
  ...(flags.has('--include-db') ? [{ name: 'database', command: npm, args: ['run', 'test:db'] }] : []),
  ...(flags.has('--include-browser') ? [{ name: 'browser', command: npm, args: ['run', 'test:browser'] }] : []),
];

const results = [];
for (const check of checks) {
  const started = performance.now();
  const result = spawnSync(check.command, check.args, {
    cwd: root,
    stdio: 'inherit',
    env: process.env,
    shell: process.platform === 'win32' && check.command === npm,
    windowsHide: true,
  });
  results.push({
    name: check.name,
    passed: !result.error && result.status === 0,
    durationMs: Math.round(performance.now() - started),
    ...(result.error && { error: result.error.code ?? 'SPAWN_FAILED' }),
    ...(!result.error && result.status !== 0 && { exitCode: result.status }),
  });
}

const report = {
  schemaVersion: 1,
  measuredAt: new Date().toISOString(),
  environment: {
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    supportedNode: Number(process.versions.node.split('.')[0]) >= 24,
  },
  scope: checks.map(({ name }) => name),
  results,
  passed: results.length === checks.length && results.every(({ passed }) => passed),
  notes: [
    'Durations are local wall-clock measurements and must be compared on equivalent hardware.',
    'No external provider, production environment, secret, prompt, or workflow output is read by this baseline.',
    ...(Number(process.versions.node.split('.')[0]) < 24 ? ['This measurement used Node older than the supported Node 24 baseline; repeat it after upgrading.'] : []),
  ],
};
const output = join(root, '.phase0', 'baseline.json');
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(`Phase 0 baseline written to ${output}`);
process.exitCode = report.passed ? 0 : 1;
