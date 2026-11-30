import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { buildDraftApi } from '../src/app.js';

test('trigger creation checks the reviewed version atomically against the active workflow', async t => {
  const port = Number(process.env.RUNSPELL_TEST_PG_PORT);
  assert.ok(port > 0, 'Use disposable PostgreSQL runner');
  const config = {host:'127.0.0.1',port,database:'postgres',max:2};
  const admin = new Pool({...config,user:'runspell_test_admin'});
  const pool = new Pool({...config,user:'runspell_test_api'});
  const worker = new Pool({...config,user:'runspell_test_mock_worker'});
  const wid = randomUUID(), actor = randomUUID();
  const app = buildDraftApi({pool, allowedOrigins:[], authenticate:async () => actor,
    runtime:{webhookPool:worker,encryptionKey:randomBytes(32),liveEnabled:true,dispatch:async () => {}}});
  t.after(async () => { await app.close(); await Promise.all([admin.end(),pool.end(),worker.end()]); });
  await admin.query('INSERT INTO runspell.workspaces(id,name) VALUES($1,$2)',[wid,'Trigger version test']);
  await admin.query('INSERT INTO runspell.users(id,identity_issuer,identity_subject) VALUES($1,$2,$3)',[actor,'https://identity.test',actor]);
  await admin.query('INSERT INTO runspell.workspace_members(user_id,workspace_id,role) VALUES($1,$2,$3)',[actor,wid,'editor']);
  const root = `/api/v1/workspaces/${wid}`;
  const draft = await app.inject({method:'POST',url:`${root}/workflows`,payload:{definition:{
    schemaVersion:1,name:'Trigger version test',triggers:[{id:'webhook',type:'webhook'}],
    nodes:[{id:'return',label:'Return',actionType:'output.return',actionVersion:1,config:{},inputs:{data:{kind:'literal',value:{ok:true}}}}],
    edges:[],budget:{maxSteps:2,maxDurationSeconds:60,maxCostUsd:1},
  }}});
  assert.equal(draft.statusCode,201,draft.body);
  const workflowId = draft.json().id;
  const activation = await app.inject({method:'POST',url:`${root}/runtime/workflows/${workflowId}/activate`,payload:{expectedRevision:0,mode:'read_only'}});
  assert.equal(activation.statusCode,200,activation.body);
  const create = (versionId: string) => app.inject({method:'POST',url:`${root}/runtime/triggers`,payload:{
    kind:'webhook',secret:'a'.repeat(32),workflowId,versionId,
  }});
  const stale = await create(randomUUID());
  assert.equal(stale.statusCode,409,stale.body);
  assert.equal(stale.json().code,'ACTIVE_VERSION_CHANGED');
  const successful = await create(activation.json().id);
  assert.equal(successful.statusCode,201,successful.body);
  const listed = await app.inject({url:`${root}/runtime/triggers`});
  assert.equal(listed.json().length,1);
  assert.equal(listed.json()[0].id,successful.json().id);
  assert.ok(!listed.body.includes('a'.repeat(32)));
});
