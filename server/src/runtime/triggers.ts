import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { randomUUID,createHash } from 'node:crypto';
import { schedules } from '@trigger.dev/sdk';
import { sealCredential,openCredential,verifyGitHubSignature,verifyIncomingSignature } from './security.js';
import { withDatabaseRole } from '../database.js';
import type { RuntimeOptions } from './routes.js';

export function registerTriggerRoutes(app:FastifyInstance,options:RuntimeOptions){
 const root='/api/v1/workspaces/:wid/runtime/triggers';
 app.get(root,async request=>{const {wid}=z.object({wid:z.uuid()}).parse(request.params);return options.inWorkspace(request,wid,false,async client=>(await client.query('SELECT id,workflow_id,kind,configuration,enabled,provider_id,next_run FROM runspell.runtime_triggers WHERE workspace_id=$1 ORDER BY created_at LIMIT 100',[wid])).rows);});
 app.post(root,async(request,reply)=>{
  const {wid}=z.object({wid:z.uuid()}).parse(request.params);
  const body=z.discriminatedUnion('kind',[
   z.strictObject({workflowId:z.uuid(),versionId:z.uuid().optional(),kind:z.enum(['github','webhook']),secret:z.string().min(32).max(512)}),
   z.strictObject({workflowId:z.uuid(),versionId:z.uuid().optional(),kind:z.literal('schedule'),cron:z.string().min(5).max(100),timezone:z.string().default('Asia/Kolkata').refine(value=>{try{new Intl.DateTimeFormat('en',{timeZone:value});return true;}catch{return false;}}),overlap:z.literal('skip').default('skip')}),
  ]).parse(request.body);
  if(!options.liveEnabled||!options.encryptionKey||!options.webhookPool)return reply.code(503).send({code:'LIVE_ACCEPTANCE_GATE_BLOCKED'});
  const id=randomUUID();const key=options.encryptionKey;
  const created=await options.inWorkspace(request,wid,true,async(client,actor)=>{
   const workflow=(await client.query<{active_runtime_version_id:string|null}>('SELECT active_runtime_version_id FROM runspell.workflows WHERE workspace_id=$1 AND id=$2 FOR SHARE',[wid,body.workflowId])).rows[0];
   if(!workflow?.active_runtime_version_id)return 'LIVE_VERSION_NOT_ACTIVE';
   if(body.versionId&&body.versionId!==workflow.active_runtime_version_id)return 'ACTIVE_VERSION_CHANGED';
   const config=body.kind==='schedule'?{cron:body.cron,timezone:body.timezone,overlap:body.overlap}:{};
   await client.query('INSERT INTO runspell.runtime_triggers(id,workspace_id,workflow_id,actor_id,kind,envelope,configuration,enabled)VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,wid,body.workflowId,actor,body.kind,'secret' in body?sealCredential(body.secret,key,wid,id):null,config,body.kind!=='schedule']);return null;
  });
  if(created)return reply.code(409).send({code:created});
  if(body.kind==='schedule'){
   try{const schedule=await schedules.create({task:'runspell-scheduled-workflow',cron:body.cron,timezone:body.timezone,externalId:id,deduplicationKey:id});
    try{await options.inWorkspace(request,wid,true,async client=>{await client.query('UPDATE runspell.runtime_triggers SET provider_id=$3,enabled=true,next_run=$4 WHERE workspace_id=$1 AND id=$2',[wid,id,schedule.id,schedule.nextRun??null]);});}
    catch(error){await schedules.del(schedule.id);throw error;}
   }catch{return reply.code(503).send({code:'SCHEDULE_ACTIVATION_PENDING',triggerId:id});}
  }
  return reply.code(201).send({id,kind:body.kind,endpoint:body.kind==='schedule'?null:`/api/v1/hooks/${id}`});
 });
 app.delete(`${root}/:id`,async(request,reply)=>{
  const {wid,id}=z.object({wid:z.uuid(),id:z.uuid()}).parse(request.params);
  const provider=await options.inWorkspace(request,wid,true,async client=>{const row=await client.query<{provider_id:string|null}>('UPDATE runspell.runtime_triggers SET enabled=false WHERE workspace_id=$1 AND id=$2 RETURNING provider_id',[wid,id]);return row.rows[0];});
  if(!provider)return reply.code(404).send({code:'TRIGGER_NOT_FOUND'});
  try{if(provider.provider_id)await schedules.del(provider.provider_id);}catch{return reply.code(503).send({code:'SCHEDULE_DELETE_RECONCILIATION_PENDING'});}
  return {status:'disabled'};
 });
 app.register(async scoped=>{
  scoped.removeContentTypeParser('application/json');scoped.addContentTypeParser('application/json',{parseAs:'buffer',bodyLimit:65536},(_request,body,done)=>done(null,body));
  scoped.post('/api/v1/hooks/:id',async(request,reply)=>{
   if(!options.liveEnabled||!options.webhookPool||!options.encryptionKey)return reply.code(503).send({code:'LIVE_ACCEPTANCE_GATE_BLOCKED'});
   const {id}=z.object({id:z.uuid()}).parse(request.params);const pool=options.webhookPool;
   const binding=await withDatabaseRole(pool,'runspell_mock_worker',async client=>(await client.query<{value:{workspace_id:string;kind:string;envelope:string}|null}>('SELECT runspell.runtime_worker_trigger($1) AS value',[id])).rows[0]?.value);
   if(!binding||!Buffer.isBuffer(request.body))return reply.code(404).send({code:'TRIGGER_NOT_FOUND'});
   const body=request.body;const secret=openCredential(binding.envelope,options.encryptionKey,binding.workspace_id,id);
   let delivery:string;let inputs:Record<string,unknown>;
   if(binding.kind==='github'){
    if(!verifyGitHubSignature(body,String(request.headers['x-hub-signature-256']??''),secret))return reply.code(401).send({code:'INVALID_SIGNATURE'});
    delivery=z.string().min(1).max(128).parse(request.headers['x-github-delivery']);
    if(request.headers['x-github-event']!=='pull_request')return reply.code(202).send({status:'ignored'});
    const payload=z.object({action:z.string(),number:z.int().positive(),repository:z.object({full_name:z.string().max(150)})}).parse(JSON.parse(body.toString()));
    if(payload.action!=='opened')return reply.code(202).send({status:'ignored'});inputs={number:payload.number,repository:payload.repository.full_name,deliveryId:delivery};
    // GitHub does not sign its delivery header. Deduplicate the authenticated payload.
    delivery=createHash('sha256').update(body).digest('hex');
   }else if(binding.kind==='webhook'){
    delivery=z.string().min(1).max(128).parse(request.headers['x-runspell-event-id']);
    if(!verifyIncomingSignature(body,String(request.headers['x-runspell-timestamp']??''),String(request.headers['x-runspell-signature']??''),secret,Date.now(),delivery))return reply.code(401).send({code:'INVALID_SIGNATURE'});
    inputs=z.record(z.string(),z.json()).parse(JSON.parse(body.toString()));
   }else return reply.code(404).send({code:'TRIGGER_NOT_FOUND'});
   const runId=await withDatabaseRole(pool,'runspell_mock_worker',async client=>(await client.query<{run:string|null}>('SELECT runspell.admit_runtime_event($1,$2,$3) AS run',[id,delivery,inputs])).rows[0]!.run);
   if(runId)try{await options.dispatch?.(runId);}catch{/* committed outbox is retained */}
   return reply.code(202).send({status:'accepted',runId});
  });
 });
}
