const workspace = process.argv[2];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

try {
  if (!uuid.test(workspace ?? '')) throw new Error('Pass the authorized workspace UUID to npm run alerts:check -- <workspace-id>.');
  const endpoint = new URL(process.env.RUNSPELL_SOAK_URL ?? 'http://127.0.0.1:8002/api/v1/me');
  const origins = (process.env.RUNSPELL_SOAK_ALLOWED_ORIGINS ?? '').split(',').map(value => value.trim());
  const allowed = endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1'
    || endpoint.protocol === 'https:' && origins.includes(endpoint.origin);
  if (!allowed || endpoint.username || endpoint.password || endpoint.hash || endpoint.search) {
    throw new Error('Set RUNSPELL_SOAK_URL to loopback or an approved HTTPS destination.');
  }
  const token = process.env.RUNSPELL_SOAK_TOKEN;
  if (!token) throw new Error('Set RUNSPELL_SOAK_TOKEN to a private workspace bearer token.');
  const url = new URL(`/api/v1/workspaces/${workspace}/operations/health`, endpoint.origin);
  let response;
  try {
    response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(5000) });
  } catch {
    throw new Error('Could not read the operations health endpoint.');
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Operations health returned HTTP ${response.status}.`);
  }
  const health = await response.json().catch(() => null);
  if (!Array.isArray(health?.alerts) || health.alerts.length > 5 || !health.alerts.every(alert =>
    typeof alert?.kind === 'string' && ['backlog', 'unknown', 'stale', 'failed'].includes(alert.kind)
    && Number.isSafeInteger(alert.count) && alert.count > 0)) {
    throw new Error('Unexpected operations health response.');
  }
  for (const { kind, count } of health.alerts) console.error(JSON.stringify({ event: 'runspell.operation_alert', workspace, kind, count }));
  if (!health.alerts.length) console.log('No runtime alerts for this check.');
  process.exitCode = health.alerts.length ? 1 : 0;
} catch (error) {
  console.error(error instanceof TypeError ? 'Invalid operations endpoint.' : error.message);
  process.exitCode = 2;
}
