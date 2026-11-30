import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { actionRegistry, type ActionType, type Workflow } from '../../shared/index.js';
import type { InWorkspace } from './runtime/routes.js';

export function registerNodeTests(app: FastifyInstance, inWorkspace: InWorkspace) {
  app.post('/api/v1/workspaces/:wid/workflows/:id/nodes/:nodeId/test', async (request, reply) => {
    const { wid, id, nodeId } = z.object({ wid: z.uuid(), id: z.uuid(), nodeId: z.string().max(64) }).parse(request.params);
    const body = z.strictObject({ expectedRevision: z.int().nonnegative(), mode: z.enum(['validate', 'read_only']), inputs: z.record(z.string(), z.json()).optional() }).parse(request.body);
    reply.header('Cache-Control', 'private, no-store');
    return inWorkspace(request, wid, true, async client => {
      const row = (await client.query<{ draft_revision: number; draft_definition: Workflow }>('SELECT draft_revision,draft_definition FROM runspell.workflows WHERE workspace_id=$1 AND id=$2', [wid, id])).rows[0];
      if (!row) return reply.code(404).send({ code: 'WORKFLOW_NOT_FOUND' });
      if (row.draft_revision !== body.expectedRevision) return reply.code(409).send({ code: 'REVISION_CONFLICT' });
      const node = row.draft_definition.nodes.find(node => node.id === nodeId);
      if (!node || !Object.hasOwn(actionRegistry, node.actionType)) return reply.code(404).send({ code: 'NODE_NOT_FOUND' });
      const action = actionRegistry[node.actionType as ActionType];
      action.config.parse(node.config);
      const inputs = action.input.parse(body.inputs ?? Object.fromEntries(Object.entries(node.inputs).map(([key, binding]) => [key, binding.kind === 'literal' ? binding.value : undefined]))) as Record<string, unknown>;
      if (body.mode === 'validate') return { scope: 'individual_node', mode: 'validate', evidence: 'validation_only', externalOutcome: 'not_attempted' };
      let output: unknown;
      switch (node.actionType) {
        case 'condition.compare': output = { result: (inputs.value as number) > (node.config.threshold as number) }; break;
        case 'output.return': output = { data: inputs.data }; break;
        case 'data.transform': output = { data: Object.fromEntries(Object.entries(node.config.mappings as Record<string, string>).map(([target, source]) => [target, (inputs.data as Record<string, unknown>)[source]])) }; break;
        case 'data.to_rows': output = { rows: [(node.config.columns as string[]).map(column => (inputs.data as Record<string, unknown>)[column])] }; break;
        default: return reply.code(503).send({ code: 'NODE_TEST_ADAPTER_NOT_CONFIGURED' });
      }
      return { scope: 'individual_node', mode: 'read_only', evidence: 'observed', externalOutcome: 'not_attempted', output: action.output.parse(output) };
    });
  });
}
