import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { InWorkspace } from './runtime/routes.js';

export function registerOperations(app: FastifyInstance, inWorkspace: InWorkspace) {
  app.get('/api/v1/workspaces/:wid/operations/health', async (request, reply) => {
    const { wid } = z.object({ wid: z.uuid() }).parse(request.params);
    reply.header('Cache-Control', 'private, no-store');
    return inWorkspace(request, wid, false, async client => {
      const counts = (await client.query<{ backlog: string; unknown: string; stale: string; failed: string }>(`SELECT
        count(*) FILTER (WHERE status='accepted') AS backlog,
        count(*) FILTER (WHERE status='needs_attention') AS unknown,
        count(*) FILTER (WHERE status IN ('accepted','running') AND created_at < now()-interval '10 minutes') AS stale,
        count(*) FILTER (WHERE status='failed' AND created_at >= now()-interval '10 minutes') AS failed
        FROM runspell.runtime_runs WHERE workspace_id=$1`, [wid])).rows[0];
      const metrics = { backlog: Number(counts.backlog), unknown: Number(counts.unknown), stale: Number(counts.stale), failed: Number(counts.failed) };
      const thresholds = { backlog: 10, unknown: 1, stale: 1, failed: 5 };
      const alerts = (Object.keys(metrics) as (keyof typeof metrics)[])
        .filter(kind => metrics[kind] >= thresholds[kind]).map(kind => ({ kind, count: metrics[kind] }));
      return { at: new Date().toISOString(), metrics, alerts, scope: 'Runtime database signals; provider usage and session cleanup need separate reconciliation.' };
    });
  });
}
