import {z} from 'zod';
import {actionRegistry,IdentifierSchema,type ActionType} from './registry.js';
import {WorkflowSchema} from './workflow.js';

export const SharedPointSchema=z.strictObject({x:z.number().finite().min(-10000).max(10000),y:z.number().finite().min(-10000).max(10000)});
export const SharedGraphSchema=z.strictObject({
  definition:WorkflowSchema.omit({id:true,workspaceId:true}),
  positions:z.record(IdentifierSchema,SharedPointSchema),
});
export type SharedGraph=z.infer<typeof SharedGraphSchema>;
export type SharedPoint=z.infer<typeof SharedPointSchema>;
export const ParticipantSchema=z.strictObject({sessionId:z.uuid(),label:z.string().max(32),cursor:SharedPointSchema.nullable(),selectedId:IdentifierSchema.nullable()});
export type Participant=z.infer<typeof ParticipantSchema>;
export const SharedStateSchema=z.strictObject({revision:z.number().int().nonnegative(),graph:SharedGraphSchema.optional(),conflict:z.boolean(),participants:z.array(ParticipantSchema).max(50)});
export type SharedState=z.infer<typeof SharedStateSchema>;

// PostgreSQL JSONB can reorder object keys. Compare canonical content, not serialization order.
export function stableContent(value:unknown):string{
  if(value===null||typeof value!=='object')return JSON.stringify(value)??'null';
  if(Array.isArray(value))return '['+value.map(stableContent).join(',')+']';
  const record=value as Record<string,unknown>;
  return '{'+Object.keys(record).sort().filter(key=>record[key]!==undefined).map(key=>JSON.stringify(key)+':'+stableContent(record[key])).join(',')+'}';
}
export function validateSharedGraph(value:unknown,origins:readonly string[],connections:readonly string[]):SharedGraph{
  const graph=SharedGraphSchema.parse(value),{nodes,edges,triggers}=graph.definition;
  const ids=new Set(nodes.map(n=>n.id));
  if(ids.size!==nodes.length||new Set(edges.map(e=>e.id)).size!==edges.length||new Set(triggers.map(t=>t.id)).size!==triggers.length)throw new Error('Duplicate graph identifier');
  if(Object.keys(graph.positions).length>50||Object.keys(graph.positions).some(id=>!ids.has(id)))throw new Error('Invalid node position');
  for(const node of nodes){
    if(!Object.hasOwn(actionRegistry,node.actionType))throw new Error('Unsupported action');
    const action=actionRegistry[node.actionType as ActionType];
    if(Object.keys(node.config).length)action.config.parse(node.config);
    if('url'in node.config&&!origins.includes(new URL(String(node.config.url)).origin))throw new Error('Unapproved origin');
    if(node.connectionId&&!connections.includes(node.connectionId))throw new Error('Unknown workspace connection');
  }
  for(const edge of edges){
    if(!ids.has(edge.source)||!ids.has(edge.target)||edge.source===edge.target)throw new Error('Invalid edge');
    const source=nodes.find(n=>n.id===edge.source)!;
    if((source.actionType==='condition.compare')!==!!edge.branch)throw new Error('Invalid branch');
  }
  for(const node of nodes){
    const outgoing=edges.filter(e=>e.source===node.id);
    if(outgoing.length>(node.actionType==='condition.compare'?2:1)||new Set(outgoing.map(e=>e.branch)).size!==outgoing.length)throw new Error('Duplicate output');
  }
  const active=new Set<string>(),visited=new Set<string>();
  function visit(id:string){if(active.has(id))throw new Error('Cycle');if(visited.has(id))return;active.add(id);for(const edge of edges.filter(e=>e.source===id))visit(edge.target);active.delete(id);visited.add(id);}
  for(const node of nodes)visit(node.id);
  return graph;
}

// Merge independent edits by stable entity identifiers. Any overlapping edits require explicit
// reconciliation; a merged graph must pass the same structural checks as a normal room write.
export function mergeSharedGraphs(base:SharedGraph,local:SharedGraph,remote:SharedGraph):SharedGraph|null{
  const equal=(a:unknown,b:unknown)=>stableContent(a)===stableContent(b);
  let conflict=false;
  function choose<T>(before:T,mine:T,theirs:T):T{
    if(equal(mine,theirs)||equal(before,theirs))return mine;
    if(equal(before,mine))return theirs;
    conflict=true;return mine;
  }
  function collection<T extends {id:string}>(before:T[],mine:T[],theirs:T[]):T[]{
    const b=new Map(before.map(v=>[v.id,v])),m=new Map(mine.map(v=>[v.id,v])),t=new Map(theirs.map(v=>[v.id,v]));
    const ids=new Set([...before,...mine,...theirs].map(v=>v.id));
    return [...ids].flatMap(id=>{const item=choose(b.get(id),m.get(id),t.get(id));return item?[item]:[];});
  }
  const definition={...remote.definition,
    name:choose(base.definition.name,local.definition.name,remote.definition.name),
    budget:choose(base.definition.budget,local.definition.budget,remote.definition.budget),
    triggers:collection(base.definition.triggers,local.definition.triggers,remote.definition.triggers),
    nodes:collection(base.definition.nodes,local.definition.nodes,remote.definition.nodes),
    edges:collection(base.definition.edges,local.definition.edges,remote.definition.edges)};
  const positions:SharedGraph['positions']={};
  for(const node of definition.nodes){const p=choose(base.positions[node.id],local.positions[node.id],remote.positions[node.id]);if(p)positions[node.id]=p;}
  if(conflict)return null;
  const result=SharedGraphSchema.safeParse({definition,positions});
  return result.success?result.data:null;
}
