import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { buildDraftApi } from '../src/app.js';
import { runPersistedWorkflow } from '../src/runtime/worker.js';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

test('live snapshots, durable outbox, credential isolation and explicit free gate',async t=>{
  const port=Number(process.env.RUNSPELL_TEST_PG_PORT);assert.ok(port>0,'Use disposable PostgreSQL runner');
  const config={host:'127.0.0.1',port,database:'postgres',max:2};const admin=new Pool({...config,user:'runspell_test_admin'});const pool=new Pool({...config,user:'runspell_test_api'});
  const wid=randomUUID(),actor=randomUUID(),viewer=randomUUID();const dispatches:string[]=[];
  let runOnDispatch: ((id: string) => Promise<unknown>) | undefined;
  const browserOrigin = 'https://portal.example';
  const browserChecks: Array<{ origin: string; url: string; selector: string }> = [];
  const app=buildDraftApi({pool,allowedOrigins:['https://api.github.com', browserOrigin],authenticate:async request=>request.headers.authorization==='Bearer editor'?actor:request.headers.authorization==='Bearer viewer'?viewer:null,runtime:{
    encryptionKey:randomBytes(32),liveEnabled:true,dispatch:async id=>{dispatches.push(id);await runOnDispatch?.(id);},
    verifyBrowser: async (origin, url, selector) => {
      browserChecks.push({ origin, url, selector });
      if (selector === '#missing') throw new Error('test assertion failed');
    },
  }});
  t.after(async()=>{await app.close();await pool.end();await admin.end();});
  await admin.query('INSERT INTO runspell.workspaces(id,name)VALUES($1,\'runtime test\')',[wid]);
  for(const id of [actor,viewer])await admin.query('INSERT INTO runspell.users(id,identity_issuer,identity_subject)VALUES($1,\'https://identity.test\',$2)',[id,id]);
  await admin.query('INSERT INTO runspell.workspace_members(user_id,workspace_id,role)VALUES($1,$2,\'editor\'),($3,$2,\'viewer\')',[actor,wid,viewer]);
  const headers={authorization:'Bearer editor'};const root=`/api/v1/workspaces/${wid}`;
  const created=await app.inject({method:'POST',url:`${root}/workflows`,headers,payload:{definition:{schemaVersion:1,name:'Read only output',triggers:[{id:'manual',type:'manual'}],nodes:[{id:'return',label:'Return',actionType:'output.return',actionVersion:1,config:{},inputs:{data:{kind:'literal',value:{ok:true}}}}],edges:[],budget:{maxSteps:2,maxDurationSeconds:60,maxCostUsd:1}}}});
  assert.equal(created.statusCode,201,created.body);const workflow=created.json();
  const activation=await app.inject({method:'POST',url:`${root}/runtime/workflows/${workflow.id}/activate`,headers,payload:{expectedRevision:0,mode:'read_only'}});assert.equal(activation.statusCode,200,activation.body);
  const run=(versionId=activation.json().id,key='same-logical-run')=>app.inject({method:'POST',url:`${root}/runtime/workflows/${workflow.id}/runs`,headers:{...headers,'idempotency-key':key},payload:{inputs:{},versionId}});
  const first=await run(),second=await run();assert.equal(first.statusCode,202,first.body);assert.equal(first.json().id,second.json().id);
  for (const key of ['same-logical-run','fresh-key']) {
    const stale=await run(randomUUID(),key);
    assert.equal(stale.statusCode,409,stale.body);
    assert.equal(stale.json().code,'ACTIVE_VERSION_CHANGED');
  }
  const rows=await admin.query('SELECT count(*) FROM runspell.runtime_outbox WHERE run_id=$1',[first.json().id]);assert.equal(rows.rows[0].count,'1');
  const denied=await app.inject({method:'POST',url:`${root}/runtime/workflows/${workflow.id}/activate`,headers:{authorization:'Bearer viewer'},payload:{expectedRevision:0,mode:'read_only'}});assert.equal(denied.statusCode,403);
  const connection=await app.inject({method:'POST',url:`${root}/connections`,headers,payload:{label:'GitHub test',kind:'api',origin:'https://api.github.com'}});assert.equal(connection.statusCode,201,connection.body);
  const attach=await app.inject({method:'POST',url:`${root}/connections/${connection.json().id}/credentials`,headers,payload:{secret:'synthetic-secret'}});assert.equal(attach.statusCode,200,attach.body);assert.ok(!attach.body.includes('synthetic-secret'));
  const stored=await admin.query('SELECT envelope FROM runspell.runtime_credentials WHERE workspace_id=$1',[wid]);assert.ok(!stored.rows[0].envelope.includes('synthetic-secret'));
  const publicVerify=await app.inject({method:'POST',url:`${root}/connections/${connection.json().id}/verify`,headers,payload:{url:'https://api.github.com/'}});assert.equal(publicVerify.statusCode,422);
  const browserConnection = await app.inject({ method: 'POST', url: root + '/connections', headers, payload: { label: 'Controlled browser', kind: 'browser', origin: browserOrigin } });
  assert.equal(browserConnection.statusCode, 201, browserConnection.body);
  const connectionRoot = root + '/connections/' + browserConnection.json().id;
  const attachBrowser = (secret: string) => app.inject({ method: 'POST', url: connectionRoot + '/credentials', headers, payload: { secret } });
  const verifyBrowser = (url: string, expectedSelector: string) => app.inject({ method: 'POST', url: connectionRoot + '/verify', headers, payload: { url, expectedSelector } });
  const browserUrl = browserOrigin + '/fixture';
  assert.equal((await attachBrowser('{"profileId":"unbound-profile"}')).statusCode, 200);
  assert.equal((await verifyBrowser(browserUrl, '#ready')).json().code, 'MANAGED_BROWSER_PROFILE_NOT_QUALIFIED');
  assert.equal((await attachBrowser('{}')).statusCode, 200);
  assert.equal((await verifyBrowser('https://api.github.com/', '#ready')).json().code, 'UNAPPROVED_ORIGIN');
  assert.equal(browserChecks.length, 0);
  assert.equal((await verifyBrowser(browserUrl, '#missing')).json().code, 'CONNECTION_VERIFICATION_FAILED');
  assert.equal((await admin.query('SELECT verified_at FROM runspell.runtime_credentials WHERE connection_id=$1', [browserConnection.json().id])).rows[0].verified_at, null);
  assert.equal((await verifyBrowser(browserUrl, '#ready')).json().status, 'verified');
  assert.deepEqual(browserChecks, [
    { origin: browserOrigin, url: browserUrl, selector: '#missing' },
    { origin: browserOrigin, url: browserUrl, selector: '#ready' },
  ]);
  assert.equal(dispatches.length,2);
  const directory=await mkdtemp(join(tmpdir(),'runspell-worker-'));const workerPool=new Pool({...config,user:'runspell_test_mock_worker'});
  try{
    const options={key:randomBytes(32),artifactDirectory:directory,allowedOrigins:['https://api.github.com'],freeAllowanceVerified:false,networkPolicyVerified:false};
    assert.equal((await runPersistedWorkflow(workerPool,first.json().id,options)).status,'succeeded');
    const actual=await app.inject({url:`${root}/runtime/runs/${first.json().id}`,headers});assert.equal(actual.json().status,'succeeded');assert.match(actual.json().workflowDigest,/^[a-f0-9]{64}$/);assert.equal(actual.json().definition,undefined);
    const timeline=await app.inject({url:`${root}/runtime/runs/${first.json().id}/events`,headers});assert.ok(timeline.json().events.some((entry:{event:{status:string}})=>entry.event.status==='succeeded'));
    const receipt = await app.inject({ url: `${root}/runtime/runs/${first.json().id}/receipt`, headers });
    assert.equal(receipt.statusCode, 200, receipt.body);
    assert.equal(receipt.json().runId, first.json().id);
    assert.equal(receipt.json().mode, 'read_only');
    assert.ok(receipt.json().timeline.some((entry: {kind:string;nodeId:string;status:string}) => entry.kind === 'step' && entry.nodeId === 'return' && entry.status === 'succeeded'));
    assert.equal(receipt.json().run.definition, undefined);
    const branchDefinition = { ...workflow.definition, name: 'Same target comparison', nodes: [
      {id:'condition',label:'Compare',actionType:'condition.compare',actionVersion:1,config:{operator:'gt',threshold:10},inputs:{value:{kind:'trigger',field:'amount'}}},
      {...workflow.definition.nodes[0],inputs:{data:{kind:'literal',value:'synthetic private result'}}},
    ],edges:[{id:'yes',source:'condition',target:'return',branch:'true'},{id:'no',source:'condition',target:'return',branch:'false'}] };
    delete branchDefinition.id;delete branchDefinition.workspaceId;
    const branchDraft=await app.inject({method:'POST',url:`${root}/workflows`,headers,payload:{definition:branchDefinition}});
    assert.equal(branchDraft.statusCode,201,branchDraft.body);
    const branchRoot=`${root}/runtime/workflows/${branchDraft.json().id}`;
    assert.equal((await app.inject({method:'POST',url:`${branchRoot}/activate`,headers,payload:{expectedRevision:0,mode:'read_only'}})).statusCode,200);
    const branchRun=await app.inject({method:'POST',url:`${branchRoot}/runs`,headers:{...headers,'idempotency-key':'branch-run'},payload:{inputs:{amount:3}}});
    assert.equal(branchRun.statusCode,202,branchRun.body);
    assert.equal((await runPersistedWorkflow(workerPool,branchRun.json().id,options)).status,'succeeded');
    const branchReceipt=await app.inject({url:`${root}/runtime/runs/${branchRun.json().id}/receipt`,headers});
    assert.equal(branchReceipt.statusCode,200,branchReceipt.body);
    const evidence=branchReceipt.json().timeline as Array<Record<string,unknown>>;
    assert.deepEqual(evidence.filter(event=>event.kind==='edge').map(({edgeId,sourceId,targetId,branch})=>({edgeId,sourceId,targetId,branch})),
      [{edgeId:'no',sourceId:'condition',targetId:'return',branch:'false'}]);
    const targetStart=evidence.findIndex(event=>event.nodeId==='return' && event.status==='running');
    assert.ok(targetStart>evidence.findIndex(event=>event.edgeId==='no'));
    const targetDone=evidence.find(event=>event.nodeId==='return' && event.status==='succeeded');
    assert.deepEqual(targetDone?.inputFields,['data']);
    assert.deepEqual(targetDone?.outputFields,['data']);
    assert.ok(!branchReceipt.body.includes('synthetic private result'));
    const approvalDefinition={...workflow.definition,nodes:[{id:'approval',label:'Approve',actionType:'human.approval',actionVersion:1,config:{expiresInSeconds:60},inputs:{invoiceId:{kind:'literal',value:'TEST'},amount:{kind:'literal',value:64000}}}],edges:[]};
    delete approvalDefinition.id;delete approvalDefinition.workspaceId;
    const pendingDraft=await app.inject({method:'POST',url:`${root}/workflows`,headers,payload:{definition:approvalDefinition}});assert.equal(pendingDraft.statusCode,201,pendingDraft.body);
    const pendingId=pendingDraft.json().id;
    assert.equal((await app.inject({method:'POST',url:`${root}/runtime/workflows/${pendingId}/activate`,headers,payload:{expectedRevision:0,mode:'read_only'}})).statusCode,200);
    const pendingRun=await app.inject({method:'POST',url:`${root}/runtime/workflows/${pendingId}/runs`,headers:{...headers,'idempotency-key':'approval-run'},payload:{inputs:{}}});assert.equal(pendingRun.statusCode,202,pendingRun.body);
    assert.equal((await runPersistedWorkflow(workerPool,pendingRun.json().id,options)).status,'awaiting_approval');
    const waiting=await app.inject({url:`${root}/runtime/runs/${pendingRun.json().id}`,headers});
    assert.equal(waiting.json().steps[0].status,'awaiting_approval');
    const approvals=(await app.inject({url:`${root}/runtime/approvals`,headers})).json();const approval=approvals.find((item:{run_id:string})=>item.run_id===pendingRun.json().id);assert.ok(approval);
    const decision=await app.inject({method:'POST',url:`${root}/runtime/approvals/${approval.id}/decision`,headers,payload:{decision:'approved'}});assert.equal(decision.statusCode,200,decision.body);
    assert.equal((await runPersistedWorkflow(workerPool,pendingRun.json().id,options)).status,'succeeded');
    assert.equal((await app.inject({method:'POST',url:`${root}/runtime/approvals/${approval.id}/decision`,headers,payload:{decision:'rejected'}})).statusCode,409);

    const trackingRun = await run(activation.json().id, 'session-tracking');
    assert.equal(trackingRun.statusCode, 202, trackingRun.body);
    const trackingId = trackingRun.json().id;
    await admin.query('SELECT runspell.claim_runtime_run($1)', [trackingId]);
    const oldSession = randomUUID(), newSession = randomUUID();
    const track = (session: string, closed: boolean) => admin.query('SELECT runspell.runtime_worker_session($1,$2,$3)', [trackingId, session, closed]);
    await track(oldSession, false);
    await assert.rejects(track(newSession, false), /BROWSER_SESSION_STILL_OPEN/);
    await track(oldSession, true);
    await track(newSession, false);
    await track(oldSession, true);
    assert.deepEqual((await admin.query('SELECT provider_id,closed FROM runspell.runtime_sessions WHERE run_id=$1', [trackingId])).rows[0], {provider_id: newSession, closed: false});
    await track(newSession, true);
    await admin.query('SELECT runspell.finish_runtime_run($1,$2,$3)', [trackingId, 'cancelled', null]);

    // Verify the real worker and loopback API without a Trigger.dev account.
    runOnDispatch = id => runPersistedWorkflow(workerPool, id, options);
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const script = fileURLToPath(new URL('../scripts/soak.mjs', import.meta.url));
    const version = activation.json().id;
    const soak = await promisify(execFile)(process.execPath, [script, '--workflow', wid, workflow.id, version], {
      cwd: directory, env: { ...process.env, RUNSPELL_SOAK_URL: `${address}/api/v1/me`, RUNSPELL_SOAK_TOKEN: 'editor', RUNSPELL_SOAK_SAMPLES: '2' },
      timeout: 15_000, windowsHide: true,
    });
    const report = JSON.parse(soak.stdout);
    assert.equal(report.samples, 2);
    assert.equal(report.failures, 0);
    const writeVersion = await app.inject({method:'POST',url:`${root}/runtime/workflows/${workflow.id}/activate`,headers,payload:{expectedRevision:0,mode:'controlled_write'}});
    assert.equal(writeVersion.statusCode, 200, writeVersion.body);
    const dispatchCount = dispatches.length;
    const disallowed = await app.inject({method:'POST',url:`${root}/runtime/workflows/${workflow.id}/runs`,headers:{...headers,'idempotency-key':'reject-write-soak'},payload:{mode:'read_only',versionId:writeVersion.json().id,inputs:{}}});
    assert.equal(disallowed.statusCode, 409, disallowed.body);
    assert.equal(disallowed.json().code, 'READ_ONLY_VERSION_REQUIRED');
    assert.equal(dispatches.length, dispatchCount);
  }finally{await workerPool.end();await rm(directory,{recursive:true,force:true});}
});
