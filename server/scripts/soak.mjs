import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';

const target = new URL(process.env.RUNSPELL_SOAK_URL ?? 'http://127.0.0.1:8002/api/v1/me');
const approved = (process.env.RUNSPELL_SOAK_ALLOWED_ORIGINS ?? '').split(',').filter(Boolean);
if (!(target.protocol === 'http:' && target.hostname === '127.0.0.1') && !(target.protocol === 'https:' && approved.includes(target.origin))) throw new Error('Soak URL must be loopback or an explicitly approved HTTPS origin.');
if (target.username || target.password || target.hash || target.search || target.pathname !== '/api/v1/me') throw new Error('Soak target must be the authenticated /api/v1/me read endpoint.');
const samples = Number(process.env.RUNSPELL_SOAK_SAMPLES ?? 60);
if (!Number.isInteger(samples) || samples < 2 || samples > 1800) throw new Error('Soak samples must be 2–1800.');
const times = [];
let failures = 0;
for (let index = 0; index < samples; index++) {
  const start = performance.now();
  try {
    const response = await fetch(target, { headers: process.env.RUNSPELL_SOAK_TOKEN ? { authorization: `Bearer ${process.env.RUNSPELL_SOAK_TOKEN}` } : {}, redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok) failures++;
    await response.body?.cancel();
  } catch { failures++; }
  times.push(Math.round(performance.now() - start));
  if (index + 1 < samples) await setTimeout(1000);
}
times.sort((a, b) => a - b);
const percentile = value => times[Math.min(times.length - 1, Math.ceil(times.length * value) - 1)];
const report = { at: new Date().toISOString(), samples, failures, p50Ms: percentile(.5), p95Ms: percentile(.95), p99Ms: percentile(.99), scope: 'Authenticated API reads only; this does not qualify workflow/provider reliability.' };
mkdirSync('.runtime', { recursive: true, mode: 0o700 });
writeFileSync('.runtime/soak.json', JSON.stringify(report, null, 2), { mode: 0o600 });
console.log(JSON.stringify(report));
process.exitCode = failures ? 1 : 0;
