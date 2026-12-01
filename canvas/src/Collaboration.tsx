import {useEffect,useRef,useState} from 'react';
import {CompilePolicySchema,type CompilePolicy,type Workflow} from '../../shared/index';
import {SharedGraphSchema,SharedStateSchema,stableContent,mergeSharedGraphs,validateSharedGraph,type SharedGraph,type SharedPoint,type Participant} from '../../shared/collaboration';
import {api} from './live-client';

type Props={workspace:string;graph:SharedGraph;selectedId:string;cursor:SharedPoint|null;blocked:boolean;onRemote:(graph:SharedGraph,policy:CompilePolicy)=>boolean;onPeers:(peers:Participant[])=>void;onActive:(active:boolean)=>void;connect:()=>void};
type Room={id:string;workspace:string;revision:number;baseline:SharedGraph;policy:CompilePolicy};
type Conflict={remote:SharedGraph;revision:number};
export function Collaboration(props:Props){
 const [room,setRoom]=useState<Room|null>(null),[joinId,setJoinId]=useState(''),[busy,setBusy]=useState(false),[status,setStatus]=useState(''),[conflict,setConflict]=useState<Conflict|null>(null),[expanded,setExpanded]=useState(false),[peers,setPeers]=useState<Participant[]>([]);
 const [sessionId]=useState(()=>crypto.randomUUID());
 const latest=useRef(props);latest.current=props;
 const current=useRef<Room|null>(null),pending=useRef<Conflict|null>(null),starting=useRef(false),generation=useRef(0);
 const root=(workspace:string)=>'/workspaces/'+workspace+'/collaboration';
 const wire=(revision:number,graph?:SharedGraph)=>({afterRevision:revision,sessionId,cursor:latest.current.cursor,selectedId:latest.current.selectedId||null,...(graph?{graph}:{})});
 function update(next:Room|null){current.current=next;setRoom(next);latest.current.onActive(!!next);}
 function markConflict(value:Conflict|null){pending.current=value;setConflict(value);}
 function publishPeers(value:Participant[]){setPeers(value);latest.current.onPeers(value);}
 async function leave(){
   if(!current.current)return;
   const prior=current.current;generation.current++;update(null);markConflict(null);publishPeers([]);setStatus('Left room. Your local draft is retained.');
   // Presence also expires on disconnect, so leaving need not block local editing.
   void api(root(prior.workspace)+'/'+prior.id+'/leave',{method:'POST',body:JSON.stringify({sessionId})}).catch(()=>{});
 }
 async function policy(workspace:string){
   const catalog=await api('/workspaces/'+workspace+'/node-catalog');
   return CompilePolicySchema.parse({workspaceId:'workspace_'+workspace.replaceAll('-',''),allowedOrigins:catalog.allowedOrigins,connections:catalog.connections??[]});
 }
 function validate(graph:SharedGraph,p:CompilePolicy){return validateSharedGraph(graph,p.allowedOrigins,p.connections.map(c=>c.id));}
 async function start(create:boolean){
   if(starting.current||current.current||!props.workspace||props.blocked)return;
   if(!create&&!/^[0-9a-f-]{36}$/i.test(joinId.trim())){setStatus('Enter a valid room ID.');return;}
   if(!confirm(create?'Share this draft, including its saved input values, with authorized workspace editors? Do not share credentials or sensitive literals.':'Join the shared draft? Your current local canvas will be replaced only after successful authorization. Export or open a blank canvas first if needed.'))return;
   starting.current=true;setBusy(true);setStatus('Connecting…');
   const workspace=props.workspace,before=stableContent(props.graph),epoch=++generation.current;
   try{
     const p=await policy(workspace);
     let id:string,revision:number,graph:SharedGraph;
     if(create){const result=await api(root(workspace),{method:'POST',body:JSON.stringify({graph:validate(props.graph,p)})});id=result.id;revision=result.revision;graph=SharedGraphSchema.parse(result.graph);}
     else{id=joinId.trim();const result=SharedStateSchema.parse(await api(root(workspace)+'/'+id+'/sync',{method:'POST',body:JSON.stringify(wire(-1))}));if(!result.graph)throw Error('Missing shared graph');revision=result.revision;graph=result.graph;}
     if(epoch!==generation.current||latest.current.workspace!==workspace||latest.current.blocked||stableContent(latest.current.graph)!==before)throw Error('Local canvas changed. Retry to avoid overwriting edits.');
     validate(graph,p);
     if(!latest.current.onRemote(graph,p))throw Error('Shared graph could not be saved to the local canvas.');
     update({id,workspace,revision,baseline:graph,policy:p});markConflict(null);setStatus('Connected · shared draft');setExpanded(true);
   }catch(error){setStatus((error as Error).message);}finally{starting.current=false;setBusy(false);}
 }
 useEffect(()=>{
   if(!room)return;
   const epoch=generation.current;let cancelled=false,timer:ReturnType<typeof setTimeout>|undefined;let failures=0;
   const controller=new AbortController();
   async function tick(){
     const state=current.current;if(cancelled||!state||epoch!==generation.current)return;
     if(latest.current.workspace!==state.workspace){await leave();return;}
     const local=latest.current.graph,localKey=stableContent(local),baselineKey=stableContent(state.baseline);
     const changed=localKey!==baselineKey;
     const sending=changed&&!latest.current.blocked&&!pending.current;
     try{
       if(sending)validate(local,state.policy);
       const result=SharedStateSchema.parse(await api(root(state.workspace)+'/'+state.id+'/sync',{method:'POST',body:JSON.stringify(wire(state.revision,sending?local:undefined)),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])}));
       if(cancelled||epoch!==generation.current)return;
       publishPeers(result.participants);failures=0;
       if(result.graph){
         const remote=result.graph,now=latest.current.graph,nowKey=stableContent(now);
         if(sending&&!result.conflict){
           // A local edit made during the request remains dirty against the acknowledged snapshot.
           current.current={...state,revision:result.revision,baseline:remote};markConflict(null);
         }else if(result.revision!==state.revision){
           if(latest.current.blocked||pending.current){markConflict({remote,revision:result.revision});}
           else{
             const merged=nowKey===baselineKey?remote:mergeSharedGraphs(state.baseline,now,remote);
             try{
               if(!merged)throw Error('Overlapping edits');
               validate(merged,state.policy);
               if(!latest.current.onRemote(merged,state.policy))throw Error('Local draft not saved');
               current.current={...state,revision:result.revision,baseline:remote};markConflict(null);
             }catch{markConflict({remote,revision:result.revision});}
           }
         }
       }
       if(!pending.current)setStatus('Connected · '+(result.participants.length+1)+' editor(s)');
       else setStatus('Sync paused · review conflicting edits');
     }catch(error){if(cancelled)return;failures++;setStatus('Sync paused · '+(error as Error).message+'. Local edits are retained.');publishPeers([]);}
     if(!cancelled)timer=setTimeout(()=>void tick(),failures?Math.min(8000,1000*2**Math.min(failures,3)):1000);
   }
   void tick();return()=>{cancelled=true;controller.abort();if(timer)clearTimeout(timer);};
 },[room?.id,room?.workspace]);
 useEffect(()=>()=>{generation.current++;},[]);
 function acceptRemote(){
   const state=current.current,value=pending.current;if(!state||!value||latest.current.blocked)return;
   if(!confirm('Replace local conflicting edits with the shared version?'))return;
   if(latest.current.onRemote(value.remote,state.policy)){current.current={...state,revision:value.revision,baseline:value.remote};markConflict(null);setStatus('Loaded shared version.');}
 }
 return <div className="canvas-collaboration">
   <button className="collaboration-toggle" type="button" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{room?'Share · '+(peers.length+1):'Collaborate'}</button>
   {expanded&&<section className="collaboration-popover" aria-label="Collaboration">
     <h3>Shared canvas</h3>
     <p>Workspace editors only. Graph changes and presence sync approximately once per second. Runs and credentials are not shared by this panel.</p>
     {!props.workspace?<button type="button" onClick={props.connect}>Connect workspace</button>:room?<><label>Room ID<input readOnly value={room.id}/></label><button type="button" onClick={()=>void navigator.clipboard.writeText(room.id).then(()=>setStatus('Room ID copied. Share it with a workspace editor.')).catch(()=>setStatus('Select and copy the room ID.'))}>Copy room ID</button><p>{peers.map(p=>p.label).join(' · ')||'No other editors connected'}</p>{conflict&&<div className="collaboration-conflict" role="alert"><p>Shared and local edits overlap, or the Inspector has unsaved changes. Save or discard manual edits, then choose.</p><button type="button" disabled={props.blocked} onClick={acceptRemote}>Load shared version</button><button type="button" onClick={()=>void leave()}>Keep local and leave</button></div>}<button type="button" onClick={()=>void leave()}>Leave room</button></>:<><button type="button" disabled={busy||props.blocked} onClick={()=>void start(true)}>Share current canvas</button><label>Join room ID<input value={joinId} onChange={e=>setJoinId(e.target.value)} placeholder="Room UUID"/></label><button type="button" disabled={busy||props.blocked||!joinId.trim()} onClick={()=>void start(false)}>Join room</button></>}
     <p role="status">{status}</p>
   </section>}
 </div>;
}
export function graphForSharing(workflow:Workflow,positions:SharedGraph['positions']):SharedGraph{
 const {id:_id,workspaceId:_workspaceId,...definition}=workflow;
 return {definition,positions:Object.fromEntries(Object.entries(positions).filter(([id])=>definition.nodes.some(n=>n.id===id)))};
}
