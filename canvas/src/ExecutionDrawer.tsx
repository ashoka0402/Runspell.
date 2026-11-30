import { useState } from 'react';
import { z } from 'zod';
import { type Workflow } from '../../shared/index';
import { workflowFingerprint } from '../../shared/fingerprint';
import { useEffect, useRef } from 'react';
import { loadEditorPreferences,saveEditorPreferences } from '../../studio/editor-preferences';
const event = z.object({ kind:z.string().max(100), nodeId:z.string().max(100).optional(), status:z.string().max(100).optional(), at:z.string().max(100).optional(), durationMs:z.number().nonnegative().nullish().transform(value=>value??undefined), attempt:z.number().int().positive().optional() });
const receiptSchema = z.object({ runId:z.string().max(100), mode:z.string().max(50), workflowDigest:z.string().regex(/^[a-f0-9]{64}$/).optional(), timeline:z.array(event).max(10000) });
type Receipt = z.infer<typeof receiptSchema>;
export function ExecutionDrawer({workflow, replay}:{workflow:Workflow;replay:(states:Record<string,{status:string;durationMs?:number;attempt?:number}>)=>void}) {
 const [digest,setDigest]=useState('');
 useEffect(()=>{let active=true;setDigest('');void workflowFingerprint(workflow).then(hash=>{if(active)setDigest(hash);}).catch(()=>{});return()=>{active=false;};},[workflow]);
 const [panels]=useState(loadEditorPreferences);
 const drawer=useRef<HTMLElement>(null);
 useEffect(()=>{const element=drawer.current;if(!element)return;let timer:ReturnType<typeof setTimeout>;const observer=new ResizeObserver(()=>{clearTimeout(timer);timer=setTimeout(()=>{if(element.dataset.open==='true')saveEditorPreferences({drawerHeight:Math.min(700,Math.max(80,element.getBoundingClientRect().height))});},250);});observer.observe(element);return()=>{observer.disconnect();clearTimeout(timer);};},[]);
 const [open,setOpen]=useState(panels.drawerOpen),[receipt,setReceipt]=useState<Receipt|null>(null),[cursor,setCursor]=useState(-1),[error,setError]=useState('');
 function show(index:number) {
  setCursor(index);
  const states:Record<string,{status:string;durationMs?:number;attempt?:number}>={};
  if(digest && receipt?.workflowDigest===digest) for(const item of receipt.timeline.slice(0,index+1)) if(item.nodeId && item.status) states[item.nodeId]={status:item.status,durationMs:item.durationMs,attempt:item.attempt};
  replay(states);
 }
 return <section data-open={open} ref={drawer} className="studio-execution-drawer" style={{height:open?panels.drawerHeight:undefined}}><button type="button" aria-expanded={open} onClick={()=>{setOpen(!open);saveEditorPreferences({drawerOpen:!open});}}>Flight Recorder</button>{open&&<div className="studio-panel"><h2>Recorded execution replay</h2><label>Import execution receipt<input type="file" accept="application/json,.json" onChange={async e=>{const file=e.target.files?.[0];if(!file)return;try{if(file.size>2000000)throw new Error('Receipt exceeds 2 MB.');const value=receiptSchema.parse(JSON.parse(await file.text()));setReceipt(value);setCursor(-1);replay({});setError('');}catch{setError('Unsupported receipt. Expected a bounded JSON execution timeline.');}}}/></label>{error&&<p role="alert">{error}</p>}{receipt?<><p>Run {receipt.runId} · {receipt.mode} · Recorded evidence only</p>{(!digest||receipt.workflowDigest!==digest)&&<p>Canvas animation unavailable: the receipt must contain a matching pinned workflow fingerprint. Timeline remains inspectable.</p>}<div className="studio-button-row"><button type="button" disabled={cursor<0} onClick={()=>show(cursor-1)}>Previous event</button><button type="button" disabled={cursor>=receipt.timeline.length-1} onClick={()=>show(cursor+1)}>Next event</button><button type="button" onClick={()=>show(-1)}>Reset replay</button></div><ol>{receipt.timeline.map((item,index)=><li key={index} aria-current={index===cursor?'step':undefined}><button type="button" onClick={()=>show(index)}>{item.at??'Timestamp unavailable'} · {item.nodeId??item.kind} · {item.status??item.kind}</button></li>)}</ol></>:<p>No receipt loaded. No execution progress is fabricated.</p>}<a href="#/runs/recorder">Open full Flight Recorder</a></div>}</section>;
}
