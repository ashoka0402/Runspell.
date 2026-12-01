import { z } from 'zod';

const text = z.string().max(140);
const fields = z.array(text).max(100);
export const runEventSchema = z.object({
  kind: text,
  at: text.optional(),
  nodeId: text.optional(),
  edgeId: text.optional(),
  sourceId: text.optional(),
  targetId: text.optional(),
  branch: z.enum(['true', 'false']).optional(),
  status: text.optional(),
  durationMs: z.number().nonnegative().nullish().transform(value => value ?? undefined),
  attempt: z.number().int().positive().optional(),
  inputFields: fields.optional(),
  outputFields: fields.optional(),
  diagnosticCode: text.optional(),
});

const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const receiptSchema = z.object({
  runId: text,
  mode: text,
  workflowDigest: digest.optional(),
  timeline: z.array(runEventSchema).max(10000),
  run: z.object({ version_id: text.optional(), source: text.optional() }).optional(),
});

export const liveRunSchema = z.object({
  id: z.uuid(), status: text, mode: text, workflowDigest: digest,
  source: text.optional(), version_id: text.optional(),
});

const cursor = z.union([z.string().regex(/^\d{1,19}$/), z.number().int().nonnegative()]).transform(String);
export const eventPageSchema = z.object({
  nextCursor: cursor,
  events: z.array(z.object({ at: text, event: runEventSchema })).max(500),
});

export type RunEvent = z.infer<typeof runEventSchema>;
type NodeEvidence = Pick<RunEvent, 'durationMs' | 'attempt' | 'inputFields' | 'outputFields' | 'diagnosticCode'> & { status: string };
export type RunEvidence = {
  runId?: string;
  versionId?: string;
  source?: string;
  status?: string;
  mode?: string;
  workflowDigest?: string;
  versionMatches?: boolean;
  tracking?: 'polling' | 'retrying' | 'paused' | 'complete';
  timeline: RunEvent[];
  nodes: Record<string, NodeEvidence>;
  edges: Record<string, {sourceId: string; targetId: string; branch?: 'true' | 'false'}>;
};

export const EMPTY_RUN_EVIDENCE: RunEvidence = { timeline: [], nodes: {}, edges: {} };

export function projectRunEvidence(metadata: Omit<RunEvidence, 'nodes' | 'edges'>): RunEvidence {
  const nodes: RunEvidence['nodes'] = Object.create(null);
  const edges: RunEvidence['edges'] = Object.create(null);
  let status = metadata.status;
  for (const item of metadata.timeline) {
    if (item.kind === 'run' && item.status && !metadata.status) status = item.status;
    if (!metadata.versionMatches) continue;
    if (item.kind === 'step' && item.nodeId && item.status) {
      nodes[item.nodeId] = {
        status: item.status, durationMs: item.durationMs, attempt: item.attempt,
        inputFields: item.inputFields, outputFields: item.outputFields, diagnosticCode: item.diagnosticCode,
      };
    } else if (item.kind === 'edge' && item.edgeId && item.sourceId && item.targetId) {
      edges[item.edgeId] = { sourceId: item.sourceId, targetId: item.targetId, branch: item.branch };
    }
  }
  return { ...metadata, status, nodes, edges };
}

export function describeRunEvent(event: RunEvent): string {
  if (event.kind === 'edge') return `Traversed ${event.sourceId ?? '?'} → ${event.targetId ?? '?'}${event.branch ? ` (${event.branch} branch)` : ''}`;
  return [event.nodeId ?? event.kind, event.status, event.diagnosticCode].filter(Boolean).join(' · ');
}

const terminalStates=new Set(['succeeded','failed','cancelled','rejected','expired','needs_attention']);
export function liveMotion(evidence?:RunEvidence,replay=false){return !!evidence?.runId && evidence.versionMatches===true && !replay && evidence.tracking==='polling' && !!evidence.status && !terminalStates.has(evidence.status);}
