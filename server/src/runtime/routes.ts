import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { sealCredential, openCredential, secureRequest } from './security.js';
import { registerExecutionRoutes } from './execution-routes.js';
import { registerTriggerRoutes } from './triggers.js';

export type InWorkspace = <T>(request: FastifyRequest, workspace: string, write: boolean, work: (client: PoolClient, actor: string) => Promise<T>) => Promise<T>;
export type RuntimeOptions = { inWorkspace: InWorkspace; allowedOrigins: readonly string[]; encryptionKey?: Buffer; artifactDirectory?:string; approvedEmailRecipients?:string[]; liveEnabled?: boolean; webhookPool?:import('pg').Pool; dispatch?: (runId:string,key?:string)=>Promise<void>; verifyBrowser?: (origin: string, url: string, selector: string) => Promise<void> };
export function registerRuntimeRoutes(app: FastifyInstance, options: RuntimeOptions) {
  registerExecutionRoutes(app,options);
  registerTriggerRoutes(app,options);
  const route = '/api/v1/workspaces/:wid/connections/:id';
  const path = z.object({ wid: z.uuid(), id: z.uuid() });
  app.post(`${route}/credentials`, async (request, reply) => {
    const { wid, id } = path.parse(request.params);
    const { secret } = z.strictObject({ secret: z.string().min(1).max(16384) }).parse(request.body);
    if (!options.encryptionKey) return reply.code(503).send({ code: 'CREDENTIAL_ENCRYPTION_NOT_CONFIGURED' });
    const envelope = sealCredential(secret, options.encryptionKey, wid, id);
    const attached = await options.inWorkspace(request, wid, true, async client => {
      const record = await client.query('SELECT id FROM runspell.connections WHERE workspace_id=$1 AND id=$2 AND revoked_at IS NULL FOR UPDATE', [wid,id]);
      if (!record.rowCount) return false;
      await client.query('INSERT INTO runspell.runtime_credentials(workspace_id,connection_id,envelope) VALUES($1,$2,$3) ON CONFLICT(workspace_id,connection_id) DO UPDATE SET envelope=EXCLUDED.envelope, verified_at=NULL', [wid,id,envelope]);
      return true;
    });
    return attached ? { status: 'attached', verified: false } : reply.code(404).send({ code: 'CONNECTION_NOT_FOUND' });
  });
  app.post(`${route}/verify`, async (request, reply) => {
    const { wid,id } = path.parse(request.params);
    const { url,controlledWrite,testEmail,expectedSelector } = z.strictObject({ url: z.url(),controlledWrite:z.boolean().default(false),testEmail:z.strictObject({from:z.email(),to:z.email()}).optional(),expectedSelector:z.string().trim().min(1).max(256).optional() }).parse(request.body);
    if (!options.encryptionKey) return reply.code(503).send({ code: 'CREDENTIAL_ENCRYPTION_NOT_CONFIGURED' });
    const key = options.encryptionKey;
    return options.inWorkspace(request,wid,true,async client => {
      const record = await client.query<{ origin: string; envelope: string; kind: 'browser' | 'api' }>('SELECT c.origin,c.kind,s.envelope FROM runspell.connections c JOIN runspell.runtime_credentials s ON s.workspace_id=c.workspace_id AND s.connection_id=c.id WHERE c.workspace_id=$1 AND c.id=$2 AND c.revoked_at IS NULL FOR UPDATE OF c,s',[wid,id]);
      const connection = record.rows[0];
      if (!connection) return reply.code(404).send({ code: 'CONNECTION_NOT_FOUND' });
      if (new URL(url).origin !== connection.origin || !options.allowedOrigins.includes(connection.origin)) return reply.code(422).send({ code: 'UNAPPROVED_ORIGIN' });
      try {
        const secret=openCredential(connection.envelope,key,wid,id);
        if(connection.kind==='browser'){
          if(!options.liveEnabled||!options.verifyBrowser)return reply.code(503).send({code:'BROWSER_VERIFICATION_GATE_BLOCKED'});
          if(!expectedSelector||controlledWrite||testEmail)return reply.code(422).send({code:'BROWSER_READ_ONLY_ASSERTION_REQUIRED'});
          if(!z.strictObject({}).safeParse(JSON.parse(secret)).success)return reply.code(422).send({code:'MANAGED_BROWSER_PROFILE_NOT_QUALIFIED'});
          await options.verifyBrowser(connection.origin,url,expectedSelector);
        }else if(url==='https://api.github.com/user'){
          const response = await secureRequest(url,[connection.origin],{ headers: { Authorization: `Bearer ${secret}`, 'User-Agent':'Runspell', Accept:'application/vnd.github+json' } });
          if(response.status!==200)throw new Error('PROVIDER_REJECTED');
          z.object({login:z.string().min(1),id:z.number().int().positive()}).parse(JSON.parse(response.body));
        }else if(/^https:\/\/sheets\.googleapis\.com\/v4\/spreadsheets\/[A-Za-z0-9_-]+\/values\//.test(url)){
          const authenticated=await secureRequest(url,[connection.origin],{headers:{Authorization:`Bearer ${secret}`}});
          if(authenticated.status!==200)throw new Error('PROVIDER_REJECTED');
          const anonymous=await secureRequest(url,[connection.origin]);
          if(![401,403].includes(anonymous.status))throw new Error('PRIVATE_TEST_SHEET_REQUIRED');
          z.object({range:z.string(),values:z.array(z.array(z.unknown())).optional()}).parse(JSON.parse(authenticated.body));
        }else if(url.startsWith('https://hooks.slack.com/services/')&&secret===url){
          if(!options.liveEnabled||!controlledWrite) return reply.code(422).send({code:'CONTROLLED_TEST_APPROVAL_REQUIRED'});
          const response=await secureRequest(url,[connection.origin],{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:'Runspell authorized test connection check'})});
          if(response.status!==200||response.body.trim()!=='ok')throw new Error('PROVIDER_REJECTED');
        }else if(url==='https://api.resend.com/emails'&&testEmail){
          if(!options.liveEnabled||!controlledWrite||!options.approvedEmailRecipients?.includes(testEmail.to))return reply.code(422).send({code:'CONTROLLED_TEST_APPROVAL_REQUIRED'});
          const response=await secureRequest(url,[connection.origin],{method:'POST',headers:{Authorization:`Bearer ${secret}`,'Content-Type':'application/json','Idempotency-Key':`runspell-verify-${id}`},body:JSON.stringify({from:testEmail.from,to:[testEmail.to],subject:'Runspell authorized test connection check',text:'This message verifies your controlled Runspell connection.'})});
          if(response.status<200||response.status>=300)throw new Error('PROVIDER_REJECTED');z.object({id:z.string().min(1)}).parse(JSON.parse(response.body));
        }else return reply.code(422).send({code:'PROVIDER_VERIFICATION_NOT_CONFIGURED'});
        await client.query('UPDATE runspell.runtime_credentials SET verified_at=clock_timestamp() WHERE workspace_id=$1 AND connection_id=$2',[wid,id]);
        return { status: 'verified', evidence: 'observed', checkedAt: new Date().toISOString() };
      } catch { return reply.code(422).send({ code: 'CONNECTION_VERIFICATION_FAILED' }); }
    });
  });
}
