import assert from 'node:assert/strict';
import { test } from 'node:test';
import { invoiceWorkflow } from '../../fixtures/m0/invoice.js';
import { actionRegistry, type ActionType } from '../../shared/index.js';
import { executeMockWorkflow } from '../src/mock-execution.js';
import { buildMockReceipt } from '../src/flight-recorder.js';

test('the invoice simulation follows the approval branch and emits typed synthetic outputs', () => {
  const result = executeMockWorkflow(invoiceWorkflow);
  assert.equal(result.evidence, 'simulated');
  assert.deepEqual(result.steps.map(({ nodeId }) => nodeId), [
    'open_portal', 'read_invoice', 'check_amount', 'approve_invoice', 'download_invoice', 'notify_team',
  ]);
  for (const { actionType, output, outcome } of result.steps) {
    assert.equal(outcome, 'simulated');
    assert.deepEqual(actionRegistry[actionType as ActionType].output.parse(output), output);
  }
  assert.deepEqual(result.metrics, {
    durationMs: result.metrics.durationMs,
    attemptCount: 1,
    stepCount: 6,
    simulatedStepCount: 6,
    skippedStepCount: 0,
  });
  assert.ok(Number.isInteger(result.metrics.durationMs) && result.metrics.durationMs >= 0);
  assert.ok(result.steps.every(({ status, attempt, durationMs }) =>
    status === 'succeeded' && attempt === 1 && Number.isInteger(durationMs) && durationMs >= 0));
  assert.deepEqual(result.steps[2].output, { result: true });
  assert.deepEqual(result.steps[3].output, { approved: true });
  assert.notEqual(result.steps[0].output?.url, invoiceWorkflow.nodes[0].config.url);
});

test('the false branch skips approval and executes the joined download once', () => {
  const workflow = structuredClone(invoiceWorkflow);
  const condition = workflow.nodes.find((node) => node.id === 'check_amount')!;
  condition.inputs.value = { kind: 'literal', value: 50_000 };
  const { steps } = executeMockWorkflow(workflow);

  assert.deepEqual(steps.find(({ nodeId }) => nodeId === 'check_amount')?.output, { result: false });
  assert.deepEqual(steps.find(({ nodeId }) => nodeId === 'approve_invoice'), {
    nodeId: 'approve_invoice', actionType: 'human.approval', outcome: 'skipped',
    status: 'skipped', attempt: 1, durationMs: 0,
  });
  assert.deepEqual(steps.filter(({ nodeId }) => nodeId === 'download_invoice').map(({ outcome }) => outcome), ['simulated']);
  assert.equal(steps.find(({ nodeId }) => nodeId === 'notify_team')?.outcome, 'simulated');
});

test('invalid graphs and unknown actions fail before a simulated result is returned', () => {
  const invalidEdge = structuredClone(invoiceWorkflow);
  invalidEdge.edges[0].target = 'missing_node';
  assert.throws(() => executeMockWorkflow(invalidEdge), { code: 'INVALID_EDGE' });

  const invalidAction = structuredClone(invoiceWorkflow);
  invalidAction.nodes[0].actionType = 'unknown.action';
  assert.throws(() => executeMockWorkflow(invalidAction), { code: 'UNSUPPORTED_ACTION' });
});

test('legacy mock results receive safe metrics while inconsistent new metrics are rejected', () => {
  const run = {
    id: '4e8b282b-ff0e-49c5-9537-87bfd593fa50',
    workflowId: '4d880bd4-1cc3-4328-aba4-63f990ae1b9a',
    mode: 'mock' as const,
    status: 'succeeded' as const,
    createdAt: new Date('2026-11-26T09:00:00.000Z'),
    finishedAt: new Date('2026-11-26T09:00:01.000Z'),
    result: {
      evidence: 'simulated',
      steps: [{ nodeId: 'open_portal', actionType: 'browser.navigate', outcome: 'simulated', output: { url: 'https://mock.example' } }],
    },
  };
  const version = { id: 'c68d4ac2-6380-4552-85a4-827e4dc13e00', number: 1, draftRevision: 0 };
  const legacy = buildMockReceipt(run, version);
  assert.equal(legacy.metrics, undefined);
  assert.deepEqual(legacy.timeline[1], {
    kind: 'step', nodeId: 'open_portal', actionType: 'browser.navigate', outcome: 'simulated',
    outputFields: ['url'],
  });

  const inconsistent = {
    ...run,
    result: {
      ...run.result,
      metrics: { durationMs: 1, attemptCount: 1, stepCount: 1, simulatedStepCount: 0, skippedStepCount: 1 },
    },
  };
  assert.throws(() => buildMockReceipt(inconsistent, version), /metrics do not match/);
});
