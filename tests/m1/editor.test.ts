import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStudioDocument, importWorkflow, replaceCanvasGraph } from '../../studio/model.js';
import { invoiceWorkflow } from '../../fixtures/m0/invoice.js';
import { compareGraph, draftContent, readGraphEvents } from '../../canvas/src/authoring-draft.js';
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

test('accepted revisions preserve positions for retained nodes and show semantic changes', () => {
  const initial = createStudioDocument();
  const before = structuredClone(invoiceWorkflow);
  const placed = replaceCanvasGraph(initial, before, { open_portal: { x: 42, y: 90 } });
  const after = structuredClone(before);
  after.nodes[0]!.label = 'Open approved portal';
  const result = importWorkflow(placed, after, placed.snapshot.revision, undefined, true);
  assert.deepEqual(result.positions.open_portal, { x: 42, y: 90 });
  assert.equal(result.snapshot.workflow.nodes[0]!.label, 'Open approved portal');
  assert.equal(compareGraph(before, after).nodes.open_portal, 'changed');
  assert.equal(draftContent(before), draftContent({ ...before, id: 'server_normalized', workspaceId: 'server_workspace' }));
  assert.notEqual(draftContent(before), draftContent(after));
});

test('persisted candidate playback requires contiguous event IDs and matching generation', () => {
  const node = invoiceWorkflow.nodes[0]!;
  const frame = `id: 2\nevent: candidate.node\ndata: ${JSON.stringify({ generationId: 'one', node })}\n\n`;
  assert.deepEqual(readGraphEvents(frame, 1, 'one'), [{ id: 2, node }]);
  assert.throws(() => readGraphEvents(frame, 0, 'one'), /sequence/);
  assert.throws(() => readGraphEvents(frame, 1, 'two'), /another proposal/);
});
