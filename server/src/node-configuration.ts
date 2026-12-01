import { z } from 'zod';
import { actionRegistry, NodeSchema, WorkflowSchema, type ActionType, type Workflow, type WorkflowNode } from '../../shared/index.js';
import { plannerOutput, promptSchema } from './planner.js';
import type { PlannerInput } from './gemini.js';

export const nodeConfigurationBody = z.strictObject({
  workflow: WorkflowSchema, nodeId: z.string().min(1).max(128),
  prompt: promptSchema.max(1800), freeAllowanceConfirmed: z.literal(true),
});

export function configurationInput(workflow: Workflow, node: WorkflowNode, prompt: string, allowedOrigins: string[]): PlannerInput {
  if (!Object.hasOwn(actionRegistry, node.actionType)) throw new Error('Unsupported action');
  const action = actionRegistry[node.actionType as ActionType];
  // Do not send saved configuration values, literal input values, connection IDs, or run data.
  return {
    task:'node_configuration',
    prompt: [
      'Configure ONLY the selected existing node. Return a candidate definition containing exactly one node with its original ID, label, action type and version. Do not add edges, triggers beyond a manual trigger, credentials, or other actions. This is a partial local configuration suggestion, not a complete executable workflow; conditional branches are configured separately. Include required parameters and input bindings. Missing or ambiguous selectors, URLs, or values require clarification; do not invent them. Preserve existing output bindings by omitting their keys if unchanged. No new output references: users can map them manually. User request:',
      prompt,
    ].join('\n'),
    allowedOrigins,
    catalog: [action.manifest],
    current: {
      name: workflow.name, selectedNodeId: node.id,
      nodes: [{id: node.id, label: node.label, actionType: node.actionType, actionVersion: node.actionVersion,
        configKeys: Object.keys(node.config), inputBindings: Object.fromEntries(Object.entries(node.inputs).map(([key, binding]) => [key, binding.kind === 'output' ? binding : {kind: binding.kind}]))}],
    },
  };
}

export function configurationProposal(raw: unknown, node: WorkflowNode, allowedOrigins: string[]) {
  const answer = plannerOutput.parse(raw);
  if (answer.status !== 'candidate') return answer;
  const proposed = answer.definition.nodes[0];
  if (answer.definition.nodes.length !== 1 || answer.definition.edges.length !== 0 || !proposed ||
      proposed.id !== node.id || proposed.actionType !== node.actionType || proposed.actionVersion !== node.actionVersion ||
      proposed.connectionId !== undefined) throw new Error('Planner changed the selected node identity or graph');
  if (!Object.hasOwn(actionRegistry, node.actionType)) throw new Error('Unsupported action');
  const action = actionRegistry[node.actionType as ActionType];
  const updated = NodeSchema.parse({...node, config: {...node.config, ...proposed.config}, inputs: {...node.inputs, ...proposed.inputs}});
  action.config.parse(updated.config);
  if ('url' in updated.config && !allowedOrigins.includes(new URL(String(updated.config.url)).origin)) throw new Error('Destination not approved');
  const shape = action.input.shape as Record<string, z.ZodType>;
  if (Object.keys(updated.inputs).some(key => !Object.hasOwn(shape,key)) ||
      Object.keys(shape).some(key => !shape[key]!.isOptional() && !Object.hasOwn(updated.inputs,key))) throw new Error('Missing or unsupported input');
  for (const [key,binding] of Object.entries(updated.inputs)) {
    if (binding.kind === 'literal') shape[key]!.parse(binding.value);
    if (binding.kind === 'output' && JSON.stringify(binding) !== JSON.stringify(node.inputs[key])) throw new Error('New output mappings require manual review');
  }
  return {status:'node_configuration' as const, node: updated, assumptions:answer.assumptions};
}
