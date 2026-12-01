import { useEffect, useRef, useState } from 'react';
import { NodeSchema, CompilePolicySchema, type CompilePolicy, type Workflow, type WorkflowNode } from '../../shared/index';
import { api } from './live-client';

type Proposal = {node: WorkflowNode; assumptions: string[]; before: string; workspace: string; tokens?:number};
type Props = {
  workflow: Workflow; node: WorkflowNode; workspace: string; dirty:boolean;
  connect:()=>void;
  apply:(node:WorkflowNode,policy:CompilePolicy,before:string,workspace:string)=>boolean;
};

export function NodeAssistant({workflow,node,workspace,dirty,connect,apply}:Props) {
  const [prompt,setPrompt]=useState('');
  const [free,setFree]=useState(false);
  const [busy,setBusy]=useState(false);
  const [proposal,setProposal]=useState<Proposal|null>(null);
  const [notice,setNotice]=useState('');
  const request=useRef<AbortController|null>(null);
  const before=JSON.stringify(workflow);
  const latest=useRef({before,workspace,dirty});latest.current={before,workspace,dirty};
  useEffect(()=>()=>request.current?.abort(),[]);
  const stale=!!proposal && (proposal.before!==before || proposal.workspace!==workspace || dirty);
  async function suggest(){
    if(!workspace||!free||dirty||!prompt.trim()||request.current)return;
    const controller=new AbortController();request.current=controller;
    setBusy(true);setProposal(null);setNotice('Generating configuration for this node…');
    try{
      const result=await api(`/workspaces/${workspace}/ai/node-configuration`,{
        method:'POST',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(35000)]),
        body:JSON.stringify({workflow,nodeId:node.id,prompt:prompt.trim(),freeAllowanceConfirmed:true}),
      });
      if(controller.signal.aborted)return;
      if(latest.current.before!==before||latest.current.workspace!==workspace||latest.current.dirty)throw new Error('The draft changed. Generate a fresh suggestion.');
      if(result.status!=='node_configuration'){
        setNotice(typeof result.message==='string'?result.message:'No valid configuration returned.');return;
      }
      const candidate=NodeSchema.parse(result.node);
      if(candidate.id!==node.id||candidate.actionType!==node.actionType||candidate.actionVersion!==node.actionVersion||candidate.connectionId!==node.connectionId||candidate.label!==node.label)throw new Error('The suggestion attempted to change node identity.');
      setProposal({node:candidate,assumptions:Array.isArray(result.assumptions)?result.assumptions.filter((item:unknown)=>typeof item==='string'):[],before,workspace,tokens:typeof result.usage?.totalTokens==='number'?result.usage.totalTokens:undefined});
      setNotice('Review the proposed settings. Nothing has been changed.');
    }catch(error){if(!controller.signal.aborted)setNotice((error as Error).message);}
    finally{if(request.current===controller){request.current=null;if(!controller.signal.aborted)setBusy(false);}}
  }
  async function accept(){
    if(!proposal||stale||request.current)return;
    const controller=new AbortController();request.current=controller;setBusy(true);
    try{
      const catalog=await api(`/workspaces/${workspace}/node-catalog`,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});
      if(controller.signal.aborted)return;
      if(latest.current.before!==proposal.before||latest.current.workspace!==proposal.workspace||latest.current.dirty)throw new Error('The draft changed. Generate a fresh suggestion.');
      const policy=CompilePolicySchema.parse({workspaceId:'workspace_'+workspace.replaceAll('-',''),allowedOrigins:catalog.allowedOrigins,connections:catalog.connections??[]});
      if(!apply(proposal.node,policy,proposal.before,workspace))throw new Error('Suggestion could not be saved. Review the draft error.');
      setProposal(null);setNotice('Reviewed node configuration saved. No action was executed.');
    }catch(error){if(!controller.signal.aborted)setNotice((error as Error).message);}
    finally{if(request.current===controller){request.current=null;if(!controller.signal.aborted)setBusy(false);}}
  }
  return <section className="node-ai-assistant" aria-label="AI node configuration">
    <h3><span aria-hidden="true">✦</span> Configure with AI</h3>
    <p>Describe what this action should do. Only this node can change.</p>
    {!workspace?<button type="button" onClick={connect}>Connect workspace in Prompt Studio</button>:<>
      <label>Describe node behavior<textarea value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder="e.g. Open the approved invoice portal…" maxLength={1800} rows={3}/></label>
      <label className="node-ai-consent"><input type="checkbox" checked={free} onChange={e=>setFree(e.target.checked)}/>I verified the Gemini free allowance and disabled paid overages.</label>
      <p className="studio-hint">Do not include passwords, API keys, or sensitive data in the prompt.</p>
      {dirty&&<p role="status">Save your manual edits before asking AI.</p>}
      <button type="button" className="node-ai-generate" disabled={busy||dirty||!free||!prompt.trim()} onClick={()=>void suggest()}>{busy?'Working…':'Suggest configuration'}</button>
    </>}
    {notice&&<p role="status">{notice}</p>}
    {proposal&&<div className="node-ai-review" aria-label="Review AI configuration">
      <h4>Review changes</h4>
      {proposal.tokens!==undefined&&<small>{proposal.tokens} provider tokens reported</small>}
      <div className="node-ai-diff"><strong>Current settings</strong><pre>{JSON.stringify({config:node.config,inputs:node.inputs},null,2)}</pre><strong>Proposed settings</strong><pre>{JSON.stringify({config:proposal.node.config,inputs:proposal.node.inputs},null,2)}</pre></div>
      {proposal.assumptions.length>0&&<ul>{proposal.assumptions.map((item,i)=><li key={i}>{item}</li>)}</ul>}
      {stale&&<p role="alert">This suggestion is stale. Generate another after reviewing the current node.</p>}
      <div className="studio-button-row"><button type="button" className="studio-primary" disabled={busy||stale} onClick={()=>void accept()}>Apply configuration</button><button type="button" disabled={busy} onClick={()=>{setProposal(null);setNotice('Suggestion discarded.');}}>Discard</button></div>
    </div>}
  </section>;
}
