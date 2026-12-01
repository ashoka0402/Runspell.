import assert from 'node:assert/strict';
import {test} from 'node:test';
import {invoiceWorkflow,invoicePolicy} from '../../fixtures/m0/invoice.js';
import {compileWorkflow,type WorkflowNode} from '../../shared/index.js';
import {applyConnection,connectionPlan,freePosition,guaranteedUpstream,insertOnEdge} from '../../canvas/src/graph-logic.js';

test('branches use explicit handles and preserve branch identity through insertion',()=>{
 const graph={...structuredClone(invoiceWorkflow),edges:[] as typeof invoiceWorkflow.edges};
 const source='check_amount',target='download_invoice';
 assert.equal(connectionPlan(graph,{source,target}),null);
 const low=applyConnection(graph,{source,target,sourceHandle:'branch:false',targetHandle:'flow-in'},'false_edge')!;
 assert.equal(low.edges[0]?.branch,'false');
 assert.equal(connectionPlan(low,{source,target:'approve_invoice',sourceHandle:'branch:false'}),null);
 const high=applyConnection(low,{source,target:'approve_invoice',sourceHandle:'branch:true'},'true_edge')!;
 assert.deepEqual(high.edges.map(e=>e.branch),['false','true']);
 const node:WorkflowNode={id:'inserted',label:'Return',actionType:'output.return',actionVersion:1,config:{},inputs:{}};
 const inserted=insertOnEdge(high,'false_edge',node,'after_insert')!;
 assert.deepEqual(inserted.edges.find(e=>e.id==='false_edge'),{id:'false_edge',source,target:'inserted',branch:'false'});
 assert.deepEqual(inserted.edges.find(e=>e.id==='after_insert'),{id:'after_insert',source:'inserted',target});
 assert.equal(insertOnEdge(high,'false_edge',{...node,actionType:'condition.compare'},'after_insert'),null);
 assert.equal(connectionPlan(high,{source:'download_invoice',target:'check_amount'}),null);
});
test('mapping choices are guaranteed ancestors, not merely reachable ancestors',()=>{
 const graph=structuredClone(invoiceWorkflow);
 const sources=guaranteedUpstream(graph,'download_invoice').map(n=>n.id);
 assert.deepEqual(sources,['open_portal','read_invoice','check_amount']);
 assert.ok(!sources.includes('approve_invoice'));
 const binding=applyConnection(graph,{source:'read_invoice',target:'check_amount',sourceHandle:'output:amount',targetHandle:'input:value'},'unused')!;
 assert.equal(binding.edges.length,graph.edges.length);
 assert.deepEqual(binding.nodes.find(n=>n.id==='check_amount')?.inputs.value,{kind:'output',nodeId:'read_invoice',field:'amount'});
 assert.doesNotThrow(()=>compileWorkflow(binding,invoicePolicy));
 assert.equal(connectionPlan(graph,{source:'open_portal',target:'check_amount',sourceHandle:'output:url',targetHandle:'input:value'}),null);
});
test('typed ports can create a direct normal flow and cannot introduce cycles or a second output',()=>{
 const graph={...structuredClone(invoiceWorkflow),edges:[] as typeof invoiceWorkflow.edges};
 const linked=applyConnection(graph,{source:'read_invoice',target:'check_amount',sourceHandle:'output:amount',targetHandle:'input:value'},'direct')!;
 assert.equal(linked.edges.length,1);
 assert.equal(linked.edges[0]?.source,'read_invoice');
 assert.equal(connectionPlan(linked,{source:'read_invoice',target:'download_invoice'}),null);
 assert.equal(connectionPlan(linked,{source:'check_amount',target:'read_invoice',sourceHandle:'branch:true'}),null);
});
test('new click-placed cards avoid occupied positions',()=>{
 const positions={first:{x:80,y:80},second:{x:360,y:80}};
 const p=freePosition(positions,{x:80,y:80});
 assert.ok(Object.values(positions).every(q=>Math.abs(p.x-q.x)>=250||Math.abs(p.y-q.y)>=180));
});
