import { actionRegistry, compileWorkflow, WorkflowSchema, type ActionType } from '../../shared/index.js';
import { performance } from 'node:perf_hooks';

type MockStep = {
  nodeId: string;
  actionType: string;
  outcome: 'simulated' | 'skipped';
  status: 'succeeded' | 'skipped';
  attempt: 1;
  durationMs: number;
  output?: Record<string, unknown>;
};

const simulatedOutputs: Partial<Record<ActionType, Record<string, unknown>>> = {
  'browser.navigate': { url: 'https://mock.example/invoice' },
  'browser.read_invoice': { invoiceId: 'MOCK-INV-001', amount: 64_000 },
  'human.approval': { approved: true },
  'browser.download': { artifactId: 'mock-artifact' },
  'api.request': { status: 200, externalId: 'mock-notification' },
};

export function executeMockWorkflow(input: unknown): {
  evidence: 'simulated';
  steps: MockStep[];
  metrics: { durationMs: number; attemptCount: 1; stepCount: number; simulatedStepCount: number; skippedStepCount: number };
} {
  const executionStartedAt = performance.now();
  const snapshot = WorkflowSchema.parse(input);
  // Revalidate the activated graph for simulation. No destination is contacted.
  const allowedOrigins = new Set<string>();
  for (const { config } of snapshot.nodes) {
    if (typeof config.url === 'string') allowedOrigins.add(new URL(config.url).origin);
  }
  const { workflow, order } = compileWorkflow(snapshot, {
    workspaceId: snapshot.workspaceId, allowedOrigins: [...allowedOrigins], connections: [],
  });
  const nodes = new Map(workflow.nodes.map((node) => [node.id, node]));
  const reachable = new Set([order[0]]);
  const outputs = new Map<string, Record<string, unknown>>();
  const steps: MockStep[] = [];

  for (const nodeId of order) {
    const node = nodes.get(nodeId)!;
    const actionType = node.actionType as ActionType;
    if (!reachable.has(nodeId)) {
      steps.push({ nodeId, actionType, outcome: 'skipped', status: 'skipped', attempt: 1, durationMs: 0 });
      continue;
    }

    const stepStartedAt = performance.now();
    const inputs = Object.fromEntries(Object.entries(node.inputs).map(([field, binding]) => [
      field, binding.kind === 'literal' ? binding.value : binding.kind === 'output' ? outputs.get(binding.nodeId)?.[binding.field] : undefined,
    ]));
    let output: Record<string, unknown>;
    if (actionType === 'condition.compare') {
      const action = actionRegistry[actionType];
      const { value } = action.input.parse(inputs);
      const { threshold } = action.config.parse(node.config);
      output = action.output.parse({ result: value > threshold });
    } else {
      const action = actionRegistry[actionType];
      action.input.parse(inputs);
      if (!simulatedOutputs[actionType]) throw new Error('MOCK_ACTION_UNSUPPORTED');
      output = action.output.parse(simulatedOutputs[actionType]);
    }
    outputs.set(nodeId, output);
    steps.push({
      nodeId, actionType, outcome: 'simulated', status: 'succeeded', attempt: 1,
      durationMs: Math.round(performance.now() - stepStartedAt), output,
    });

    for (const edge of workflow.edges) {
      if (edge.source === nodeId && (edge.branch === undefined || edge.branch === String(output.result))) {
        reachable.add(edge.target);
      }
    }
  }

  const simulatedStepCount = steps.filter(({ outcome }) => outcome === 'simulated').length;
  return {
    evidence: 'simulated', steps,
    metrics: {
      durationMs: Math.round(performance.now() - executionStartedAt),
      attemptCount: 1,
      stepCount: steps.length,
      simulatedStepCount,
      skippedStepCount: steps.length - simulatedStepCount,
    },
  };
}
