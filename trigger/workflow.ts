import { task } from '@trigger.dev/sdk';
import { Pool } from 'pg';
import { z } from 'zod';
import { resolve } from 'node:path';
import { runPersistedWorkflow } from '../server/src/runtime/worker.js';

export const workflowTask=task({id:'runspell-workflow',maxDuration:300,retry:{maxAttempts:1},run:async(payload:unknown)=>{
  const {runId}=z.object({runId:z.uuid()}).parse(payload);
  if(process.env.RUNSPELL_FREE_ALLOWANCE_VERIFIED!=='true'||process.env.RUNSPELL_ENABLE_LIVE!=='true')throw new Error('FREE_ALLOWANCE_NOT_VERIFIED');
  const key=Buffer.from(process.env.RUNSPELL_CREDENTIAL_KEY??'','base64');
  if(key.length!==32)throw new Error('CREDENTIAL_KEY_NOT_CONFIGURED');
  const pool=new Pool({connectionString:process.env.RUNSPELL_MOCK_DATABASE_URL,max:2});
  try{return await runPersistedWorkflow(pool,runId,{key,artifactDirectory:resolve(process.env.RUNSPELL_ARTIFACT_DIRECTORY??'.runtime/artifacts'),allowedOrigins:(process.env.RUNSPELL_ALLOWED_ORIGINS??'').split(',').map(value=>value.trim()).filter(Boolean),steelKey:process.env.STEEL_API_KEY,geminiKey:process.env.GEMINI_API_KEY,geminiModel:process.env.GEMINI_MODEL,freeAllowanceVerified:true,networkPolicyVerified:process.env.RUNSPELL_NETWORK_POLICY_VERIFIED==='true',approvedEmailRecipients:(process.env.RUNSPELL_APPROVED_EMAIL_RECIPIENTS??'').split(',').filter(Boolean)});}
  finally{await pool.end();}
}});

