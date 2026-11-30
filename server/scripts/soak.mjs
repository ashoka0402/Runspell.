import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';

const target = new URL(process.env.RUNSPELL_SOAK_URL ?? 'http://127.0.0.1:8002/api/v1/me');
const approved = (process.env.RUNSPELL_SOAK_ALLOWED_ORIGINS ?? '').split(',').map(value => value.trim()).filter(Boolean);
if (!(target.protocol === 'http:' && target.hostname === '127.0.0.1') && !(target.protocol === 'https:' && approved.includes(target.origin))) throw new Error('Soak URL must be loopback or an explicitly approved HTTPS origin.');
if (target.username || target.password || target.hash || target.search || target.pathname !== '/api/v1/me') throw new Error('Soak target must be the authenticated /api/v1/me read endpoint.');
const [mode, workspace, workflow, version, ...extra] = process.argv.slice(2);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
if (mode && (mode !== '--workflow' || extra.length || ![workspace, workflow, version].every(value => uuid.test(value ?? '')))) {
  throw new Error('Use --workflow <workspace-id> <workflow-id> <read-only-version-id> for an approved workflow without required inputs.');
}
const token = process.env.RUNSPELL_SOAK_TOKEN;
if (mode && !token) throw new Error('Set RUNSPELL_SOAK_TOKEN for the authorized test workspace.');
const samples = Number(process.env.RUNSPELL_SOAK_SAMPLES || (mode ? 5 : 60));
const limit = mode ? 30 : 1800;
if (!Number.isInteger(samples) || samples < 2 || samples > limit) throw new Error(`Soak samples must be 2–${limit}.`);
const headers = token ? { Authorization: `Bearer ${token}` } : {};
const request = (url, options = {}) => fetch(url, { ...options, headers: { ...headers, ...options.headers }, redirect: 'error', signal: AbortSignal.timeout(5000) });
const terminal = new Set(['failed', 'cancelled', 'needs_attention', 'awaiting_approval', 'rejected', 'expired']);
async function workflowSample() {
  const root = `/api/v1/workspaces/${workspace}/runtime`;
  const response = await request(new URL(`${root}/workflows/${workflow}/runs`, target), {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `soak-${randomUUID()}` },
    body: JSON.stringify({ versionId: version, mode: 'read_only', inputs: {} }),
  });
  if (response.status !== 202) {
    await response.body?.cancel();
    return `admission_http_${response.status}`;
  }
  const accepted = await response.json();
  if (!uuid.test(accepted?.id ?? '')) return 'invalid_admission_response';
  const runUrl = new URL(`${root}/runs/${accepted.id}`, target);
  const deadline = performance.now() + 30_000;
  while (performance.now() < deadline) {
    const result = await request(runUrl);
    if (!result.ok) {
      await result.body?.cancel();
      return `status_http_${result.status}`;
    }
    const run = await result.json();
    if (run.id !== accepted.id || run.version_id !== version || run.mode !== 'read_only') return 'unexpected_execution_version';
    if (run.status === 'succeeded') return null;
    if (terminal.has(run.status)) return `run_${run.status}`;
    if (run.status !== 'accepted' && run.status !== 'running') return 'invalid_run_status';
    await setTimeout(1000);
  }
  return 'run_timeout';
}
const times = [];
let failures = 0;
let lastFailure = null;
for (let index = 0; index < samples; index++) {
  const start = performance.now();
  let failure = null;
  try {
    if (mode) failure = await workflowSample();
    else {
      const response = await request(target);
      if (!response.ok) failure = `http_${response.status}`;
      await response.body?.cancel();
    }
  } catch { failure = 'request_failed'; }
  if (failure) { failures++; lastFailure = failure; }
  times.push(Math.round(performance.now() - start));
  if (mode && failure) break;
  if (index + 1 < samples) await setTimeout(1000);
}
times.sort((a, b) => a - b);
const percentile = value => times[Math.min(times.length - 1, Math.ceil(times.length * value) - 1)];
const report = {
  at: new Date().toISOString(), requestedSamples: samples, samples: times.length, failures, lastFailure,
  p50Ms: percentile(.5), p95Ms: percentile(.95), p99Ms: percentile(.99),
  scope: mode ? 'Pinned read-only runs through the authenticated runtime. Timing includes dispatch and polling.' : 'Authenticated API reads only.',
};
mkdirSync('.runtime', { recursive: true, mode: 0o700 });
writeFileSync(mode ? '.runtime/soak-workflow.json' : '.runtime/soak.json', JSON.stringify(report, null, 2), { mode: 0o600 });
console.log(JSON.stringify(report));
process.exitCode = failures ? 1 : 0;
