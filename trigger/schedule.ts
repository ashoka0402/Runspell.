import { schedules } from '@trigger.dev/sdk';
import { Pool } from 'pg';
import { z } from 'zod';
import { withDatabaseRole } from '../server/src/database.js';
import { dispatchRuntimeRun } from './dispatch.js';
export const scheduledWorkflow=schedules.task({id:'runspell-scheduled-workflow',maxDuration:30,retry:{maxAttempts:1},run:async payload=>{
 if(process.env.RUNSPELL_ENABLE_LIVE!=='true'||process.env.RUNSPELL_FREE_ALLOWANCE_VERIFIED!=='true')throw new Error('FREE_ALLOWANCE_NOT_VERIFIED');
 const id=z.uuid().parse(payload.externalId);const occurrence=payload.timestamp.toISOString();
 const pool=new Pool({connectionString:process.env.RUNSPELL_MOCK_DATABASE_URL,max:1});
 try{const runId=await withDatabaseRole(pool,'runspell_mock_worker',async client=>(await client.query<{run:string|null}>('SELECT runspell.admit_runtime_event($1,$2,$3) AS run',[id,occurrence,{scheduledAt:occurrence}])).rows[0]!.run);if(runId)await dispatchRuntimeRun(runId);return {runId};}finally{await pool.end();}
}});
