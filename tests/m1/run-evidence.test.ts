import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventPageSchema, liveMotion, projectRunEvidence, receiptSchema, runEventSchema } from '../../canvas/src/run-evidence';

test('only explicit traversal events highlight edges, even when both branches share a target', () => {
  const timeline = [
    {kind:'step',nodeId:'compare',status:'succeeded',attempt:1,durationMs:2},
    {kind:'edge',edgeId:'low',sourceId:'compare',targetId:'return',branch:'false'},
    {kind:'step',nodeId:'return',status:'running',attempt:1,durationMs:null},
  ].map(event => runEventSchema.parse(event));
  const replay = projectRunEvidence({timeline,versionMatches:true});
  assert.deepEqual(Object.keys(replay.edges), ['low']);
  assert.equal(replay.edges.low?.branch, 'false');
  assert.equal(replay.nodes.return?.durationMs, undefined);
  assert.equal(Object.keys(projectRunEvidence({timeline:[timeline[0]!,timeline[2]!],versionMatches:true}).edges).length, 0);
  const mismatch = projectRunEvidence({timeline,versionMatches:false});
  assert.equal(Object.keys(mismatch.edges).length, 0);
  assert.equal(Object.keys(mismatch.nodes).length, 0);
  assert.equal(mismatch.timeline.length, 3);
});

test('live cursors preserve bigint representation and replay schemas discard raw payloads', () => {
  const timeline = [{kind:'step',nodeId:'return',status:'failed',inputFields:['data'],diagnosticCode:'INPUT_INVALID',rawInput:'private'}];
  const page = eventPageSchema.parse({nextCursor:'9007199254740993',events:[{at:'now',event:timeline[0]}]});
  assert.equal(page.nextCursor, '9007199254740993');
  assert.ok(!('rawInput' in page.events[0]!.event));
  const receipt = receiptSchema.parse({mode:'read_only',runId:'test',timeline});
  assert.equal(receipt.timeline[0]?.diagnosticCode, 'INPUT_INVALID');
  assert.deepEqual(receipt.timeline[0]?.inputFields, ['data']);
});

test('live motion requires matching active runtime evidence, and stops for retry, pause, completion and replay',()=>{
  const timeline=[runEventSchema.parse({kind:'step',nodeId:'return',status:'running'})];
  const live=projectRunEvidence({runId:'run',status:'running',versionMatches:true,tracking:'polling',timeline});
  assert.equal(liveMotion(live),true);
  assert.equal(liveMotion(live,true),false);
  for(const tracking of ['retrying','paused','complete'] as const)assert.equal(liveMotion({...live,tracking}),false);
  for(const status of ['succeeded','failed','cancelled','rejected','expired','needs_attention'])assert.equal(liveMotion({...live,status}),false);
  assert.equal(liveMotion({...live,versionMatches:false}),false);
  assert.equal(liveMotion({...live,runId:undefined}),false);
});
