import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { buildDraftApi } from '../src/app.js';
import { invoicePolicy, invoiceWorkflow } from '../../fixtures/m0/invoice.js';

test('individual node tests enforce revisions and roles without activating or dispatching workflows', async () => {
  const port = Number(process.env.RUNSPELL_TEST_PG_PORT);
  assert.ok(Number.isInteger(port) && port > 0, 'Run through the disposable PostgreSQL runner.');
  const settings = { host: '127.0.0.1', port, database: 'postgres', max: 1 };
  const admin = new Pool({ ...settings, user: 'runspell_test_admin' });
  const pool = new Pool({ ...settings, user: 'runspell_test_api' });
  const wid = randomUUID(); const editorId = randomUUID(); const viewerId = randomUUID();
  const app = await buildDraftApi({ pool, allowedOrigins: invoicePolicy.allowedOrigins, authenticate: async request => request.headers.authorization === 'Bearer editor' ? editorId : request.headers.authorization === 'Bearer viewer' ? viewerId : null });
  const headers = { authorization: 'Bearer editor' };
  try {
    await admin.query('INSERT INTO runspell.workspaces(id,name) VALUES($1,$2)', [wid, 'Node testing']);
    await admin.query('INSERT INTO runspell.users(id,identity_issuer,identity_subject) VALUES($1,$2,$3),($4,$2,$5)', [editorId, 'https://node-tests.invalid', editorId, viewerId, viewerId]);
    await admin.query('INSERT INTO runspell.workspace_members(workspace_id,user_id,role) VALUES($1,$2,\'editor\'),($1,$3,\'viewer\')', [wid, editorId, viewerId]);
    const { id: _id, workspaceId: _workspaceId, ...definition } = invoiceWorkflow;
    const created = await app.inject({ method: 'POST', url: `/api/v1/workspaces/${wid}/workflows`, headers, payload: { definition } });
    assert.equal(created.statusCode, 201, created.body);
    const draft = created.json<{ id: string; revision: number }>();
    const root = `/api/v1/workspaces/${wid}/workflows/${draft.id}/nodes`;
    const counts = async () => (await admin.query(`SELECT
      (SELECT count(*)::int FROM runspell.workflow_versions WHERE workspace_id=$1) AS versions,
      (SELECT count(*)::int FROM runspell.runs WHERE workspace_id=$1) AS runs,
      (SELECT count(*)::int FROM runspell.runtime_versions WHERE workspace_id=$1) AS live_versions,
      (SELECT count(*)::int FROM runspell.runtime_runs WHERE workspace_id=$1) AS live_runs`, [wid])).rows[0];
    const before = await counts();
    const request = (node: string, mode: 'validate' | 'read_only', inputs: Record<string, unknown>, expectedRevision = draft.revision, authorization = headers.authorization) => app.inject({ method: 'POST', url: `${root}/${node}/test`, headers: { authorization }, payload: { mode, inputs, expectedRevision } });
    for (const value of [90000, 40000]) {
      const observed = await request('check_amount', 'read_only', { value });
      assert.equal(observed.statusCode, 200, observed.body);
      assert.deepEqual(observed.json(), { scope: 'individual_node', mode: 'read_only', evidence: 'observed', externalOutcome: 'not_attempted', output: { result: value > 50000 } });
    }
    const validation = await request('check_amount', 'validate', { value: 90000 });
    assert.equal(validation.statusCode, 200, validation.body);
    assert.deepEqual(validation.json(), { scope: 'individual_node', mode: 'validate', evidence: 'validation_only', externalOutcome: 'not_attempted' });
    assert.equal((await request('check_amount', 'read_only', { value: 90000 }, draft.revision, 'Bearer viewer')).statusCode, 403);
    assert.equal((await request('check_amount', 'read_only', { value: 90000 }, draft.revision + 1)).statusCode, 409);
    assert.equal((await request('check_amount', 'read_only', { value: 'invalid' })).statusCode, 422);
    for (const [node, inputs] of [['open_portal', {}], ['notify_team', { invoiceId: 'CONTROLLED', artifactId: 'CONTROLLED' }]] as const) {
      const blocked = await request(node, 'read_only', inputs);
      assert.equal(blocked.statusCode, 503, blocked.body);
      assert.equal(blocked.json().code, 'NODE_TEST_ADAPTER_NOT_CONFIGURED');
      assert.equal((await request(node, 'validate', inputs)).statusCode, 200);
    }
    assert.deepEqual(await counts(), before);
  } finally { await app.close(); await Promise.all([pool.end(), admin.end()]); }
});

