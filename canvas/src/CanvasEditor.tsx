import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Background, Controls, Handle, MiniMap, Position, ReactFlow, ReactFlowProvider, useReactFlow, useNodesState, useUpdateNodeInternals, ConnectionLineType, MarkerType, ViewportPortal, BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type NodeProps, type EdgeProps, type Node, type Connection } from '@xyflow/react';
import { loadEditorPreferences, saveEditorPreferences } from '../../studio/editor-preferences';
import type { PointerEvent } from 'react';
import { gsap } from 'gsap';
import { Globe, GitBranch, Hand, Terminal, Undo2, Redo2, MousePointerClick, ScanText, Download, Type, Sparkles, Mail, FileSpreadsheet, GitPullRequest, MessageSquare, ArrowUpRight, Zap } from 'lucide-react';
import { NodeSchema, actionRegistry, type ActionType, type Workflow } from '../../shared/index';
import type { ElkNode } from 'elkjs';
import { invoiceWorkflow } from '../../fixtures/m0/invoice';
import { compareGraph } from './authoring-draft';
import { liveMotion, type RunEvidence } from './run-evidence';
import { applyConnection, connectionPlan, insertOnEdge, freePosition, branchHandle } from './graph-logic';
import type { Participant,SharedPoint } from '../../shared/collaboration';

type Point = { x: number; y: number };
type Graph = { workflow: Workflow; positions: Record<string, Point> };
type Props = Graph & { collaborators?:Participant[]; collaborationActive?:boolean; onCursor?:(cursor:SharedPoint|null)=>void; onDragging?:(dragging:boolean)=>void; configureEveryNode?: boolean; generating?:boolean; runEvidence?: RunEvidence; replayMode?:boolean; preview?: Pick<Workflow, 'nodes' | 'edges'> & {complete: boolean} | null; acceptedUndo?: Graph | null; selectedId: string; select: (id: string) => void | boolean; change: (graph: Graph) => boolean; notify: (text: string) => void };
const categories = ['Triggers','Browser Automation','API Actions','AI Processing','Logic','Human Approvals','Integrations','Outputs'] as const;
function categoryOf(id:string) { const prefix=id.split('.')[0]; return prefix==='browser' ? 'Browser Automation' : ['api','http'].includes(prefix) ? 'API Actions' : prefix==='ai' ? 'AI Processing' : ['condition','data'].includes(prefix) ? 'Logic' : prefix==='human' ? 'Human Approvals' : prefix==='output' ? 'Outputs' : 'Integrations'; }
const nodeLabels: Record<string,string> = {'browser.navigate':'Open webpage','browser.click':'Click element','browser.fill':'Fill field','browser.extract':'Extract data','browser.download':'Download file','browser.read_invoice':'Read invoice','http.request':'HTTP request','api.request':'API request','ai.generate':'Generate text','ai.summarize':'Summarize text','ai.extract':'Extract with AI','condition.compare':'Compare values','data.transform':'Transform data','data.to_rows':'Convert to rows','human.approval':'Request approval','slack.notify':'Slack message','sheets.read':'Read spreadsheet','sheets.append':'Append spreadsheet row','sheets.update':'Update spreadsheet','resend.send':'Send email','github.read_pr':'Read GitHub pull request','output.return':'Return result','output.save_artifact':'Save artifact','output.webhook':'Send webhook'};
const icons = { browser: Globe, api: Terminal, human: Hand, engine: GitBranch };
const actionIcons:Record<string,typeof Globe>={'browser.navigate':Globe,'browser.click':MousePointerClick,'browser.fill':Type,'browser.extract':ScanText,'browser.download':Download,'browser.read_invoice':ScanText,'ai.generate':Sparkles,'ai.summarize':Sparkles,'ai.extract':Sparkles,'resend.send':Mail,'sheets.read':FileSpreadsheet,'sheets.append':FileSpreadsheet,'sheets.update':FileSpreadsheet,'github.read_pr':GitPullRequest,'slack.notify':MessageSquare,'output.return':ArrowUpRight,'output.save_artifact':Download,'output.webhook':Zap};
function iconFor(type:string){return actionIcons[type]??icons[actionRegistry[type as ActionType]?.manifest.runtime??'engine'];}
const WorkflowNode = memo(function WorkflowNode({ id, data, selected }: NodeProps) {
  const element=useRef<HTMLDivElement>(null);
  const updateNodeInternals=useUpdateNodeInternals();
  const action=actionRegistry[data.actionType as ActionType];
  const recorded=data.recorded as {status:string;durationMs?:number;attempt?:number}|undefined;
  const Icon=iconFor(String(data.actionType));
  const conditional=data.actionType==='condition.compare';
  const inputs=Object.keys(action?.input.shape??{}),outputs=Object.keys(action?.output.shape??{});
  useEffect(()=>{const el=element.current;if(!el)return;let frame=0;const refresh=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>updateNodeInternals(id));};const observer=new ResizeObserver(refresh);observer.observe(el);refresh();return()=>{observer.disconnect();cancelAnimationFrame(frame);};},[id,updateNodeInternals,conditional,inputs.length,outputs.length]);
  return <div ref={element} className={`workflow-node ${selected?'selected':''}`} data-category={categoryOf(String(data.actionType))} data-status={recorded?.status} data-running-motion={data.runningMotion===true} data-configured={Boolean(data.configured)} data-proposal={String(data.proposed??'')}>
    <Handle id="flow-in" type="target" position={Position.Left} title="Workflow input" />
    <div className="node-card-heading"><span className="node-icon-chip"><Icon size={20} aria-hidden="true"/></span><div><strong title={String(data.label)}>{String(data.label)}</strong><small>{String(data.actionType)}</small></div></div>
    <div className="node-card-footer">
      {recorded ? <small className="node-run-state" aria-label={'Observed status: '+recorded.status}><span className="node-run-indicator" aria-hidden="true"/>{recorded.status.replaceAll('_',' ')}{recorded.durationMs!==undefined?` · ${recorded.durationMs} ms`:''}{recorded.attempt!==undefined?` · Attempt ${recorded.attempt}`:''}</small> : Boolean(data.proposed) ? <small>Proposed {String(data.proposed)}</small> : data.configured ? <small className="node-ready-state">Ready to validate</small> : <small className="node-configuration-warning">Needs configuration</small>}
      <small className="node-data-count" title="Map inputs and outputs in the Inspector">{inputs.length} in · {outputs.length} out</small>
    </div>
    {conditional ? <><span className="node-branch-tag true">True</span><span className="node-branch-tag false">False</span><Handle id="branch:true" type="source" position={Position.Right} style={{top:'29%'}} title="True branch"/><Handle id="branch:false" type="source" position={Position.Right} style={{top:'75%'}} title="False branch"/></> : <Handle id="flow-out" type="source" position={Position.Right} title="Workflow output"/>}
  </div>;
});
const InsertEdge = memo(function InsertEdge(props: EdgeProps) {
  const { getInternalNode } = useReactFlow();
  const source = getInternalNode(props.source)?.internals.handleBounds?.source?.find(handle => handle.id === props.sourceHandleId);
  const target = getInternalNode(props.target)?.internals.handleBounds?.target?.find(handle => handle.id === props.targetHandleId);
  // The canvas cables meet the centers of the horizontal ports.
  const [path, x, y] = getSmoothStepPath({
    ...props,
    sourceX: props.sourceX - (source?.width ?? 0) / 2,
    targetX: props.targetX + (target?.width ?? 0) / 2,
  });
  return <><BaseEdge path={path} markerEnd={props.markerEnd} style={props.style} />{props.data?.runningMotion===true && <path className="run-edge-motion" d={path} fill="none" stroke="#e3fa77" strokeWidth={3} strokeDasharray="5 13" pointerEvents="none" aria-hidden="true"/>}{Boolean(props.data?.branch) && <EdgeLabelRenderer><span className="canvas-branch-label" data-branch={String(props.data?.branch)} style={{transform:`translate(-50%, -50%) translate(${x}px,${y-18}px)`}}>{String(props.data?.branch)}</span></EdgeLabelRenderer>}{Boolean(props.data?.insert) && <EdgeLabelRenderer><button type="button" className="edge-insert nodrag nopan" style={{ transform: `translate(-50%, -50%) translate(${x}px,${y}px)` }} aria-label="Insert node on connection" onClick={() => (props.data?.insert as (() => void) | undefined)?.()}>+</button></EdgeLabelRenderer>}</>;
});
const nodeTypes = { workflow: WorkflowNode }, edgeTypes = { insert: InsertEdge };

export function validConnection(workflow: Workflow, source: string, target: string): boolean {
  return !!connectionPlan(workflow,{source,target})||!!connectionPlan(workflow,{source,target,sourceHandle:'branch:true'})||!!connectionPlan(workflow,{source,target,sourceHandle:'branch:false'});
}

function Inner(props: Props) {
  const flow = useReactFlow();
  const library=useRef<HTMLDetailsElement>(null);
  const [panels]=useState(loadEditorPreferences);
  const viewportKey=`runspell.canvas.viewport.${props.workflow.workspaceId}.${props.workflow.id}`;
  const restored=useRef(false);
  useEffect(()=>{restored.current=false;try{const value=JSON.parse(localStorage.getItem(viewportKey)??'null');if(value&&Number.isFinite(value.x)&&Number.isFinite(value.y)&&Number.isFinite(value.zoom)&&value.zoom>=.15&&value.zoom<=2){void flow.setViewport(value);restored.current=true;}}catch{}},[viewportKey]);
  useEffect(()=>{const element=library.current;if(!element)return;let timer:ReturnType<typeof setTimeout>;const observer=new ResizeObserver(()=>{clearTimeout(timer);timer=setTimeout(()=>{if(element.open)saveEditorPreferences({libraryWidth:Math.min(300,Math.max(120,element.getBoundingClientRect().width))});},250);});observer.observe(element);return()=>{observer.disconnect();clearTimeout(timer);};},[]);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const visualNodes=useRef(nodes);visualNodes.current=nodes;
  const animateLayout=useRef(false);
  const [search, setSearch] = useState('');
  const [activeCategory,setActiveCategory]=useState<(typeof categories)[number]>('Browser Automation');
  const [expandedCategory,setExpandedCategory]=useState<(typeof categories)[number] | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [menu, setMenu] = useState<Point | null>(null);
  const [pendingNode,setPendingNode]=useState<{type:ActionType;point?:Point}|null>(null);
  const [configText,setConfigText]=useState('{}'),[inputsText,setInputsText]=useState('{}');
  const [configError,setConfigError]=useState('');
  const [insert, setInsert] = useState<string | null>(null);
  const [routes,setRoutes]=useState<Record<string,Point[]>>({});
  const [usage, setUsage] = useState<Record<string, number>>(() => { try { const parsed = JSON.parse(localStorage.getItem('runspell.canvas.usage') || '{}'); return Object.fromEntries(Object.entries(parsed).filter(([key,value]) => Object.hasOwn(actionRegistry,key) && typeof value === 'number' && value >= 0)) as Record<string,number>; } catch { return {}; } });
  const [recent, setRecent] = useState<string[]>(() => { try { const value: unknown = JSON.parse(localStorage.getItem('runspell.canvas.recent') || '[]'); return Array.isArray(value) ? value.filter((key): key is string => typeof key === 'string' && Object.hasOwn(actionRegistry,key)).slice(0,5) : []; } catch { return []; } });
  const [guides, setGuides] = useState<{x?:number;y?:number}>({});
  const [selectedEdges,setSelectedEdges]=useState<string[]>([]);
  const dragging=useRef(false);
  const nodePress = useRef<{ id: string; pointerId: number; x: number; y: number } | null>(null);
  const cursorSent=useRef(0);

  function pressedNode(event: PointerEvent<HTMLDivElement>) {
    const target = event.target as Element;
    return target.closest('.react-flow__handle') ? undefined : target.closest<HTMLElement>('.react-flow__node')?.dataset.id;
  }

  // React Flow's window-level drag handler can suppress clicks retargeted by the shadow root.
  function startNodePress(event: PointerEvent<HTMLDivElement>) {
    const id = event.isPrimary && event.button === 0 ? pressedNode(event) : undefined;
    nodePress.current = id ? { id, pointerId: event.pointerId, x: event.clientX, y: event.clientY } : null;
  }

  function finishNodePress(event: PointerEvent<HTMLDivElement>) {
    const press = nodePress.current;
    nodePress.current = null;
    if (!press || press.pointerId !== event.pointerId || dragging.current || pressedNode(event) !== press.id ||
      Math.hypot(event.clientX - press.x, event.clientY - press.y) > 1) return;
    selectCanvasNode(press.id);
  }

  function selectCanvasNode(id: string) {
    if (!props.workflow.nodes.some(step => step.id === id)) return;
    setSelectedEdges([]);
    props.select(id);
  }
  useEffect(()=>{if(!props.collaborationActive)return;history.current={past:[],future:[]};},[props.collaborationActive]);
  useEffect(() => { try { localStorage.setItem('runspell.canvas.usage',JSON.stringify(usage)); localStorage.setItem('runspell.canvas.recent',JSON.stringify(recent)); } catch { props.notify('Node usage preferences could not be saved.'); } }, [usage,recent]);
  const history = useRef<{ past: Graph[]; future: Graph[] }>({ past: [], future: [] });
  const clipboard = useRef<Graph | null>(null);
  useEffect(()=>{history.current={past:[],future:[]};clipboard.current=null;setRoutes({});},[props.workflow.id,props.workflow.workspaceId]);
  useEffect(() => {
    if (!props.acceptedUndo) return;
    history.current.past = [...history.current.past, props.acceptedUndo].slice(-50);
    history.current.future = [];
    setRoutes({});
  }, [props.acceptedUndo]);
  const current = useRef(props); current.current = props;
  const diff = useMemo(() => props.preview ? compareGraph(props.workflow, props.preview) : null, [props.workflow, props.preview]);
  useEffect(() => {
    const old=visualNodes.current;
    const targets: Node[] = props.workflow.nodes.map((node, index) => {
      const position = dragging.current ? (old.find(n=>n.id===node.id)?.position??props.positions[node.id]??{x:80+index*300,y:100}) : props.positions[node.id] ?? { x: 80+index*300, y:100 };
      const previous = old.find(n => n.id === node.id);
      const action=actionRegistry[node.actionType as ActionType];
      const shape=action?.input.shape;
      const configured=!!action?.config.safeParse(node.config).success && !!shape && Object.entries(shape).every(([key,schema])=>schema.isOptional() || (Object.hasOwn(node.inputs,key) && (node.inputs[key]!.kind !== 'literal' || schema.safeParse(node.inputs[key]!.value).success)));
      const change = diff?.nodes[node.id];
      const proposed = change === 'removed' && !props.preview?.complete ? undefined : change;
      const data = { label: node.label, actionType: node.actionType, configured, summary: [Object.keys(node.config).length+' parameter(s)',Object.keys(node.inputs).length+' mapped input(s)'].join(' · '), recorded:props.runEvidence?.nodes[node.id], runningMotion:liveMotion(props.runEvidence,props.replayMode)&&props.runEvidence?.nodes[node.id]?.status==='running', proposed };
      if (previous && previous.position.x === position.x && previous.position.y === position.y && JSON.stringify(previous.data) === JSON.stringify(data)) {
        return previous.selected !== (previous.id === props.selectedId) ? { ...previous, selected: previous.id === props.selectedId } : previous;
      }
      return { id: node.id, type: 'workflow', position, data, selected: node.id === props.selectedId };
    });
    const previewX = Math.max(80, ...targets.map(node => node.position.x)) + (targets.length ? 270 : 0);
    for (const [index, node] of (props.preview?.nodes ?? []).entries()) {
      if (diff?.nodes[node.id] !== 'added') continue;
      targets.push({ id: node.id, type: 'workflow', position: { x: previewX, y: index * 140 }, data: { label: node.label, actionType: node.actionType, configured: true, proposed: 'added' }, selected: false, draggable: false, selectable: false, connectable: false, deletable: false });
    }
    if(animateLayout.current && !matchMedia('(prefers-reduced-motion: reduce)').matches){
      animateLayout.current=false;const progress={value:0};
      const animation=gsap.to(progress,{value:1,duration:.3,ease:'power2.out',onUpdate:()=>setNodes(targets.map(node=>{const start=old.find(n=>n.id===node.id)?.position??node.position;return{...node,position:{x:start.x+(node.position.x-start.x)*progress.value,y:start.y+(node.position.y-start.y)*progress.value}};})),onComplete:()=>setNodes(targets)});
      return()=>{animation.kill();};
    }
    animateLayout.current=false;setNodes(targets);
  }, [props.workflow, props.positions, props.selectedId, props.runEvidence, props.replayMode, props.preview, diff, setNodes]);
  useEffect(() => { if(restored.current||!props.workflow.nodes.length)return;const timer=setTimeout(()=>{if(!restored.current){void flow.fitView({padding:.2});restored.current=true;}},50);return()=>clearTimeout(timer); },[props.workflow.nodes.length]);
  function commit(next: Graph, record = true) {
    const now = current.current;
    const applied=now.change(next);
    if (applied && record && !props.collaborationActive) { history.current.past.push(structuredClone({ workflow: now.workflow, positions: now.positions })); history.current.past = history.current.past.slice(-50); history.current.future = []; }
    return applied;
  }
  function undo(redo = false) {
    if(props.collaborationActive){props.notify('Undo and redo are disabled in shared rooms to avoid overwriting another editor. Leave the room to edit a local copy.');return;}
    const from = redo ? history.current.future : history.current.past, to = redo ? history.current.past : history.current.future;
    const next = from.pop(); if (!next) return;
    const now = current.current;
    if (now.change(next)) to.push(structuredClone({ workflow: now.workflow, positions: now.positions })); else from.push(next);
  }
  function remove() {
    const ids = new Set(nodes.filter(n => n.selected && props.workflow.nodes.some(step=>step.id===n.id)).map(n => n.id));
    if (!ids.size && !selectedEdges.length && props.selectedId) ids.add(props.selectedId);
    if(!ids.size && !selectedEdges.length)return;
    const workflow = structuredClone(props.workflow);
    if (workflow.nodes.some(n => !ids.has(n.id) && Object.values(n.inputs).some(b => b.kind === 'output' && ids.has(b.nodeId)))) { props.notify('Remove dependent output mappings before deleting these nodes.'); return; }
    workflow.nodes = workflow.nodes.filter(n => !ids.has(n.id)); workflow.edges = workflow.edges.filter(e => !ids.has(e.source) && !ids.has(e.target) && !selectedEdges.includes(e.id));
    if(commit({ workflow, positions: Object.fromEntries(Object.entries(props.positions).filter(([id]) => !ids.has(id))) })){setSelectedEdges([]);setRoutes({});if(ids.has(props.selectedId))props.select('');}setMenu(null);
  }
  function copy() { const ids = new Set(nodes.filter(n => n.selected || n.id === props.selectedId).map(n => n.id)); clipboard.current = { workflow: { ...structuredClone(props.workflow), nodes: props.workflow.nodes.filter(n => ids.has(n.id)), edges: props.workflow.edges.filter(e => ids.has(e.source) && ids.has(e.target)) }, positions: structuredClone(props.positions) }; }
  function paste() {
    const source = clipboard.current; if (!source?.workflow.nodes.length) return;
    const ids = new Map(source.workflow.nodes.map(n => [n.id, `node_${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`]));
    const workflow = structuredClone(props.workflow), positions = { ...props.positions };
    for (const node of source.workflow.nodes) { const id = ids.get(node.id)!; workflow.nodes.push({ ...structuredClone(node), id, inputs: Object.fromEntries(Object.entries(node.inputs).map(([key,b]) => [key, b.kind === 'output' && ids.has(b.nodeId) ? { ...b, nodeId: ids.get(b.nodeId)! } : b])) }); const p = source.positions[node.id] ?? { x: 0, y: 0 }; positions[id] = { x: p.x + 40, y: p.y + 40 }; }
    workflow.edges.push(...source.workflow.edges.map(e => ({ ...e, id: `edge_${crypto.randomUUID().replaceAll('-', '').slice(0,16)}`, source: ids.get(e.source)!, target: ids.get(e.target)! })));
    commit({ workflow, positions });
  }
  function defaultValue(schema: Record<string, unknown>): unknown {
    if(schema.const!==undefined)return schema.const;
    if(Array.isArray(schema.enum))return schema.enum[0];
    if(schema.type==='number'||schema.type==='integer')return typeof schema.minimum==='number'?schema.minimum:0;
    if(schema.type==='boolean')return false;
    if(schema.type==='array')return typeof schema.minItems==='number'&&schema.minItems>0 ? [defaultValue((schema.items??{}) as Record<string,unknown>)] : [];
    if(schema.type==='object')return Object.fromEntries(Object.entries(schema.properties??{}).map(([key,value])=>[key,defaultValue(value as Record<string,unknown>)]));
    if(schema.type==='string')return schema.format==='email'?'replace@example.test':schema.format==='uri'?'https://example.invalid':'value';
    return null;
  }
  function add(type: ActionType, point?: Point, supplied?:{config:Record<string,unknown>;inputs:unknown}) {
    if(insert && type==='condition.compare'){props.notify('Place conditions separately, then connect both branch targets.');return false;}
    const sample = invoiceWorkflow.nodes.find(n => n.actionType === type);
    if (!props.configureEveryNode && !sample && !supplied) {
      const action=actionRegistry[type];setConfigError('');setPendingNode({type,point});
      setConfigText(JSON.stringify(defaultValue(action.manifest.configSchema),null,2));
      setInputsText(JSON.stringify(Object.fromEntries(Object.entries(action.manifest.inputSchema.properties as Record<string,Record<string,unknown>> ?? {}).map(([key,schema])=>[key,{kind:'literal',value:defaultValue(schema)}])),null,2));return;
    }
    let workflow = structuredClone(props.workflow); const id = `node_${crypto.randomUUID().replaceAll('-', '').slice(0,16)}`;
    const action = actionRegistry[type];
    const defaults = (schema: Record<string, unknown>): unknown => schema.type === 'number' ? 0 : schema.type === 'boolean' ? false : schema.type === 'object' ? {} : schema.type === 'array' ? [] : '';
    const prepared = props.configureEveryNode && !supplied ? NodeSchema.parse({id,label:nodeLabels[type] ?? type,actionType:type,actionVersion:1,config:{},inputs:{}}) : supplied ? NodeSchema.parse({id,label:nodeLabels[type] ?? type,actionType:type,actionVersion:1,config:action.config.parse(supplied.config),inputs:supplied.inputs}) : { ...structuredClone(sample!), id, inputs: Object.fromEntries(Object.entries(action.manifest.inputSchema.properties as Record<string, Record<string,unknown>> ?? {}).map(([key, schema]) => [key, { kind: 'literal' as const, value: defaults(schema) as string }])) };
    const existing=insert?workflow.edges.find(e=>e.id===insert):undefined;
    if(insert){const inserted=insertOnEdge(workflow,insert,prepared,`edge_${id}`);if(!inserted){props.notify('The connection is no longer available.');setInsert(null);return false;}workflow=inserted;}else workflow.nodes.push(prepared);
    const source=existing&&props.positions[existing.source],target=existing&&props.positions[existing.target];
    const anchor=source&&target?{x:(source.x+target.x)/2,y:(source.y+target.y)/2}:{x:80,y:100};
    const position=point??freePosition(props.positions,anchor);
    if(!commit({workflow,positions:{...props.positions,[id]:position}}))return false;
    if(!point&&props.workflow.nodes.length)requestAnimationFrame(()=>{void flow.setCenter(position.x+114,position.y+48,{zoom:Math.min(1,flow.getViewport().zoom),duration:matchMedia('(prefers-reduced-motion: reduce)').matches?0:180});});
    if(insert){setInsert(null);setRoutes({});}
    setUsage(old => ({...old,[type]:(old[type] ?? 0)+1}));
    setRecent(old => [type, ...old.filter(t => t !== type)].slice(0,5)); if (!props.configureEveryNode || supplied) props.select(id); else props.notify('Node added. Click it to configure.'); return true;
  }
  async function layout(direction: 'DOWN' | 'RIGHT', preserve = false) {
    try {
      const Worker = (await import('./layout.worker?worker')).default;
      const worker = new Worker();
      const graph = await new Promise<ElkNode>((resolve, reject) => {
        const timeout = setTimeout(() => { worker.terminate(); reject(new Error('Layout timeout')); }, 10000);
        worker.onmessage = event => { clearTimeout(timeout); worker.terminate(); event.data.error ? reject(new Error(event.data.error)) : resolve(event.data.graph); };
        worker.onerror = () => { clearTimeout(timeout); worker.terminate(); reject(new Error('Layout worker failed')); };
        worker.postMessage({ id: 'root', layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': direction, 'elk.spacing.nodeNode': '45', 'elk.layered.spacing.nodeNodeBetweenLayers': '70' }, children: props.workflow.nodes.map(n => ({ id: n.id, width: 228, height: 96 })), edges: props.workflow.edges.map(e => ({ id: e.id, sources: [e.source], targets: [e.target] })) });
      });
      if (current.current.workflow !== props.workflow || current.current.positions !== props.positions) return;
      animateLayout.current=true;
      const anchor = preserve && graph.children?.find(node => props.positions[node.id]);
      const delta = anchor ? { x: props.positions[anchor.id]!.x - (anchor.x ?? 0), y: props.positions[anchor.id]!.y - (anchor.y ?? 0) } : { x: 0, y: 0 };
      setRoutes(anchor ? {} : Object.fromEntries((graph.edges ?? []).flatMap(edge => { const section=edge.sections?.[0]; return section ? [[edge.id,[section.startPoint,...(section.bendPoints ?? []),section.endPoint]]] : []; })));
      commit({ workflow: props.workflow, positions: Object.fromEntries((graph.children ?? []).map(n => [n.id, preserve && props.positions[n.id] || { x: (n.x ?? 0) + delta.x, y: (n.y ?? 0) + delta.y }])) }, !preserve);
      requestAnimationFrame(() => flow.fitView());
    } catch { props.notify('Automatic layout could not be loaded. Existing positions were preserved.'); }
  }
  useEffect(() => {
    if (!props.generating && props.workflow.nodes.some(node => !props.positions[node.id])) {
      void layout(matchMedia('(max-width: 780px)').matches ? 'DOWN' : 'RIGHT', true);
    }
  }, [props.generating, props.workflow.nodes, props.positions]);
  const edges = useMemo(() => {
    const colors = {added: '#55934a', changed: '#aa741c', removed: '#c44848'};
    const draftEdges = props.workflow.edges.map(edge => {
      const traversed = props.runEvidence?.edges[edge.id];
      const taken = traversed?.sourceId === edge.source && traversed?.targetId === edge.target && traversed?.branch === edge.branch;
      const change = diff?.edges[edge.id];
      const visibleChange = change !== 'removed' || props.preview?.complete ? change : undefined;
      return { ...edge, sourceHandle:edge.branch?branchHandle(edge.branch):'flow-out',targetHandle:'flow-in',selected:selectedEdges.includes(edge.id),markerEnd:{type:MarkerType.ArrowClosed,width:16,height:16,color:taken?'#81c98a':'#85968b'},animated: false, style: visibleChange ? {stroke: colors[visibleChange], strokeWidth: 3, strokeDasharray: '6 3'} : taken ? {stroke:'#81c98a',strokeWidth:2.4}:{stroke:selectedEdges.includes(edge.id)?'#d4ed8d':'#85968b',strokeWidth:2.1}, type: 'insert', data: { branch:edge.branch,route:routes[edge.id], runningMotion:!visibleChange && !!taken && liveMotion(props.runEvidence,props.replayMode) && props.runEvidence?.nodes[edge.target]?.status==='running', insert: () => { setInsert(edge.id); setCollapsed(false); props.notify('Choose a node from the library to insert on this connection.'); } } };
    });
    const incoming = (props.preview?.edges ?? []).flatMap(edge => {
      const change = diff?.edges[edge.id];
      return change === 'added' || change === 'changed' ? [{ ...edge, id: `preview:${edge.id}`, sourceHandle:edge.branch?branchHandle(edge.branch):'flow-out',targetHandle:'flow-in',data:{branch:edge.branch},type: 'insert', style: {stroke: colors[change], strokeWidth: 3, strokeDasharray: '6 3'}, selectable: false, deletable: false }] : [];
    });
    return [...draftEdges, ...incoming];
  }, [props.workflow.edges,routes,props.runEvidence,props.replayMode,props.preview,diff,selectedEdges]);
  function compatible(c:Connection){return !!c.source&&!!c.target&&!!connectionPlan(props.workflow,c);}
  function connect(c:Connection){
    if(!c.source||!c.target)return;
    const next=applyConnection(props.workflow,c,`edge_${crypto.randomUUID().replaceAll('-','').slice(0,16)}`);
    if(next&&commit({workflow:next,positions:props.positions}))setRoutes({});
    else if(!next)props.notify('Connection not allowed: check direction, branch capacity and cycles.');
  }
  return <div className="canvas-engine" onKeyDown={event => {
    event.stopPropagation(); if ((event.target as HTMLElement).closest('input,textarea,select,[contenteditable=true]')) return;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && ['z','y','c','v','d'].includes(event.key.toLowerCase())) { event.preventDefault(); const k = event.key.toLowerCase(); if (k === 'z' || k === 'y') undo(event.shiftKey || k === 'y'); else if(k === 'c') copy(); else if(k === 'v') paste(); else { copy(); paste(); } }
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(); }
    if (event.key === 'Escape') {setMenu(null);setInsert(null);}
  }} tabIndex={0} aria-label="Workflow canvas editor">
    <details ref={library} open={!collapsed} className="canvas-library" style={{width:collapsed?45:panels.libraryWidth}}><summary onClick={e => { e.preventDefault(); setCollapsed(!collapsed); }}>Node library</summary><details className="canvas-search"><summary>Search nodes</summary><label>Search supported nodes<input value={search} onChange={e => setSearch(e.target.value)} /></label>{recent.length > 0 && <small>Recent: {recent.join(', ')} · Frequent: {Object.entries(usage).sort((a,b) => b[1]-a[1]).slice(0,3).map(([key]) => key).join(', ')}</small>}</details>{categories.map(category => <details key={category} className="canvas-category" data-active={activeCategory===category} open={!!search || expandedCategory===category}><summary onClick={event=>{event.preventDefault();setActiveCategory(category);setExpandedCategory(previous=>previous===category?null:category);}}>{category}</summary>{category === 'Triggers' && <>{(['manual','webhook','schedule'] as const).filter(type => type.includes(search.toLowerCase())).map(type => { const selected=props.workflow.triggers.some(trigger => trigger.type===type); return <button key={type} type="button" aria-pressed={selected} onClick={() => { const workflow=structuredClone(props.workflow); if(selected){if(workflow.triggers.length===1){props.notify('Keep at least one trigger. Add another before removing this one.');return;} workflow.triggers=workflow.triggers.filter(trigger=>trigger.type!==type);}else workflow.triggers.push({id:'trigger_'+type,type}); commit({workflow,positions:props.positions}); }}>{type[0].toUpperCase()+type.slice(1)}</button>; })}<small>Configure webhook or schedule bindings in Run after activation.</small></>}{Object.entries(actionRegistry).filter(([id,entry]) => categoryOf(id) === category && (id+' '+(nodeLabels[id]??'')).toLowerCase().includes(search.toLowerCase())).map(([id,entry]) => <button type="button" key={id} draggable onDragStart={e => e.dataTransfer.setData('application/runspell-node',id)} onClick={() => add(id as ActionType)} title={`Scopes: ${entry.manifest.scopes.join(', ') || 'none'}`}><span className="library-action-icon">{(() => {const Icon=iconFor(id);return <Icon size={17} aria-hidden="true"/>;})()}</span><span>{props.configureEveryNode ? nodeLabels[id] ?? id : id}{props.configureEveryNode && <small>{id}</small>}</span></button>)}</details>)}</details>
    {pendingNode && <dialog className="canvas-add-node" ref={element=>{if(element&&!element.open)element.showModal();}} onCancel={()=>{setPendingNode(null);setInsert(null);}} aria-label="Configure new action"><h3>{nodeLabels[pendingNode.type] ?? pendingNode.type}</h3><p>{pendingNode.type}</p><p>Draft action only. Review configuration, mappings and connection requirements before execution.</p>{configError && <p role="alert">{configError}</p>}<label>New node configuration JSON<textarea autoFocus value={configText} onChange={e=>setConfigText(e.target.value)} rows={8}/></label><label>New node input bindings JSON<textarea value={inputsText} onChange={e=>setInputsText(e.target.value)} rows={8}/></label><button type="button" onClick={()=>{try{setConfigError('');if(add(pendingNode.type,pendingNode.point,{config:JSON.parse(configText),inputs:JSON.parse(inputsText)}))setPendingNode(null);else setConfigError('Node could not be saved. Check the draft error and workspace node catalog.');}catch(error){setConfigError(`Action not added: ${(error as Error).message}`);}}}>Add configured draft node</button><button type="button" onClick={()=>{setPendingNode(null);setInsert(null);}}>Cancel node creation</button></dialog>}
    <div className="canvas-workspace">{insert && <div className="canvas-insert-banner" role="status">Choose an action to insert <button type="button" onClick={()=>setInsert(null)}>Cancel</button></div>}{props.runEvidence?.runId && <div className="canvas-run-hud" role="status" data-live={liveMotion(props.runEvidence,props.replayMode)}><strong><span className="run-hud-dot" aria-hidden="true"/>{props.replayMode?'Recorded replay':props.runEvidence.tracking==='paused'?'Updates paused':props.runEvidence.tracking==='retrying'?'Reconnecting':'Execution'}</strong><span>{props.runEvidence.status?.replaceAll('_',' ')??'Waiting for evidence'}</span>{props.runEvidence.versionMatches ? <small>{Object.values(props.runEvidence.nodes).filter(n=>n.status==='succeeded').length}/{props.workflow.nodes.length} succeeded · {Object.values(props.runEvidence.nodes).filter(n=>n.status==='running').length} observed running</small> : <small>Waiting for matching workflow version</small>}</div>}<details className="canvas-toolbar-menu"><summary>Canvas tools</summary><div className="canvas-toolbar" aria-label="Execution and editing toolbar"><button type="button" onClick={() => undo()} disabled={props.collaborationActive} aria-label="Undo"><Undo2 size={16}/></button><button type="button" onClick={() => undo(true)} disabled={props.collaborationActive} aria-label="Redo"><Redo2 size={16}/></button><button type="button" onClick={() => layout('RIGHT')}>Horizontal layout</button><button type="button" onClick={() => layout('DOWN')}>Vertical layout</button><button type="button" onClick={() => flow.fitView()}>Fit view</button><button type="button" onClick={() => { const n = props.workflow.nodes.find(n => n.id === props.selectedId); if (!n) { props.notify('Select a node first.'); return; } const a = actionRegistry[n.actionType as ActionType]; props.notify(a.config.safeParse(n.config).success ? 'Node configuration schema validated. No external action was executed; live individual-node testing requires an authorized immutable test snapshot.' : 'Node configuration is invalid.'); }}>Test selected configuration</button></div></details>
    <div className="canvas-surface" onPointerDown={startNodePress} onPointerUp={finishNodePress} onPointerCancel={()=>{nodePress.current=null;}} onPointerMove={event=>{if(!props.collaborationActive||performance.now()-cursorSent.current<120)return;cursorSent.current=performance.now();const point=flow.screenToFlowPosition({x:event.clientX,y:event.clientY});props.onCursor?.(Math.abs(point.x)<=10000&&Math.abs(point.y)<=10000?point:null);}} onPointerLeave={()=>props.onCursor?.(null)} onDragOver={e => {e.preventDefault();e.dataTransfer.dropEffect="move";}} onDrop={e => { e.preventDefault(); const type = e.dataTransfer.getData('application/runspell-node') as ActionType; if (Object.hasOwn(actionRegistry,type)) add(type,flow.screenToFlowPosition({ x:e.clientX,y:e.clientY })); }}>
    {!nodes.length && <div className="canvas-empty"><strong>Your workflow</strong><p>Drag actions here</p></div>}<ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onNodesChange={onNodesChange} onMoveEnd={(_,viewport)=>{try{localStorage.setItem(viewportKey,JSON.stringify(viewport));}catch{}}} onNodeClick={(event,n) => {if(event.detail===0)selectCanvasNode(n.id);}} onEdgeClick={(_,edge)=>{if(props.workflow.edges.some(e=>e.id===edge.id)){if(props.select('')!==false)setSelectedEdges([edge.id]);}}} onPaneClick={()=>{setSelectedEdges([]);if(props.selectedId)props.select('');}} onConnect={connect} onConnectEnd={(_,state)=>{if(!state.isValid)props.notify('Connect an output on the right to an input on the left. Cycles and duplicate outputs are not allowed.');}} isValidConnection={c => compatible(c as Connection)} onEdgesDelete={deleted => {const workflow={...props.workflow,edges:props.workflow.edges.filter(e=>!deleted.some(d=>d.id===e.id))};if(commit({workflow,positions:props.positions}))setRoutes({});}} onNodeDragStart={()=>{dragging.current=true;props.onDragging?.(true);}} onNodeDrag={(_,node) => { const other = nodes.filter(n => n.id !== node.id); const x = other.find(n => Math.abs(n.position.x-node.position.x)<8)?.position.x, y = other.find(n => Math.abs(n.position.y-node.position.y)<8)?.position.y; setGuides({x,y}); }} onNodeDragStop={(_,node) => { dragging.current=false;props.onDragging?.(false);const position={x:guides.x ?? node.position.x,y:guides.y ?? node.position.y}; const delta={x:position.x-node.position.x,y:position.y-node.position.y}; const positions={...props.positions}; for(const moved of flow.getNodes().filter(n=>n.selected || n.id===node.id)) positions[moved.id]={x:moved.position.x+delta.x,y:moved.position.y+delta.y}; setGuides({}); setRoutes({}); commit({ workflow:props.workflow,positions }); }} onPaneContextMenu={e => { e.preventDefault(); setMenu({ x:e.clientX,y:e.clientY }); }} onNodeContextMenu={(e,n) => { e.preventDefault(); props.select(n.id); setMenu({x:e.clientX,y:e.clientY}); }} connectionLineType={ConnectionLineType.SmoothStep} connectionLineStyle={{stroke:'#cde98d',strokeWidth:2.4}} connectionRadius={25} nodesConnectable snapToGrid snapGrid={[20,20]} multiSelectionKeyCode="Shift" deleteKeyCode={null} fitView minZoom={.15} maxZoom={2} onlyRenderVisibleElements><Background gap={22} size={1} color="#39483e"/><ViewportPortal>{props.collaborators?.filter(peer=>peer.cursor).map(peer=><div className="collaborator-cursor" key={peer.sessionId} style={{transform:`translate(${peer.cursor!.x}px,${peer.cursor!.y}px)`}}><svg viewBox="0 0 18 22" width="18" height="22" aria-hidden="true"><path d="M1 1 L16 14 L9 15 L6 21 Z" fill="#b8e6ff" stroke="#17282e"/></svg><span>{peer.label}</span></div>)}</ViewportPortal><Controls showInteractive={false}/>{nodes.length>8&&<MiniMap pannable zoomable nodeColor="#647b63" maskColor="rgba(12,17,15,.65)"/>}</ReactFlow>
    {guides.x !== undefined && <div className="alignment-guide vertical" style={{left:guides.x*flow.getViewport().zoom+flow.getViewport().x}}/>}{guides.y !== undefined && <div className="alignment-guide horizontal" style={{top:guides.y*flow.getViewport().zoom+flow.getViewport().y}}/>}
    {(guides.x !== undefined || guides.y !== undefined) && <div className="alignment-notice" role="status">Aligned {guides.x !== undefined ? 'vertically' : ''} {guides.y !== undefined ? 'horizontally' : ''}</div>}
    {menu && <div className="canvas-context" role="menu" style={{position:'fixed',left:menu.x,top:menu.y}}>{[['Copy',copy],['Paste',paste],['Duplicate',() => {copy();paste();}],['Delete',remove],['Fit view',() => flow.fitView()],['Close',() => setMenu(null)]].map(([label,fn]) => <button type="button" role="menuitem" key={String(label)} onClick={() => { (fn as () => void)(); setMenu(null); }}>{String(label)}</button>)}</div>}
    </div></div>
  </div>;
}
export function CanvasEditor(props: Props) { return <ReactFlowProvider><Inner {...props}/></ReactFlowProvider>; }
