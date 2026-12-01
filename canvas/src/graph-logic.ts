import { actionRegistry, type ActionType, type Workflow, type WorkflowEdge, type WorkflowNode } from '../../shared/index.js';

export type Point = {x:number;y:number};
export type FlowLink = {source:string;target:string;sourceHandle?:string|null;targetHandle?:string|null};
export const branchHandle=(branch:NonNullable<WorkflowEdge['branch']>)=>'branch:'+branch;

function reaches(workflow:Workflow,from:string,to:string):boolean {
  const pending=[from],seen=new Set<string>();
  while(pending.length){const id=pending.pop()!;if(id===to)return true;if(seen.has(id))continue;seen.add(id);for(const edge of workflow.edges)if(edge.source===id)pending.push(edge.target);}
  return false;
}

// An output is guaranteed only if every incoming path to the consumer crosses its producer.
// For incomplete drafts with multiple roots this is deliberately conservative.
export function guaranteedUpstream(workflow:Workflow,target:string):WorkflowNode[]{
  const byId=new Map(workflow.nodes.map(node=>[node.id,node]));
  const cache=new Map<string,Set<string>>(),visiting=new Set<string>();
  function ancestors(id:string):Set<string>{
    if(visiting.has(id)||!byId.has(id))throw new Error('Invalid graph');
    const cached=cache.get(id);if(cached)return cached;
    visiting.add(id);
    const parents=[...new Set(workflow.edges.filter(edge=>edge.target===id).map(edge=>edge.source))];
    const paths=parents.map(parent=>new Set([parent,...ancestors(parent)]));
    const result=new Set(paths.length?[...paths[0]!].filter(source=>paths.every(path=>path.has(source))):[]);
    visiting.delete(id);cache.set(id,result);return result;
  }
  try{const ids=ancestors(target);return workflow.nodes.filter(node=>ids.has(node.id));}catch{return [];}
}
export function compatibleOutput(source:WorkflowNode,output:string,target:WorkflowNode,input:string):boolean{
  const sourceSchema=actionRegistry[source.actionType as ActionType]?.manifest.outputSchema.properties as Record<string,{type?:string}>|undefined;
  const targetSchema=actionRegistry[target.actionType as ActionType]?.manifest.inputSchema.properties as Record<string,{type?:string}>|undefined;
  // Match the compiler's type comparison; unknown/untyped JSON ports require manual mapping.
  const a=sourceSchema?.[output]?.type,b=targetSchema?.[input]?.type;
  return !!a&&a===b;
}

export function connectionPlan(workflow:Workflow,link:FlowLink):{edge?:Omit<WorkflowEdge,'id'>;binding?:{nodeId:string;input:string;field:string}}|null{
  const source=workflow.nodes.find(n=>n.id===link.source),target=workflow.nodes.find(n=>n.id===link.target);
  if(!source||!target||source.id===target.id)return null;
  const from=link.sourceHandle??'',to=link.targetHandle??'';
  const outgoing=workflow.edges.filter(e=>e.source===source.id);
  if(from.startsWith('output:')||to.startsWith('input:')){
    if(!from.startsWith('output:')||!to.startsWith('input:'))return null;
    const field=from.slice(7),input=to.slice(6);
    if(!compatibleOutput(source,field,target,input))return null;
    // Binding data is separate from control flow: never choose a condition branch implicitly.
    const binding={nodeId:source.id,input,field};
    if(guaranteedUpstream(workflow,target.id).some(n=>n.id===source.id))return {binding};
    if(source.actionType==='condition.compare'||outgoing.length||reaches(workflow,target.id,source.id))return null;
    const edge={source:source.id,target:target.id};
    const next={...workflow,edges:[...workflow.edges,{id:'prospective_edge',...edge}]};
    return guaranteedUpstream(next,target.id).some(n=>n.id===source.id)?{edge,binding}:null;
  }
  if(to!==''&&to!=='flow-in')return null;
  if(reaches(workflow,target.id,source.id))return null;
  if(source.actionType==='condition.compare'){
    const branch=from==='branch:true'?'true':from==='branch:false'?'false':undefined;
    if(!branch||outgoing.some(e=>e.branch===branch))return null;
    return {edge:{source:source.id,target:target.id,branch}};
  }
  if(from!==''&&from!=='flow-out'||outgoing.length)return null;
  return {edge:{source:source.id,target:target.id}};
}
export function applyConnection(workflow:Workflow,link:FlowLink,edgeId:string):Workflow|null{
  const plan=connectionPlan(workflow,link);if(!plan)return null;
  const next=structuredClone(workflow);
  if(plan.edge)next.edges.push({id:edgeId,...plan.edge});
  if(plan.binding){const target=next.nodes.find(n=>n.id===link.target)!;target.inputs[plan.binding.input]={kind:'output',nodeId:plan.binding.nodeId,field:plan.binding.field};}
  return next;
}
export function insertOnEdge(workflow:Workflow,edgeId:string,node:WorkflowNode,newEdgeId:string):Workflow|null{
  if(workflow.nodes.some(n=>n.id===node.id)||workflow.edges.some(e=>e.id===newEdgeId))return null;
  // An inserted condition needs two explicit branch targets; do not guess a second path.
  if(node.actionType==='condition.compare')return null;
  const next=structuredClone(workflow),edge=next.edges.find(e=>e.id===edgeId);if(!edge)return null;
  const target=edge.target;edge.target=node.id;next.nodes.push(node);next.edges.push({id:newEdgeId,source:node.id,target});return next;
}
export function freePosition(positions:Record<string,Point>,wanted:Point):Point{
  for(let i=0;i<60;i++){
    const p={x:wanted.x+(i%3)*280,y:wanted.y+Math.floor(i/3)*200};
    if(Object.values(positions).every(q=>Math.abs(q.x-p.x)>=250||Math.abs(q.y-p.y)>=180))return p;
  }
  return {x:wanted.x,y:Math.max(wanted.y,...Object.values(positions).map(p=>p.y+200))};
}
