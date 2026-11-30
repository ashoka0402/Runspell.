import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generationEvents } from '../../server/src/generation-events.js';
import { invoiceWorkflow } from '../../fixtures/m0/invoice.js';

test('authoring replay derives stable ordered candidate events, never execution progress', () => {
  const result = { status: 'ready', proposal: { definition: invoiceWorkflow } };
  const events = generationEvents('generation', result);
  assert.deepEqual(events, generationEvents('generation', result));
  assert.deepEqual(events.map(event => event.id), events.map((_, index) => index + 1));
  assert.equal(events.filter(event => event.type === 'candidate.node').length, invoiceWorkflow.nodes.length);
  assert.equal(events.filter(event => event.type === 'candidate.edge').length, invoiceWorkflow.edges.length);
  assert.equal(events.at(-1)?.type, 'planning.ready');
  for (const status of ['running', 'cancelled', 'failed', 'clarification', 'unsupported']) {
    assert.equal(generationEvents('generation', { status }).filter(event => event.type.startsWith('candidate')).length, 0);
  }
});
