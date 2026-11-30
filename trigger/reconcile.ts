import { schedules } from '@trigger.dev/sdk';
import { Pool } from 'pg';
import { withDatabaseRole } from '../server/src/database.js';
import { dispatchRuntimeRun } from './dispatch.js';
export const reconcileRuntime=schedules.task({id:'runspell-reconcile-runtime',maxDuration:30,retry:{maxAttempts:1},run:async()=>{
 if(process.env.RUNSPELL_ENABLE_LIVE!=='true'||process.env.RUNSPELL_FREE_ALLOWANCE_VERIFIED!=='true')throw new Error('LIVE_GATE_BLOCKED');
 const pool=new Pool({connectionString:process.env.RUNSPELL_MOCK_DATABASE_URL,max:1});
 try{const pending=await withDatabaseRole(pool,'runspell_mock_worker',async client=>{await client.query('SELECT runspell.reconcile_runtime()');return(await client.query<{value:{id:string;key:string}}>('SELECT runspell.pending_runtime_dispatches() AS value')).rows;});for(const {value}of pending)await dispatchRuntimeRun(value.id,value.key);return {pending:pending.length};}finally{await pool.end();}
}});
