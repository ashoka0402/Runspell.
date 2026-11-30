import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { compileWorkflow, type Workflow, type CompilePolicy,nodeHasExternalWrite } from '../../../shared/index.js';
import type { RuntimeOptions } from './routes.js';
import type { PoolClient } from 'pg';
import { invalidTriggerInput } from './executor.js';
import { createHash } from 'node:crypto';
import { canonicalWorkflow } from '../../../shared/fingerprint.js';
import { PrivateArtifactStore } from './artifacts.js';

export async function connectionPolicy(client:PoolClient,wid:string,allowedOrigins:readonly string[]):Promise<CompilePolicy>{
  const records=await client.query<{id:string;kind:'api'|'browser';origin:string;verified_at:Date|null}>('SELECT c.id,c.kind,c.origin,s.verified_at FROM runspell.connections c LEFT JOIN runspell.runtime_credentials s ON s.workspace_id=c.workspace_id AND s.connection_id=c.id WHERE c.workspace_id=$1 AND c.revoked_at IS NULL',[wid]);
  return {workspaceId:`workspace_${wid.replaceAll('-','')}`,allowedOrigins:[...allowedOrigins],connections:records.rows.filter(row=>row.verified_at!==null&&row.verified_at!==undefined).map(row=>({id:`connection_${row.id.replaceAll('-','')}`,workspaceId:`workspace_${wid.replaceAll('-','')}`,kind:row.kind,scopes:row.kind==='browser'?['browser:read','browser:write']:row.origin==='https://generativelanguage.googleapis.com'?['ai:generate']:['api:request']}))};
}
export function registerExecutionRoutes(app:FastifyInstance,options:RuntimeOptions){
  const root='/api/v1/workspaces/:wid/runtime';
  const path=z.object({wid:z.uuid(),id:z.uuid()});
  app.get(`${root}/runs/:id/events`,async(request,reply)=>{const {wid,id}=path.parse(request.params);const {after}=z.object({after:z.coerce.number().int().nonnegative().default(0)}).parse(request.query);return options.inWorkspace(request,wid,false,async client=>{
    const run=await client.query('SELECT id FROM runspell.runtime_runs WHERE workspace_id=$1 AND id=$2',[wid,id]);if(!run.rowCount)return reply.code(404).send({code:'RUN_NOT_FOUND'});
    const events=(await client.query('SELECT sequence,at,event FROM runspell.runtime_timeline WHERE workspace_id=$1 AND run_id=$2 AND sequence>$3 ORDER BY sequence LIMIT 500',[wid,id,after])).rows;return {events,nextCursor:events.at(-1)?.sequence??after};
  });});
  app.get(`${root}/artifacts/:id`,async(request,reply)=>{const {wid,id}=path.parse(request.params);return options.inWorkspace(request,wid,false,async()=>{
    if(!options.artifactDirectory)return reply.code(503).send({code:'ARTIFACT_STORAGE_NOT_CONFIGURED'});
    try{const bytes=await new PrivateArtifactStore(options.artifactDirectory).get(wid,id);return reply.header('Cache-Control','private, no-store').header('X-Content-Type-Options','nosniff').header('Content-Disposition','attachment; filename="artifact.bin"').type('application/octet-stream').send(bytes);}
    catch{return reply.code(404).send({code:'ARTIFACT_NOT_FOUND'});}
  });});
  app.get(`${root}/runs/:id/receipt`,async(request,reply)=>{const {wid,id}=path.parse(request.params);return options.inWorkspace(request,wid,false,async client=>{
    const run=(await client.query('SELECT id,workflow_id,version_id,mode,source,status,created_at,diagnostic_code,definition FROM runspell.runtime_runs WHERE workspace_id=$1 AND id=$2',[wid,id])).rows[0];
    if(!run)return reply.code(404).send({code:'RUN_NOT_FOUND'});
    const steps=(await client.query('SELECT node_id,status,attempt,updated_at,duration_ms,diagnostic_code FROM runspell.runtime_steps WHERE workspace_id=$1 AND run_id=$2 ORDER BY updated_at,node_id',[wid,id])).rows;
    const timeline=(await client.query('SELECT sequence,at,event FROM runspell.runtime_timeline WHERE workspace_id=$1 AND run_id=$2 ORDER BY sequence LIMIT 2000',[wid,id])).rows;
    const events = timeline.map(({ sequence, at, event }) => ({ ...event, sequence, at }));
    return reply.header('Cache-Control','private, no-store').header('Content-Disposition',`attachment; filename="run-${id}.json"`).send({schemaVersion:1,runId:id,mode:run.mode,run:{...run,definition:undefined},workflowDigest:createHash('sha256').update(canonicalWorkflow(run.definition)).digest('hex'),steps,timeline:events,evidence:run.status==='succeeded'?'observed':run.status==='needs_attention'?'unknown':'pending',externalOutcome:run.status==='needs_attention'?'unknown':'not_independently_verified'});
  });});
  app.get(`${root}/approvals`,async request=>{const {wid}=z.object({wid:z.uuid()}).parse(request.params);return options.inWorkspace(request,wid,false,async client=>(await client.query('SELECT id,run_id,node_id,status,expires_at FROM runspell.runtime_approvals WHERE workspace_id=$1 ORDER BY expires_at DESC LIMIT 100',[wid])).rows);});
  app.post(`${root}/approvals/:id/decision`,async(request,reply)=>{
    const {wid,id}=path.parse(request.params);const {decision}=z.strictObject({decision:z.enum(['approved','rejected'])}).parse(request.body);
    const runId=await options.inWorkspace(request,wid,false,async client=>(await client.query<{run:string|null}>('SELECT runspell.decide_runtime_approval($1,$2,$3) AS run',[wid,id,decision])).rows[0]?.run);
    if(!runId)return reply.code(409).send({code:'APPROVAL_NOT_PENDING'});
    try{await options.dispatch?.(runId,id);}catch{/* decision and outbox remain durable */}
    return {status:decision,runId};
  });
  app.post(`${root}/workflows/:id/activate`,async(request,reply)=>{
    const {wid,id}=path.parse(request.params);const {expectedRevision,mode}=z.strictObject({expectedRevision:z.int().nonnegative(),mode:z.enum(['read_only','controlled_write'])}).parse(request.body);
    if(!options.liveEnabled||!options.encryptionKey||!options.dispatch)return reply.code(503).send({code:'LIVE_ACCEPTANCE_GATE_BLOCKED'});
    return options.inWorkspace(request,wid,true,async client=>{
      const row=(await client.query<{draft_revision:number;draft_definition:Workflow}>('SELECT draft_revision,draft_definition FROM runspell.workflows WHERE workspace_id=$1 AND id=$2 FOR UPDATE',[wid,id])).rows[0];
      if(!row)return reply.code(404).send({code:'WORKFLOW_NOT_FOUND'});
      if(row.draft_revision!==expectedRevision)return reply.code(409).send({code:'REVISION_CONFLICT'});
      const compiled=compileWorkflow(row.draft_definition,await connectionPolicy(client,wid,options.allowedOrigins));
      if(compiled.connectionRequirements.length)return reply.code(422).send({code:'CONNECTION_REQUIRED'});
      if(mode==='read_only'&&compiled.workflow.nodes.some(node=>nodeHasExternalWrite(node)))return reply.code(422).send({code:'WRITE_NOT_AUTHORIZED'});
      const result=await client.query<{id:string}>('INSERT INTO runspell.runtime_versions(workspace_id,workflow_id,revision,definition,mode) VALUES($1,$2,$3,$4,$5) ON CONFLICT(workspace_id,workflow_id,revision,mode) DO NOTHING RETURNING id',[wid,id,expectedRevision,row.draft_definition,mode]);
      const versionId=result.rows[0]?.id??(await client.query<{id:string}>('SELECT id FROM runspell.runtime_versions WHERE workspace_id=$1 AND workflow_id=$2 AND revision=$3 AND mode=$4',[wid,id,expectedRevision,mode])).rows[0]!.id;
      await client.query('UPDATE runspell.workflows SET active_runtime_version_id=$3 WHERE workspace_id=$1 AND id=$2',[wid,id,versionId]);
      return {id:versionId,mode,draftRevision:expectedRevision};
    });
  });
  app.post(`${root}/workflows/:id/runs`,async(request,reply)=>{
    const {wid,id}=path.parse(request.params);const key=z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/).parse(request.headers['idempotency-key']);
    const {inputs,versionId,mode}=z.strictObject({
      inputs:z.record(z.string(),z.json()).default({}),versionId:z.uuid().optional(),mode:z.literal('read_only').optional(),
    }).parse(request.body??{});
    if(!options.liveEnabled||!options.dispatch)return reply.code(503).send({code:'LIVE_ACCEPTANCE_GATE_BLOCKED'});
    const run=await options.inWorkspace(request,wid,true,async(client,actor)=>{
      const existing=await client.query<{id:string;status:string;version_id:string;mode:string}>('SELECT id,status,version_id,mode FROM runspell.runtime_runs WHERE workspace_id=$1 AND workflow_id=$2 AND actor_id=$3 AND idempotency_key=$4',[wid,id,actor,key]);
      if(existing.rows[0]){
        const {id:runId,status,version_id,mode:existingMode}=existing.rows[0];
        if(versionId && versionId!==version_id)return 'version_changed' as const;
        if(mode && mode!==existingMode)return 'read_only_required' as const;
        return {id:runId,status};
      }
      const version=(await client.query<{id:string;definition:Workflow;mode:string}>('SELECT v.id,v.definition,v.mode FROM runspell.workflows w JOIN runspell.runtime_versions v ON v.id=w.active_runtime_version_id AND v.workspace_id=w.workspace_id WHERE w.workspace_id=$1 AND w.id=$2 FOR UPDATE OF w',[wid,id])).rows[0];
      if(!version)return null;
      if(versionId && versionId!==version.id)return 'version_changed' as const;
      if(mode && mode!==version.mode)return 'read_only_required' as const;
      if(invalidTriggerInput(version.definition, inputs)) return 'invalid_inputs' as const;
      const result=await client.query<{id:string;status:string;version_id:string;mode:string}>('INSERT INTO runspell.runtime_runs(workspace_id,actor_id,workflow_id,definition,mode,source,idempotency_key,version_id,trigger_input) VALUES($1,$2,$3,$4,$5,\'manual\',$6,$7,$8) ON CONFLICT(workspace_id,workflow_id,actor_id,idempotency_key) DO UPDATE SET idempotency_key=EXCLUDED.idempotency_key RETURNING id,status,version_id,mode',[wid,actor,id,version.definition,version.mode,key,version.id,inputs]);
      const {id:runId,status,version_id,mode:runMode}=result.rows[0]!;
      if(versionId && versionId!==version_id)return 'version_changed' as const;
      if(mode && mode!==runMode)return 'read_only_required' as const;
      await client.query('INSERT INTO runspell.runtime_outbox(run_id,workspace_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[runId,wid]);return {id:runId,status};
    });
    if(!run)return reply.code(409).send({code:'LIVE_VERSION_NOT_ACTIVE'});
    if(run==='version_changed')return reply.code(409).send({code:'ACTIVE_VERSION_CHANGED'});
    if(run==='read_only_required')return reply.code(409).send({code:'READ_ONLY_VERSION_REQUIRED'});
    if(run==='invalid_inputs')return reply.code(422).send({code:'INVALID_TRIGGER_INPUT'});
    try{await options.dispatch(run.id);}catch{/* Durable outbox remains pending; acceptance is not completion. */}
    return reply.code(202).send(run);
  });
  app.get(`${root}/runs/:id`,async(request,reply)=>{const {wid,id}=path.parse(request.params);return options.inWorkspace(request,wid,false,async client=>{const run=(await client.query('SELECT id,workflow_id,version_id,mode,source,status,cancel_requested,created_at,diagnostic_code,definition FROM runspell.runtime_runs WHERE workspace_id=$1 AND id=$2',[wid,id])).rows[0];if(!run)return reply.code(404).send({code:'RUN_NOT_FOUND'});const steps=(await client.query('SELECT node_id,status,attempt,updated_at,duration_ms,diagnostic_code FROM runspell.runtime_steps WHERE workspace_id=$1 AND run_id=$2 ORDER BY updated_at,node_id',[wid,id])).rows;const {definition,...summary}=run;return {...summary,steps,workflowDigest:createHash('sha256').update(canonicalWorkflow(definition)).digest('hex')};});});
  app.post(`${root}/runs/:id/cancel`,async(request,reply)=>{const {wid,id}=path.parse(request.params);return options.inWorkspace(request,wid,true,async client=>{const run=await client.query('UPDATE runspell.runtime_runs SET cancel_requested=true,status=CASE WHEN status IN (\'accepted\',\'awaiting_approval\') THEN \'cancelled\' ELSE status END WHERE workspace_id=$1 AND id=$2 AND status IN (\'accepted\',\'running\',\'awaiting_approval\') RETURNING id,status',[wid,id]);return run.rows[0]??reply.code(409).send({code:'RUN_NOT_CANCELLABLE'});});});
}
