import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStudioDocument, replaceCanvasGraph } from '../../studio/model.js';
import { invoiceWorkflow } from '../../fixtures/m0/invoice.js';
test('canvas edits preserve identity, increment revision, and reject cycles', () => {
  const initial = createStudioDocument();
  const workflow = { ...structuredClone(invoiceWorkflow), id: initial.snapshot.workflow.id };
  const next = replaceCanvasGraph(initial, workflow, { open_portal: { x: 20, y: 40 } });
  assert.equal(next.snapshot.revision, initial.snapshot.revision + 1);
  assert.equal(next.snapshot.status, 'idle');
  assert.deepEqual(next.positions.open_portal, { x: 20, y: 40 });
  assert.throws(() => replaceCanvasGraph(next, { ...workflow, id: 'different' }, {}), /identity/);
  assert.throws(() => replaceCanvasGraph(next, { ...workflow, edges: [...workflow.edges, { id: 'cycle', source: 'notify_team', target: 'open_portal' }] }, {}), /cycle/);
  assert.throws(() => replaceCanvasGraph(next, { ...workflow, edges: [{ id: 'missing', source: 'absent', target: 'open_portal' }] }, {}), /endpoint/);
});

test('layout-only changes keep semantic revision and generation identity', () => {
 const initial=createStudioDocument();
 const positioned=replaceCanvasGraph(initial,initial.snapshot.workflow,{});
 assert.equal(positioned.snapshot.revision,initial.snapshot.revision);
 assert.equal(positioned.snapshot.generationId,initial.snapshot.generationId);
});

