import { useEffect, useRef, useState } from 'react';
import type { Workflow } from '../../shared/index';
import { workflowFingerprint } from '../../shared/fingerprint';
import { api } from './live-client';
export type RemoteDraft = {id:string;revision:number;definition:Workflow};
type States=Record<string,{status:string;durationMs?:number;attempt?:number}>;
type Props={onStates?:(states:States)=>void;workspace:string;remote:RemoteDraft|null;save:()=>Promise<RemoteDraft>;selectedId?:string;current:Workflow;notice:(text:string)=>void};
type Run={id:string;status:string;mode?:string;steps?:Array<{node_id:string;status:string;attempt:number}>};
const terminal=new Set(['succeeded','failed','cancelled','rejected','expired','needs_attention']);
export function ConnectedControls(props:Props){
 const [mode,setMode]=useState<'read_only'|'controlled_write'>('read_only'),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[active,setActive]=useState<{id:string;graph:string;revision:number}|null>(null),[run,setRun]=useState<Run|null>(null),[resume,setResume]=useState(0);
 const latest=useRef(props);latest.current=props;
 const locked=useRef(false);
 const pendingKey=useRef<string|null>(null);
 const [runInputs,setRunInputs]=useState('{}');
 const root=`/workspaces/${props.workspace}/runtime`;
 useEffect(()=>{setActive(null);setRun(null);setConfirmed(false);pendingKey.current=null;},[props.workspace,props.remote?.id]);
 useEffect(()=>{
  if(!run||terminal.has(run.status))return;
  let stopped=false,timer:ReturnType<typeof setTimeout>,failures=0;
  const controller=new AbortController();
  const poll=async()=>{try{const result=await api(`${root}/runs/${run.id}`,{signal:controller.signal});if(stopped)return;const digest=await workflowFingerprint(latest.current.current);if(stopped)return;if(result.workflowDigest===digest)props.onStates?.(Object.fromEntries((result.steps??[]).map((step:{node_id:string;status:string;attempt:number})=>[step.node_id,{status:step.status,attempt:step.attempt}])));else props.onStates?.({});setRun(result);failures=0;if(terminal.has(result.status))return;}catch(error){if(stopped)return;if(++failures>=5){props.notice(`Run polling stopped: ${(error as Error).message}. Reconnect to inspect the actual outcome.`);return;}}if(!stopped)timer=setTimeout(poll,document.hidden?10000:Math.min(2000*2**failures,10000));};
  timer=setTimeout(poll,1000);return()=>{stopped=true;clearTimeout(timer);controller.abort();};
 },[run?.id,run?.status,props.workspace,resume]);
 async function action(work:()=>Promise<void>){if(locked.current)return;locked.current=true;setBusy(true);try{await work();}catch(error){props.notice((error as Error).message);}finally{locked.current=false;setBusy(false);}}
 function sameContext(graph:string,workspace:string){if(latest.current.workspace!==workspace||JSON.stringify(latest.current.current)!==graph)throw new Error('The draft or workspace changed. Review the current version before retrying.');}
 async function activate(){const graph=JSON.stringify(props.current),workspace=props.workspace;const draft=await props.save();sameContext(graph,workspace);const result=await api(`${root}/workflows/${draft.id}/activate`,{method:'POST',body:JSON.stringify({expectedRevision:draft.revision,mode})});sameContext(graph,workspace);setActive({id:draft.id,graph,revision:draft.revision});props.notice(`Activated immutable revision ${draft.revision} in ${result.mode} mode. No run started.`);}
 async function start(){
   if(!active)throw new Error('Activate a reviewed version first.');
   sameContext(active.graph,props.workspace);
   const inputs: unknown = JSON.parse(runInputs);
   if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) throw new Error('Run inputs must be a JSON object.');
   const key=pendingKey.current??crypto.randomUUID();pendingKey.current=key;
   const result=await api(`${root}/workflows/${active.id}/runs`,{method:'POST',headers:{'Idempotency-Key':key},body:JSON.stringify({inputs})});
   if(latest.current.workspace!==props.workspace)return;
   setRun(result);pendingKey.current=null;props.notice(`Run ${result.id} accepted. Acceptance is not completion.`);
 }
 async function testNode(testMode:'validate'|'read_only'){if(!props.selectedId)throw new Error('Select a node first.');const graph=JSON.stringify(props.current),workspace=props.workspace;const draft=await props.save();sameContext(graph,workspace);const result=await api(`/workspaces/${workspace}/workflows/${draft.id}/nodes/${props.selectedId}/test`,{method:'POST',body:JSON.stringify({expectedRevision:draft.revision,mode:testMode})});sameContext(graph,workspace);props.notice(testMode==='validate'?`Node validation: ${result.status??'completed'}. No external action executed.`:`Read-only node test: ${result.status??'completed'}; evidence ${result.evidence??'not supplied'}.`);}
 async function download(){if(!run)return;const result=await api(`${root}/runs/${run.id}/receipt`);const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download=`run-${run.id}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return <section className="studio-panel" aria-label="Authorized execution controls"><h3>Execution toolbar</h3><p>Live actions require configured server gates, verified connections, approved test targets and $0 additional spend.</p><label>Execution mode<select value={mode} onChange={e=>{setMode(e.target.value as typeof mode);setConfirmed(false);setActive(null);}} disabled={busy}><option value="read_only">Read-only live</option><option value="controlled_write">Controlled test writes</option></select></label><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I reviewed this workflow, its permissions and test destinations; all providers are within verified free allowances.{mode==='controlled_write'?' I authorize the displayed controlled test writes.':''}</label><label>Manual run inputs (JSON)<textarea value={runInputs} onChange={event=>setRunInputs(event.target.value)} disabled={busy||!!run&&!terminal.has(run.status)} maxLength={16000}/></label><div className="studio-button-row"><button type="button" disabled={busy||!confirmed||!props.workspace} onClick={()=>action(activate)}>Activate reviewed version</button><button type="button" disabled={busy||!confirmed||!active||active.graph!==JSON.stringify(props.current)||!!run&&!terminal.has(run.status)} onClick={()=>action(start)}>{run?'Start another manual run':'Start manual run'}</button><button type="button" disabled={busy||!props.selectedId} onClick={()=>action(()=>testNode('validate'))}>Validate selected node</button><button type="button" disabled={busy||!confirmed||!props.selectedId} onClick={()=>action(()=>testNode('read_only'))}>Test selected node read-only</button></div>{active&&<p>Active revision {active.revision}{active.graph!==JSON.stringify(props.current)?' · Draft has changed; activate again before a new run.':''}</p>}{run&&<><p role="status">Run {run.id}: {run.status}</p><ul>{run.steps?.map(step=><li key={step.node_id}>{step.node_id}: {step.status} · Attempt {step.attempt}</li>)}</ul><div className="studio-button-row"><button type="button" disabled={busy||terminal.has(run.status)} onClick={()=>action(async()=>{const result=await api(`${root}/runs/${run.id}/cancel`,{method:'POST',body:'{}'});props.notice(`Cancellation requested. Server reports ${result.status}; already completed effects are not undone.`);setResume(x=>x+1);})}>Cancel run</button><button type="button" onClick={()=>setResume(x=>x+1)}>Reconnect run state</button><button type="button" disabled={busy} onClick={()=>action(download)}>Download actual receipt</button></div></>}</section>;
}
