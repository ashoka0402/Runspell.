import { randomUUID,createHash } from 'node:crypto';
import { actionRegistry, compileWorkflow, nodeHasExternalWrite, type ActionType, type CompilePolicy, type Workflow, type WorkflowEdge, type WorkflowNode } from '../../../shared/index.js';
import { assertSafeOutput } from './security.js';

export type Checkpoint = { status: 'running' | 'succeeded' | 'needs_attention' | 'failed' | 'awaiting_approval'; operationId: string; inputHash?:string; output?: Record<string, unknown>; diagnosticCode?:string; edgeIds?:string[] };
export interface ExecutionStore {
  read(nodeId: string): Promise<Checkpoint | null>;
  write(nodeId: string, checkpoint: Checkpoint): Promise<void>;
  cancelled(): Promise<boolean>;
}
export type ActionAdapter = (node: WorkflowNode, inputs: Record<string, unknown>, operationId: string, signal: AbortSignal) => Promise<Record<string, unknown>>;
export class AwaitingApproval extends Error {}

const safeDiagnostics = new Set([
  'MISSING_CONNECTIONS', 'WRITE_NOT_AUTHORIZED', 'ADAPTER_NOT_CONFIGURED', 'SECRET_OUTPUT_REJECTED',
  'CONNECTION_BUSY', 'CONNECTION_NOT_VERIFIED', 'CONNECTION_ORIGIN_MISMATCH', 'DESTINATION_NOT_ALLOWED',
  'DESTINATION_NOT_PUBLIC', 'PROVIDER_REQUEST_FAILED', 'AI_PROVIDER_FAILED', 'AI_CONNECTION_NOT_VERIFIED',
  'STEEL_NOT_CONFIGURED', 'LIVE_BROWSER_GATE_BLOCKED', 'STEEL_SESSION_FAILED', 'STEEL_BROWSER_SETUP_FAILED',
  'BROWSER_CONNECTION_NOT_VERIFIED', 'MULTIPLE_BROWSER_ACCOUNTS_UNSUPPORTED', 'DOWNLOAD_FAILED', 'ARTIFACT_TOO_LARGE',
]);

export function executionDiagnostic(error: unknown): string {
  if (!(error instanceof Error)) return 'EXECUTION_FAILED';
  if (error.name === 'TimeoutError' || error.name === 'AbortError' || error.message === 'REQUEST_TIMEOUT') return 'ACTION_TIMEOUT';
  if (error.name === 'ZodError') return 'SCHEMA_VALIDATION_FAILED';
  return safeDiagnostics.has(error.message) ? error.message : 'EXECUTION_FAILED';
}

export function invalidTriggerInput(workflow: Workflow, inputs: Record<string, unknown>) {
  for (const node of workflow.nodes) {
    const action = actionRegistry[node.actionType as ActionType];
    if (!action) continue;
    for (const [name, binding] of Object.entries(node.inputs)) {
      if (binding.kind !== 'trigger') continue;
      const schema = action.input.shape[name as keyof typeof action.input.shape] as import('zod').ZodType | undefined;
      if (!schema?.safeParse(Object.hasOwn(inputs, binding.field) ? inputs[binding.field] : undefined).success) return node.id;
    }
  }
}

/** Caller holds exclusive execution ownership; durable store must commit before resolving writes. */
export async function executeWorkflow(input: unknown, policy: CompilePolicy, store: ExecutionStore, adapters: Partial<Record<ActionType, ActionAdapter>>, mode: 'read_only' | 'controlled_write', triggerInputs: Record<string, unknown> = {}) {
  const { workflow, order, connectionRequirements } = compileWorkflow(input, policy);
  if (connectionRequirements.length) throw new Error('MISSING_CONNECTIONS');
  const invalidNode = invalidTriggerInput(workflow, triggerInputs);
  if (invalidNode) return { status: 'failed' as const, code: 'INVALID_TRIGGER_INPUT', nodeId: invalidNode };
  const outputs = new Map<string, Record<string, unknown>>();
  const reached = new Map<string, WorkflowEdge[]>([[order[0]!, []]]);
  const deadline = Date.now() + workflow.budget.maxDurationSeconds * 1000;
  for (const nodeId of order) {
    const path = reached.get(nodeId);
    if (!path) continue;
    if (await store.cancelled()) return { status: 'cancelled' as const };
    if (Date.now() >= deadline) return { status: 'failed' as const, code: 'RUN_TIMEOUT' };
    const node = workflow.nodes.find(node => node.id === nodeId)!;
    const actionType = node.actionType as ActionType;
    const action = actionRegistry[actionType];
    const write = nodeHasExternalWrite(node);
    if (write && mode !== 'controlled_write') throw new Error('WRITE_NOT_AUTHORIZED');
    const previous = await store.read(nodeId);
    if (previous?.status === 'needs_attention' || previous?.status === 'running' && write) return { status: 'needs_attention' as const, nodeId };
    const inputs = action.input.parse(Object.fromEntries(Object.entries(node.inputs).map(([key,binding]) => [key,
      binding.kind === 'literal' ? binding.value : binding.kind === 'trigger' ? triggerInputs[binding.field] : outputs.get(binding.nodeId)?.[binding.field],
    ]))) as Record<string,unknown>;
    const inputHash=createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
    if(previous?.status==='succeeded'&&(write||node.actionType==='human.approval')&&previous.inputHash!==inputHash)return {status:'needs_attention' as const,nodeId};
    if(previous?.status==='succeeded'&&['browser.click','browser.fill'].includes(node.actionType))return {status:'needs_attention' as const,nodeId};
    // Rebuild only approved read-only browser prerequisites after a durable wait.
    let output = previous?.status === 'succeeded' && !(node.actionType.startsWith('browser.')&&!write) && !['condition.compare','data.transform','data.to_rows','output.return'].includes(node.actionType) ? previous.output : undefined;
    if (!output) {
      const checkpoint = { operationId: previous?.operationId ?? randomUUID(), inputHash };
      await store.write(nodeId, { ...checkpoint, status: 'running', edgeIds: path.map(edge => edge.id) });
      try {
        if (actionType === 'condition.compare') output = { result: (inputs.value as number) > (node.config.threshold as number) };
        else if (actionType === 'output.return') output = { data: inputs.data };
        else if (adapters[actionType]) output = await adapters[actionType]!(node,inputs,checkpoint.operationId,AbortSignal.timeout(Math.max(1,Math.min(30000,deadline-Date.now()))));
        else throw new Error('ADAPTER_NOT_CONFIGURED');
        output = action.output.parse(output) as Record<string,unknown>;
        assertSafeOutput(output);
      } catch (error) {
        if(error instanceof AwaitingApproval){
          await store.write(nodeId, {...checkpoint,status:'awaiting_approval'});
          return {status:'awaiting_approval' as const,nodeId};
        }
        const status = write ? 'needs_attention' : 'failed';
        await store.write(nodeId,{...checkpoint,status,diagnosticCode:executionDiagnostic(error)});
        return { status, nodeId };
      }
      if(previous?.status==='succeeded'&&node.actionType.startsWith('browser.')&&!write&&previous.output&&JSON.stringify(previous.output)!==JSON.stringify(output)){
        await store.write(nodeId,{...checkpoint,status:'needs_attention',diagnosticCode:'BROWSER_STATE_CHANGED'});
        return {status:'needs_attention' as const,nodeId};
      }
      await store.write(nodeId,{...checkpoint,status:'succeeded',output});
    }
    outputs.set(nodeId,output);
    if (actionType === 'human.approval' && output.approved !== true) return { status: 'failed' as const, code: 'APPROVAL_REJECTED' };
    for (const edge of workflow.edges) {
      if (edge.source !== nodeId || edge.branch !== undefined && edge.branch !== String(output.result)) continue;
      const path = reached.get(edge.target);
      if (path) path.push(edge);
      else reached.set(edge.target, [edge]);
    }
  }
  return { status: 'succeeded' as const };
}
