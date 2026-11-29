import { z } from 'zod';
import { actionRegistry, IdentifierSchema, type ActionType } from '../../shared/index.js';

type RecordedRun = {
  id: string;
  workflowId: string;
  mode: 'mock';
  status: 'accepted' | 'succeeded' | 'failed' | 'cancelled';
  createdAt: Date;
  finishedAt: Date | null;
  result: unknown;
};

type WorkflowVersion = { id: string; number: number; draftRevision: number };

type Event =
  | { kind: 'accepted'; at: string }
  | { kind: 'step'; nodeId: string; actionType: string; outcome: 'simulated' | 'skipped'; status?: 'succeeded' | 'skipped'; attempt?: 1; durationMs?: number; outputFields: string[] }
  | { kind: 'finished'; at: string; status: 'succeeded' | 'failed' | 'cancelled' };

const step = z.object({
  nodeId: IdentifierSchema,
  actionType: z.string(),
  outcome: z.enum(['simulated', 'skipped']),
  status: z.enum(['succeeded', 'skipped']).optional(),
  attempt: z.literal(1).optional(),
  durationMs: z.int().nonnegative().optional(),
  output: z.unknown().optional(),
});
const metrics = z.object({
  durationMs: z.int().nonnegative(),
  attemptCount: z.literal(1),
  stepCount: z.int().min(1).max(50),
  simulatedStepCount: z.int().nonnegative().max(50),
  skippedStepCount: z.int().nonnegative().max(50),
});
const mockResult = z.object({ evidence: z.literal('simulated'), steps: z.array(step).min(1).max(50), metrics: metrics.optional() });
const failureResult = z.object({ evidence: z.literal('simulated'), code: z.unknown().optional() });

function stepEvents(result: unknown): { events: Event[]; metrics?: z.infer<typeof metrics> } {
  const parsed = mockResult.parse(result);
  const { steps } = parsed;
  const events: Event[] = parsed.steps.map(({ nodeId, actionType, outcome, status, attempt, durationMs, output }) => {
    if (!Object.hasOwn(actionRegistry, actionType)) throw new Error('Unknown recorded action');
    const expectedStatus = outcome === 'skipped' ? 'skipped' : 'succeeded';
    if (status !== undefined && status !== expectedStatus) throw new Error('Recorded mock step status does not match its outcome');
    const fields = outcome === 'simulated'
      ? Object.keys(actionRegistry[actionType as ActionType].output.parse(output))
      : [];
    return {
      kind: 'step', nodeId, actionType, outcome, outputFields: fields,
      ...(status !== undefined && { status }),
      ...(attempt !== undefined && { attempt }),
      ...(durationMs !== undefined && { durationMs }),
    };
  });
  const simulatedStepCount = steps.filter(({ outcome }) => outcome === 'simulated').length;
  if (parsed.metrics) {
    if (parsed.metrics.stepCount !== steps.length
      || parsed.metrics.simulatedStepCount !== simulatedStepCount
      || parsed.metrics.skippedStepCount !== steps.length - simulatedStepCount
      || steps.some(({ status, attempt, durationMs }) => status === undefined || attempt === undefined || durationMs === undefined)) {
      throw new Error('Recorded mock metrics do not match its steps');
    }
  }
  return { events, metrics: parsed.metrics };
}

export function buildMockReceipt(run: RecordedRun, workflowVersion: WorkflowVersion) {
  const acceptedAt = run.createdAt.toISOString();
  const finishedAt = run.finishedAt?.toISOString() ?? null;
  const timeline: Event[] = [{ kind: 'accepted', at: acceptedAt }];
  let runMetrics: z.infer<typeof metrics> | undefined;
  let failureCode: 'INVALID_MOCK_WORKFLOW' | 'MOCK_RUN_FAILED' | undefined;

  if (run.status !== 'accepted') {
    if (!finishedAt) throw new Error('Finished run has no finish timestamp');
    if (run.status === 'succeeded') {
      const recorded = stepEvents(run.result);
      timeline.push(...recorded.events);
      runMetrics = recorded.metrics;
    } else if (run.status === 'failed') {
      const { code } = failureResult.parse(run.result);
      failureCode = code === 'INVALID_MOCK_WORKFLOW' ? code : 'MOCK_RUN_FAILED';
    } else {
      const { code } = failureResult.parse(run.result);
      if (code !== 'MOCK_RUN_CANCELLED') throw new Error('Cancelled run has an invalid result');
    }
    timeline.push({ kind: 'finished', at: finishedAt, status: run.status });
  }

  return {
    schemaVersion: 1,
    runId: run.id,
    workflowId: run.workflowId,
    workflowVersion,
    mode: run.mode,
    status: run.status,
    evidence: run.status === 'accepted' ? 'pending' : 'simulated',
    externalOutcome: 'not_attempted',
    acceptedAt,
    finishedAt,
    timeline,
    ...(runMetrics && { metrics: runMetrics }),
    ...(failureCode && { failureCode }),
  };
}
