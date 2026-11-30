import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { buildDraftApi } from '../src/app.js';
import { invoicePolicy, invoiceWorkflow } from '../../fixtures/m0/invoice.js';

test('cancellation wins against in-flight planning without inserting a draft or leaking workspace events', async t => {
  const config = { host: '127.0.0.1', port: Number(process.env.RUNSPELL_TEST_PG_PORT), database: 'postgres', max: 3 };
  assert.ok(config.port > 0);
  const admin = new Pool({ ...config, user: 'runspell_test_admin' });
  const pool = new Pool({ ...config, user: 'runspell_test_api' });
  const actor = randomUUID(), outsider = randomUUID(), workspace = randomUUID(), generation = randomUUID();
  let resume!: () => void; let started!: () => void;
  const held = new Promise<void>(resolve => { resume = resolve; });
  const entered = new Promise<void>(resolve => { started = resolve; });
  const { id: _id, workspaceId: _workspace, ...definition } = invoiceWorkflow;
  const app = buildDraftApi({ pool, allowedOrigins: invoicePolicy.allowedOrigins, authenticate: async request => request.headers.authorization === 'Bearer owner' ? actor : request.headers.authorization === 'Bearer outsider' ? outsider : null,
    planner: async () => { started(); await held; return { output: { status: 'candidate', definition, assumptions: [] } }; } });
  t.after(async () => { resume(); await app.close(); await pool.end(); await admin.end(); });
  await admin.query('INSERT INTO runspell.workspaces(id,name)VALUES($1,\'cancel test\')', [workspace]);
  for (const id of [actor, outsider]) await admin.query('INSERT INTO runspell.users(id,identity_issuer,identity_subject)VALUES($1,\'https://identity.example\',$2)', [id, id]);
  await admin.query('INSERT INTO runspell.workspace_members(user_id,workspace_id,role)VALUES($1,$2,\'editor\')', [actor, workspace]);
  const root = `/api/v1/workspaces/${workspace}/ai/generations`;
  const planning = app.inject({ method: 'POST', url: root, headers: { authorization: 'Bearer owner' }, payload: { requestId: generation, prompt: 'Collect the controlled invoice' } });
  // LightMyRequest starts on consumption.
  const pending = planning.then(value => value);
  await entered;
  const denied = await app.inject({ method: 'POST', url: `${root}/${generation}/cancel`, headers: { authorization: 'Bearer outsider' }, payload: {} });
  assert.equal(denied.statusCode, 404);
  const cancelled = await app.inject({ method: 'POST', url: `${root}/${generation}/cancel`, headers: { authorization: 'Bearer owner' }, payload: {} });
  assert.equal(cancelled.json().status, 'cancelled');
  resume();
  assert.equal((await pending).statusCode, 409);
  const count = await admin.query('SELECT count(*)::int AS count FROM runspell.workflows WHERE workspace_id=$1', [workspace]);
  assert.equal(count.rows[0].count, 0);
  const replay = await app.inject({ url: `${root}/${generation}/graph-events`, headers: { authorization: 'Bearer owner', 'last-event-id': '1' } });
  assert.match(replay.body, /planning.cancelled/); assert.doesNotMatch(replay.body, /candidate.node/);
});
