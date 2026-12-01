import { compileWorkflow } from '../../shared/index.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStudioDocument, importWorkflow, replaceCanvasGraph, saveStudio, loadStudio } from '../../studio/model.js';
import { invoiceWorkflow, invoicePolicy } from '../../fixtures/m0/invoice.js';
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

test('unconfigured local nodes survive draft storage but cannot compile or bypass destination policy', () => {
  const initial=createStudioDocument();
  const workflow=structuredClone(initial.snapshot.workflow);
  workflow.nodes=[{id:'node_open',label:'Open webpage',actionType:'browser.navigate',actionVersion:1,config:{},inputs:{}}];
  const draft=replaceCanvasGraph(initial,workflow,{node_open:{x:80,y:80}});
  let raw:string|null=null;
  const storage={getItem:()=>raw,setItem:(_key:string,value:string)=>{raw=value;}};
  saveStudio(storage,draft,null);
  const restored=loadStudio(storage)!;
  assert.deepEqual(restored.snapshot.workflow.nodes,workflow.nodes);
  assert.throws(()=>compileWorkflow(restored.snapshot.workflow,invoicePolicy));
  const configured=structuredClone(workflow);
  configured.nodes[0]!.config={url:'https://portal.example/invoice/known'};
  const edited=replaceCanvasGraph(restored,configured,restored.positions);
  assert.equal(compileWorkflow(edited.snapshot.workflow,invoicePolicy).workflow.nodes[0]!.config.url,'https://portal.example/invoice/known');
  configured.nodes[0]!.config={url:'https://unapproved.example/'};
  assert.throws(()=>replaceCanvasGraph(edited,configured,edited.positions),/destination/i);
});
