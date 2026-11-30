import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { InWorkspace } from './runtime/routes.js';

export function registerOperations(app: FastifyInstance, inWorkspace: InWorkspace) {
  app.get('/api/v1/workspaces/:wid/operations/health', async (request, reply) => {
    const { wid } = z.object({ wid: z.uuid() }).parse(request.params);
    reply.header('Cache-Control', 'private, no-store');
    return inWorkspace(request, wid, false, async client => {
      const counts = (await client.query<{ backlog: string; unknown: string; stale: string }>(`SELECT
        count(*) FILTER (WHERE status='accepted') AS backlog,
        count(*) FILTER (WHERE status='needs_attention') AS unknown,
        count(*) FILTER (WHERE status IN ('accepted','running') AND created_at < now()-interval '10 minutes') AS stale
        FROM runspell.runtime_runs WHERE workspace_id=$1`, [wid])).rows[0];
      const metrics = { backlog: Number(counts.backlog), unknown: Number(counts.unknown), stale: Number(counts.stale) };
      const alerts = Object.entries(metrics).filter(([key, value]) => value >= (key === 'backlog' ? 10 : 1)).map(([kind, count]) => ({ kind, count }));
      return { at: new Date().toISOString(), metrics, alerts, scope: 'Runtime database signals; provider usage and session cleanup need separate reconciliation.' };
    });
  });
}
