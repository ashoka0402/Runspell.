import {test} from 'node:test';
import assert from 'node:assert/strict';
import {invoiceWorkflow,invoicePolicy} from '../../fixtures/m0/invoice.js';
import {configurationInput,configurationProposal,nodeConfigurationBody} from '../../server/src/node-configuration.js';

const node={...structuredClone(invoiceWorkflow.nodes[0]!),config:{},inputs:{}};
const workflow={...structuredClone(invoiceWorkflow),nodes:[node],edges:[]};
const {id:_id,workspaceId:_workspace,...definition}=workflow;
const candidate=(config:Record<string,string>,extra:Record<string,unknown>={})=>({status:'candidate',definition:{...definition,nodes:[{...node,config,...extra}]},assumptions:[]});

test('configuration prompt uses selected schema and redacts saved literals and credentials',()=>{
 const prior={...node,config:{url:'https://portal.example/private-canary'},connectionId:'connection_secret_canary'};
 const input=configurationInput({...workflow,nodes:[prior]},prior,'Open the invoice',invoicePolicy.allowedOrigins);
 assert.equal((input.catalog as unknown[]).length,1);
 assert.match(input.prompt,/Configure ONLY/);
 assert.doesNotMatch(JSON.stringify(input),/private-canary|connection_secret_canary/);
 assert.equal(nodeConfigurationBody.safeParse({workflow,nodeId:node.id,prompt:'Open invoice',freeAllowanceConfirmed:false}).success,false);
});

test('node proposals work on incomplete drafts without changing action identity or connections',()=>{
 const accepted=configurationProposal(candidate({url:'https://portal.example/invoice/42'}),node,invoicePolicy.allowedOrigins);
 assert.equal(accepted.status,'node_configuration');
 if(accepted.status!=='node_configuration')throw Error('Expected configuration');
 assert.equal(accepted.node.id,node.id);
 assert.deepEqual(accepted.node.config,{url:'https://portal.example/invoice/42'});
 assert.deepEqual(node.config,{});
 assert.throws(()=>configurationProposal(candidate({url:'https://unapproved.example/'}),node,invoicePolicy.allowedOrigins),/Destination/);
 assert.throws(()=>configurationProposal(candidate({url:'https://portal.example/'},{connectionId:'connection_fake'}),node,invoicePolicy.allowedOrigins),/identity/);
 assert.throws(()=>configurationProposal(candidate({url:'https://portal.example/'},{id:'different'}),node,invoicePolicy.allowedOrigins),/identity/);
 assert.throws(()=>configurationProposal(candidate({url:'https://portal.example/'},{inputs:{unexpected:{kind:'literal',value:'x'}}}),node,invoicePolicy.allowedOrigins),/input/);
 const extra=candidate({url:'https://portal.example/'});
 extra.definition.nodes.push({...node,id:'another',config:{url:'https://portal.example/'}});
 assert.throws(()=>configurationProposal(extra,node,invoicePolicy.allowedOrigins),/graph/);
 assert.deepEqual(configurationProposal({status:'clarification',message:'Which approved URL?'},node,invoicePolicy.allowedOrigins),{status:'clarification',message:'Which approved URL?'});
});
