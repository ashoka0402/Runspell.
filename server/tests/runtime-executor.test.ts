import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeWorkflow, type Checkpoint } from '../src/runtime/executor.js';
import type { Workflow, CompilePolicy } from '../../shared/index.js';

const workflow:Workflow={schemaVersion:1,id:'workflow',workspaceId:'workspace',name:'Controlled write',triggers:[{id:'manual',type:'manual'}],nodes:[{id:'send',label:'Send',actionType:'api.request',actionVersion:1,connectionId:'api',config:{url:'https://example.com',method:'POST'},inputs:{invoiceId:{kind:'literal',value:'test'},artifactId:{kind:'literal',value:'artifact'}}}],edges:[],budget:{maxSteps:2,maxDurationSeconds:60,maxCostUsd:1}};
const policy:CompilePolicy={workspaceId:'workspace',allowedOrigins:['https://example.com'],connections:[{id:'api',workspaceId:'workspace',kind:'api',scopes:['api:request']}]};
test('durable intent precedes writes and uncertain outcomes cannot be blindly retried',async()=>{
  const checkpoints=new Map<string,Checkpoint>();let calls=0;
  const store={read:async(id:string)=>checkpoints.get(id)??null,write:async(id:string,value:Checkpoint)=>{checkpoints.set(id,value);},cancelled:async()=>false};
  const adapters={'api.request':async()=>{assert.equal(checkpoints.get('send')?.status,'running');calls++;throw new Error('response lost');}};
  assert.equal((await executeWorkflow(workflow,policy,store,adapters,'controlled_write')).status,'needs_attention');
  assert.equal((await executeWorkflow(workflow,policy,store,adapters,'controlled_write')).status,'needs_attention');assert.equal(calls,1);
});
test('completed writes are reused while read-only execution rejects all writes',async()=>{
  const checkpoints=new Map<string,Checkpoint>();let calls=0;
  const store={read:async(id:string)=>checkpoints.get(id)??null,write:async(id:string,value:Checkpoint)=>{checkpoints.set(id,value);},cancelled:async()=>false};
  const adapters={'api.request':async()=>{calls++;return {status:200,externalId:'verified-id'};}};
  await assert.rejects(executeWorkflow(workflow,policy,store,adapters,'read_only'),/WRITE_NOT_AUTHORIZED/);
  assert.equal((await executeWorkflow(workflow,policy,store,adapters,'controlled_write')).status,'succeeded');
  assert.equal((await executeWorkflow(workflow,policy,store,adapters,'controlled_write')).status,'succeeded');assert.equal(calls,1);
});
test('cancellation is checked before external actions',async()=>{
  const store={read:async()=>null,write:async()=>{throw new Error('should not persist');},cancelled:async()=>true};
  assert.equal((await executeWorkflow(workflow,policy,store,{},'controlled_write')).status,'cancelled');
});

test('invalid trigger input on a later node prevents earlier external writes', async () => {
  const definition: Workflow = {
    ...workflow,
    nodes: [...workflow.nodes, { ...workflow.nodes[0], id: 'later', inputs: { ...workflow.nodes[0].inputs, invoiceId: { kind: 'trigger', field: 'invoice' } } }],
    edges: [{ id: 'send_later', source: 'send', target: 'later' }],
  };
  const store = { read: async () => null, write: async () => assert.fail('No checkpoint should be written'), cancelled: async () => false };
  for (const inputs of [{}, { invoice: 42 }]) {
    const result = await executeWorkflow(definition, policy, store, { 'api.request': async () => assert.fail('No request should be sent') }, 'controlled_write', inputs);
    assert.deepEqual(result, { status: 'failed', code: 'INVALID_TRIGGER_INPUT', nodeId: 'later' });
  }
});
