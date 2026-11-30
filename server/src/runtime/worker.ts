import type { Pool } from 'pg';
import { withDatabaseRole } from '../database.js';
import type { Workflow, CompilePolicy } from '../../../shared/index.js';
import { executeWorkflow, executionDiagnostic, invalidTriggerInput, AwaitingApproval, type Checkpoint } from './executor.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { connectorAdapters } from './connectors.js';
import { browserAdapters, steelBrowser } from './browser.js';
import { PrivateArtifactStore } from './artifacts.js';
import { openCredential,assertSafeOutput } from './security.js';
import { aiAdapters } from './ai.js';

export async function runPersistedWorkflow(pool:Pool,runId:string,options:{key:Buffer;artifactDirectory:string;allowedOrigins:string[];steelKey?:string;geminiKey?:string;geminiModel?:string;freeAllowanceVerified:boolean;networkPolicyVerified:boolean;approvedEmailRecipients?:string[]}){
  const query=async<T>(sql:string,values:unknown[])=>withDatabaseRole(pool,'runspell_mock_worker',async client=>(await client.query<T & import('pg').QueryResultRow>(sql,values)).rows);
  const run=(await query<{value:{id:string;workspace_id:string;definition:Workflow;mode:'read_only'|'controlled_write';trigger_input:Record<string,unknown>}|null}>('SELECT runspell.claim_runtime_run($1) AS value',[runId]))[0]?.value;
  if(!run)return {status:'not_claimed'};
  let remote:Awaited<ReturnType<typeof steelBrowser>>|undefined;
  let status='failed';
  let diagnosticCode: string | null = null;
  let lease=false;
  try{
    if (invalidTriggerInput(run.definition,run.trigger_input)) {
      diagnosticCode='INVALID_TRIGGER_INPUT';
      return {status};
    }
    lease=(await query<{value:boolean}>('SELECT runspell.runtime_worker_lease($1,false) AS value',[runId]))[0]!.value;
    if(!lease)throw new Error('CONNECTION_BUSY');
    const records=(await query<{value:Array<{id:string;kind:'browser'|'api';origin:string;envelope:string}>}>('SELECT runspell.runtime_worker_connections($1) AS value',[runId]))[0]!.value;
    const policy:CompilePolicy={workspaceId:run.definition.workspaceId,allowedOrigins:options.allowedOrigins,connections:records.map(record=>({id:`connection_${record.id.replaceAll('-','')}`,workspaceId:run.definition.workspaceId,kind:record.kind,scopes:record.kind==='browser'?['browser:read','browser:write']:record.origin==='https://generativelanguage.googleapis.com'?['ai:generate']:['api:request']}))};
    const artifacts=new PrivateArtifactStore(options.artifactDirectory);
    const adapters=connectorAdapters({workspace:run.workspace_id,artifacts,allowedOrigins:options.allowedOrigins,approvedEmailRecipients:options.approvedEmailRecipients,connection:async id=>{const record=records.find(record=>`connection_${record.id.replaceAll('-','')}`===id);if(!record)throw new Error('CONNECTION_NOT_VERIFIED');return {origin:record.origin,secret:openCredential(record.envelope,options.key,run.workspace_id,record.id)};}});
    if(options.geminiModel)Object.assign(adapters,aiAdapters({model:options.geminiModel,freeAllowanceVerified:options.freeAllowanceVerified,connectionKey:async id=>{const record=records.find(record=>record.origin==='https://generativelanguage.googleapis.com'&&`connection_${record.id.replaceAll('-','')}`===id);if(!record)throw new Error('AI_CONNECTION_NOT_VERIFIED');return openCredential(record.envelope,options.key,run.workspace_id,record.id);}}));
    adapters['human.approval']=async(node,inputs)=>{
      const hash=createHash('sha256').update(JSON.stringify([run.definition,node.id,inputs])).digest('hex');
      const decision=(await query<{value:string}>('SELECT runspell.runtime_worker_approval($1,$2,$3,$4) AS value',[runId,node.id,hash,node.config.expiresInSeconds]))[0]!.value;
      if(decision==='pending')throw new AwaitingApproval();
      return {approved:decision==='approved'};
    };
    if(run.definition.nodes.some(node=>node.actionType.startsWith('browser.'))){
      if(!options.steelKey)throw new Error('STEEL_NOT_CONFIGURED');
      const browserIds=new Set(run.definition.nodes.filter(node=>node.actionType.startsWith('browser.')).map(node=>node.connectionId));
      if(browserIds.size!==1)throw new Error('MULTIPLE_BROWSER_ACCOUNTS_UNSUPPORTED');
      const browserConnection=records.find(record=>record.kind==='browser'&&browserIds.has(`connection_${record.id.replaceAll('-','')}`));
      if(!browserConnection)throw new Error('BROWSER_CONNECTION_NOT_VERIFIED');
      z.strictObject({}).parse(JSON.parse(openCredential(browserConnection.envelope,options.key,run.workspace_id,browserConnection.id)));
      const browserOrigins=options.allowedOrigins.filter(origin=>origin===browserConnection.origin);
      if(!browserOrigins.length)throw new Error('DESTINATION_NOT_ALLOWED');
      const trackSession = async (id: string, closed: boolean) => {
        await query('SELECT runspell.runtime_worker_session($1,$2,$3)', [runId, id, closed]);
      };
      remote=await steelBrowser({
        key:options.steelKey,allowedOrigins:browserOrigins,readOnly:run.mode==='read_only',
        freeAllowanceVerified:options.freeAllowanceVerified,networkPolicyVerified:options.networkPolicyVerified,
        onSession:id=>trackSession(id,false),onReleased:id=>trackSession(id,true),
      });
      Object.assign(adapters,browserAdapters(remote.page,run.workspace_id,artifacts,browserOrigins));
    }
    const secrets=records.map(record=>openCredential(record.envelope,options.key,run.workspace_id,record.id));
    for(const [type,adapter]of Object.entries(adapters))adapters[type]=async(...args)=>{const output=await adapter(...args);assertSafeOutput(output,secrets);return output;};
    const result=await executeWorkflow(run.definition,policy,{
      read:async nodeId=>(await query<{value:Checkpoint|null}>('SELECT runspell.runtime_worker_read($1,$2) AS value',[runId,nodeId]))[0]?.value??null,
      write:async(nodeId,value)=>{await query('SELECT runspell.runtime_worker_save($1,$2,$3)',[runId,nodeId,value]);},
      cancelled:async()=>(await query<{value:boolean}>('SELECT runspell.runtime_worker_cancelled($1) AS value',[runId]))[0]!.value,
    },adapters,run.mode,run.trigger_input);
    status=result.status;
    diagnosticCode='code' in result ? result.code ?? null : null;
  }catch(error){
    if(error instanceof Error && error.message==='STEEL_CLEANUP_FAILED'){
      status='needs_attention';diagnosticCode='SESSION_CLEANUP_FAILED';
    }else{status='failed';diagnosticCode=executionDiagnostic(error);}
  }
  finally{
    try{await remote?.release();}catch{status='needs_attention';diagnosticCode='SESSION_CLEANUP_FAILED';}
    if(lease&&status!=='needs_attention')await query('SELECT runspell.runtime_worker_lease($1,true)',[runId]);
    await query('SELECT runspell.finish_runtime_run($1,$2,$3)',[runId,status,diagnosticCode]);
  }
  return {status};
}
