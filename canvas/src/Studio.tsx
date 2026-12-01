import { useEffect, useRef, useState } from 'react';
import { loadEditorPreferences, saveEditorPreferences } from '../../studio/editor-preferences';
import { ExecutionDrawer, RunDetails } from './ExecutionDrawer';
import { EMPTY_RUN_EVIDENCE, type RunEvidence } from './run-evidence';
import { LiveStudio } from './LiveStudio';
import { NodeAssistant } from './NodeAssistant';
import { CanvasEditor } from './CanvasEditor';
import { Collaboration,graphForSharing } from './Collaboration';
import type { SharedGraph,SharedPoint,Participant } from '../../shared/collaboration';
import { guaranteedUpstream, compatibleOutput } from './graph-logic';
import { actionRegistry, compileWorkflow, NodeSchema, type ActionType, type CompilePolicy, type Workflow, type WorkflowNode } from '../../shared/index';
import { invoiceMockEvidence, invoicePolicy } from '../../fixtures/m0/invoice';
import {
  EXAMPLE_PROMPT, STUDIO_STORAGE_KEY, acceptProposal, advanceGeneration, cancelGeneration, createStudioDocument,
  editNode, importWorkflow, loadStudio, proposeEdit, reconnectGeneration, resumeGeneration,
  saveStudio, startGeneration, replaceCanvasGraph, type StudioDocument, type StorageLike,
} from '../../studio/model';

type Proposal = ReturnType<typeof proposeEdit>;
const EXAMPLE = EXAMPLE_PROMPT;
const legacyKey = 'brisko.workflow.drafts';
const stateLabels: Record<string, string> = {
  idle: 'Ready to build', planning: 'Building draft', needs_clarification: 'More detail needed',
  ready: 'Draft ready to review', cancelled: 'Build cancelled · draft kept', failed: 'Build stopped',
};

function message(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'The change could not be saved. Your previous draft is unchanged.';
}

export type CanvasEntry = { draftKey?: string; name?: string; legacyModules?: string[] };
function scopedStorage(key: string): StorageLike {
  return { getItem: () => localStorage.getItem(key), setItem: (_key, value) => localStorage.setItem(key, value) };
}
function initialState(storage: StorageLike, entry: CanvasEntry): { document: StudioDocument | null; error: string } {
  try {
    const existing = loadStudio(storage);
    const fresh = createStudioDocument();
    if (entry.draftKey) {
      fresh.snapshot.workflow.id = 'workflow_' + crypto.randomUUID().replaceAll('-', '');
      fresh.snapshot.workflow.name = (entry.name || 'Untitled scenario').slice(0,100);
    }
    return { document: existing ?? saveStudio(storage, fresh, null), error: '' };
  } catch (error) { return { document: null, error: message(error) }; }
}

function legacyDrafts(): { entries: Array<[string, unknown]>; error: string } {
  try {
    const raw = localStorage.getItem(legacyKey);
    if (!raw) return { entries: [], error: '' };
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Existing local drafts are not in a supported object format. They have not been changed.');
    return { entries: Object.entries(value), error: '' };
  } catch (error) { return { entries: [], error: message(error) }; }
}

type FieldSchema = Record<string, unknown>;
function readObject(text: string): Record<string, unknown> {
  try { const value=JSON.parse(text); return value && typeof value==='object' && !Array.isArray(value) ? value : {}; } catch { return {}; }
}
function fieldTitle(key: string) { return key.replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' ').replace(/^./,letter=>letter.toUpperCase()); }
function SimpleField({name,schema,value,change}:{name:string;schema:FieldSchema;value:unknown;change:(value:unknown)=>void}) {
  if (Array.isArray(schema.enum) || schema.const !== undefined) {
    const values = Array.isArray(schema.enum) ? schema.enum : [schema.const];
    return <select aria-label={name} value={value===undefined?'':JSON.stringify(value)} onChange={e=>change(e.target.value?JSON.parse(e.target.value):undefined)}><option value="">Choose…</option>{values.map(option=><option key={JSON.stringify(option)} value={JSON.stringify(option)}>{String(option)}</option>)}</select>;
  }
  if(schema.type==='boolean')return <select aria-label={name} value={typeof value==='boolean'?String(value):''} onChange={e=>change(e.target.value===''?undefined:e.target.value==='true')}><option value="">Choose…</option><option value="true">True</option><option value="false">False</option></select>;
  if(schema.type==='number'||schema.type==='integer')return <input aria-label={name} type="number" step={schema.type==='integer'?1:'any'} value={typeof value==='number'?value:''} onChange={e=>change(e.target.value===''?undefined:Number(e.target.value))}/>;
  if(schema.type==='string')return <input aria-label={name} value={typeof value==='string'?value:''} placeholder={name==='Url'?'https://…':undefined} onChange={e=>change(e.target.value)}/>;
  return <small className="studio-hint">Set this structured value in Advanced JSON below.</small>;
}
function NodeFields({node,workflow,configText,inputsText,setConfig,setInputs}:{node:WorkflowNode;workflow:Workflow;configText:string;inputsText:string;setConfig:(value:string)=>void;setInputs:(value:string)=>void}) {
  const action=actionRegistry[node.actionType as ActionType];
  if(!action)return null;
  const config=readObject(configText), inputs=readObject(inputsText);
  const upstream=guaranteedUpstream(workflow,node.id);
  const configFields=Object.entries((action.manifest.configSchema.properties??{}) as Record<string,FieldSchema>);
  const inputFields=Object.entries((action.manifest.inputSchema.properties??{}) as Record<string,FieldSchema>);
  const set=(key:string,value:unknown)=>{const next={...config};if(value===undefined)delete next[key];else next[key]=value;setConfig(JSON.stringify(next,null,2));};
  const bind=(key:string,value:unknown)=>{const next={...inputs};if(value===undefined)delete next[key];else next[key]=value;setInputs(JSON.stringify(next,null,2));};
  return <div className="node-field-editor"><h3>Parameters</h3>{configFields.length?configFields.map(([key,schema])=><label key={key}>{fieldTitle(key)}<SimpleField name={fieldTitle(key)} schema={schema} value={config[key]} change={value=>set(key,value)}/></label>):<p>No action parameters required.</p>}
    {!!inputFields.length && <><h3>Input mappings</h3>{inputFields.map(([key,schema])=>{const raw=inputs[key];const binding=(raw&&typeof raw==='object'?raw:{}) as Record<string,unknown>;const candidates=upstream.filter(n=>Object.keys(actionRegistry[n.actionType as ActionType]?.output.shape??{}).some(field=>compatibleOutput(n,field,node,key)));const source=candidates.find(n=>n.id===binding.nodeId);const sourceFields=source?Object.keys(actionRegistry[source.actionType as ActionType]?.output.shape??{}).filter(field=>compatibleOutput(source,field,node,key)):[];const invalidMapping=binding.kind==='output'&&!!binding.nodeId&&(!source||!!binding.field&&!sourceFields.includes(String(binding.field)));return <div className="node-binding" key={key}><label>{fieldTitle(key)} source<select aria-label={fieldTitle(key)+' source'} value={String(binding.kind??'')} onChange={e=>{const kind=e.target.value;if(kind==='literal')bind(key,{kind,value:null});else if(kind==='trigger')bind(key,{kind,field:''});else if(kind==='output')bind(key,{kind,nodeId:'',field:''});else bind(key,undefined);}}><option value="">Not configured</option><option value="literal">Fixed value</option><option value="trigger">Trigger input</option><option value="output" disabled={!candidates.length && binding.kind!=='output'}>Previous node output</option></select></label>{binding.kind==='literal'&&<SimpleField name={fieldTitle(key)+' value'} schema={schema} value={binding.value} change={value=>bind(key,{kind:'literal',value:value??null})}/>}
      {binding.kind==='trigger'&&<label>Trigger field<input value={String(binding.field??'')} onChange={e=>bind(key,{kind:'trigger',field:e.target.value})}/></label>}
      {binding.kind==='output'&&<><label>Source node<select value={String(binding.nodeId??'')} onChange={e=>bind(key,{kind:'output',nodeId:e.target.value,field:''})}><option value="">Choose node…</option>{invalidMapping && !source && <option value={String(binding.nodeId)} disabled>Unavailable source (review mapping)</option>}{candidates.map(n=><option key={n.id} value={n.id}>{n.label}</option>)}</select></label><label>Output field<select value={String(binding.field??'')} onChange={e=>bind(key,{kind:'output',nodeId:binding.nodeId,field:e.target.value})}><option value="">Choose field…</option>{invalidMapping && !!binding.field && !sourceFields.includes(String(binding.field)) && <option value={String(binding.field)} disabled>Unavailable field</option>}{sourceFields.map(field=><option key={field} value={field}>{field}</option>)}</select></label>{invalidMapping && <small role="alert">This output is not guaranteed on every path or has an incompatible type. Review the mapping.</small>}{!candidates.length && <small>Connect an earlier compatible action before selecting an output.</small>}</>}</div>;})}</>}
  </div>;
}
export function Studio({ entry = {} }: { entry?: CanvasEntry }) {
  const storageKey = entry.draftKey ? STUDIO_STORAGE_KEY + '.' + entry.draftKey : STUDIO_STORAGE_KEY;
  const [storage] = useState(() => scopedStorage(storageKey));
  const [initial] = useState(() => initialState(storage, entry));
  const [document, setDocument] = useState(initial.document);
  const documentRef = useRef(document);
  const [error, setError] = useState(initial.error);
  const [notice, setNotice] = useState('');
  const [rightTab, setRightTab] = useState('prompt');
  const [assistantWorkspace,setAssistantWorkspace]=useState('');
  const [collaborationActive,setCollaborationActive]=useState(false);
  const [collaborators,setCollaborators]=useState<Participant[]>([]);
  const [cursor,setCursor]=useState<SharedPoint|null>(null);
  const [draggingNode,setDraggingNode]=useState(false);
  const [toolsOpen,setToolsOpen]=useState(true);
  function showTool(tab: string) { setRightTab(tab); setToolsOpen(true); rightPanel.current?.scrollTo({top:0}); }
  const [panels]=useState(loadEditorPreferences);
  const rightPanel=useRef<HTMLElement>(null);
  useEffect(()=>{const panel=rightPanel.current;if(!panel)return;let timer:ReturnType<typeof setTimeout>;const observer=new ResizeObserver(()=>{clearTimeout(timer);timer=setTimeout(()=>{if(innerWidth>780)saveEditorPreferences({rightWidth:Math.min(600,Math.max(240,panel.getBoundingClientRect().width))});},250);});observer.observe(panel);return()=>{observer.disconnect();clearTimeout(timer);};},[]);
  const [liveEvidence, setLiveEvidence] = useState(EMPTY_RUN_EVIDENCE);
  const [replayEvidence, setReplayEvidence] = useState<RunEvidence | null>(null);
  const [graphPreview, setGraphPreview] = useState<(Pick<Workflow, 'nodes' | 'edges'> & {complete: boolean}) | null>(null);
  const [acceptedUndo, setAcceptedUndo] = useState<{workflow: Workflow; positions: StudioDocument['positions']} | null>(null);
  const runEvidence = replayEvidence ?? liveEvidence;
  const [prompt, setPrompt] = useState(initial.document?.prompt || (entry.draftKey ? '' : EXAMPLE));
  const [playing, setPlaying] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [nodeLabel, setNodeLabel] = useState('');
  const [nodeConfig, setNodeConfig] = useState('{}');
  const [nodeInputs,setNodeInputs]=useState('{}');
  const [nodeConnection,setNodeConnection]=useState('');
  const [editPrompt, setEditPrompt] = useState('Change threshold to 25000');
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [showSample, setShowSample] = useState(false);
  const [replaceRequested, setReplaceRequested] = useState(false);
  const [importText, setImportText] = useState('');
  const [legacy] = useState(legacyDrafts);
  const [legacyId, setLegacyId] = useState(legacy.entries[0]?.[0] || '');
  const element = useRef<HTMLDivElement>(null);
  const selected = document?.snapshot.workflow.nodes.find(node => node.id === selectedId);
  const selectedContent = selected ? JSON.stringify(selected) : '';
  useEffect(() => { setLiveEvidence(EMPTY_RUN_EVIDENCE); setReplayEvidence(null); setGraphPreview(null); }, [JSON.stringify(document?.snapshot.workflow)]);

  function commit(change: (current: StudioDocument) => StudioDocument): boolean {
    const current = documentRef.current;
    if (!current) return false;
    try {
      const next = saveStudio(storage, change(current), current.storageRevision);
      documentRef.current = next; setDocument(next); setError(''); setNotice('');
      return true;
    } catch (error) { setPlaying(false); setError(message(error)); return false; }
  }

  const inspectorDirty=!!selected&&(nodeLabel!==selected.label||nodeConfig!==JSON.stringify(selected.config,null,2)||nodeInputs!==JSON.stringify(selected.inputs,null,2)||nodeConnection!==(selected.connectionId||''));
  function applySharedGraph(graph:SharedGraph,policy:CompilePolicy):boolean{
    if(playing||draggingNode||inspectorDirty)return false;
    const saved=commit(current=>{
      if(current.pendingEvents.length)throw Error('Finish or cancel the current generation before receiving shared changes.');
      const prior=current.snapshot.workflow;
      if(prior.workspaceId!==invoicePolicy.workspaceId&&prior.workspaceId!==policy.workspaceId)throw Error('Draft belongs to a different workspace.');
      const base={...current,editingPolicy:policy,snapshot:{...current.snapshot,status:'idle' as const,workflow:{...prior,workspaceId:policy.workspaceId}},pendingEvents:[],targetWorkflow:null};
      return replaceCanvasGraph(base,{...graph.definition,id:prior.id,workspaceId:policy.workspaceId},graph.positions);
    });
    if(saved){setAcceptedUndo(null);setGraphPreview(null);setProposal(null);if(selectedId&&!graph.definition.nodes.some(n=>n.id===selectedId))setSelectedId('');}
    return saved;
  }

  function reload() {
    setPlaying(false);
    try {
      const saved = loadStudio(storage);
      if (!saved) throw new Error('No saved studio draft was found. Reload the page to start a fresh local draft.');
      documentRef.current = saved; setDocument(saved); setPrompt(saved.prompt || (entry.draftKey ? '' : EXAMPLE)); setProposal(null);
      setError(''); setNotice('Loaded the saved draft. Any unfinished build remains paused.');
    } catch (error) { setError(message(error)); }
  }

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) {
        setPlaying(false);
        setError('The saved draft changed in another tab. Reload the saved draft before making more changes.');
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [storageKey]);

  useEffect(() => {
    if (!playing || !document) return;
    if (!document.pendingEvents.length || !['idle', 'planning'].includes(document.snapshot.status)) { setPlaying(false); return; }
    const delay = matchMedia('(prefers-reduced-motion: reduce)').matches ? 25 : 220;
    const timer = window.setTimeout(() => commit(advanceGeneration), delay);
    return () => window.clearTimeout(timer);
  }, [playing, document]);


  useEffect(() => {
    setNodeLabel(selected?.label || ''); setNodeConfig(JSON.stringify(selected?.config || {}, null, 2));
    setNodeInputs(JSON.stringify(selected?.inputs || {},null,2));setNodeConnection(selected?.connectionId || '');
  }, [selectedContent]);

  function build() {
    setProposal(null); setShowSample(false); setReplaceRequested(false);
    if (commit(current => startGeneration(current, prompt))) setPlaying(true);
  }

  function requestBuild() {
    if (documentRef.current?.snapshot.workflow.nodes.length) { setReplaceRequested(true); return; }
    build();
  }

  function resume(reconnect = false) {
    if (commit(current => reconnect ? reconnectGeneration(current) : resumeGeneration(current))) setPlaying(true);
  }

  function saveNode() {
    if (!document || !selected) return;
    try {
      const config: unknown = JSON.parse(nodeConfig);
      if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Configuration must be a JSON object.');
      if(selected.label===nodeLabel && JSON.stringify(selected.config)===JSON.stringify(config) && JSON.stringify(selected.inputs)===JSON.stringify(JSON.parse(nodeInputs)) && (selected.connectionId||'')===nodeConnection)return;
      if (entry.draftKey) {
        const action=actionRegistry[selected.actionType as ActionType];
        const updated=NodeSchema.parse({...selected,label:nodeLabel,config:action.config.parse(config),inputs:JSON.parse(nodeInputs),connectionId:nodeConnection||undefined});
        if (commit(current=>{const workflow=structuredClone(current.snapshot.workflow);const index=workflow.nodes.findIndex(node=>node.id===selected.id);if(index<0)throw new Error('The selected node no longer exists.');workflow.nodes[index]=updated;return replaceCanvasGraph(current,workflow,current.positions);})) setNotice('Node settings saved. Nothing was executed.');
        return;
      }
      if (commit(current => { const edited=editNode(current, selected.id, { label: nodeLabel, config: config as Record<string, unknown> }, document.snapshot.revision); if(JSON.stringify(selected.inputs)===JSON.stringify(JSON.parse(nodeInputs)) && (selected.connectionId || '')===nodeConnection)return edited; const workflow=structuredClone(edited.snapshot.workflow);const node=workflow.nodes.find(n=>n.id===selected.id)!;node.inputs=JSON.parse(nodeInputs);if(nodeConnection)node.connectionId=nodeConnection;else delete node.connectionId;return replaceCanvasGraph(edited,workflow,edited.positions); })) {
        setPlaying(false); setNotice('Node changes saved to this draft. Nothing was executed.');
      }
    } catch (error) { setError(message(error)); }
  }

  useEffect(()=>{if(entry.draftKey || !selected || playing)return;const timer=setTimeout(saveNode,500);return()=>clearTimeout(timer);},[nodeLabel,nodeConfig,nodeInputs,nodeConnection,selected?.id,playing]);

  function selectNode(id: string) {
    if (entry.draftKey && selected && id !== selectedId && (nodeLabel!==selected.label || nodeConfig!==JSON.stringify(selected.config,null,2) || nodeInputs!==JSON.stringify(selected.inputs,null,2) || nodeConnection!==(selected.connectionId||'')) && !confirm('Discard unsaved node settings?')) return false;
    setSelectedId(id); if(id)showTool('inspector'); else showTool('prompt');return true;
  }

  function applyNodeSuggestion(node:WorkflowNode,policy:CompilePolicy,before:string,workspace:string):boolean {
    if(!selected || selected.id!==node.id || node.actionType!==selected.actionType || assistantWorkspace!==workspace || playing) return false;
    if (nodeLabel!==selected.label || nodeConfig!==JSON.stringify(selected.config,null,2) || nodeInputs!==JSON.stringify(selected.inputs,null,2) || nodeConnection!==(selected.connectionId||'')) return false;
    const saved=commit(current=>{
      if(JSON.stringify(current.snapshot.workflow)!==before)throw new Error('The draft changed. Generate a fresh suggestion.');
      if(current.pendingEvents.length)throw new Error('Finish or cancel the current generation before applying node settings.');
      const previous=current.snapshot.workflow;
      if(previous.workspaceId!==invoicePolicy.workspaceId&&previous.workspaceId!==policy.workspaceId)throw new Error('The draft belongs to another workspace.');
      const original=previous.nodes.find(item=>item.id===node.id);
      if(!original||original.actionType!==node.actionType||original.actionVersion!==node.actionVersion||original.label!==node.label||original.connectionId!==node.connectionId)throw new Error('Node identity changed.');
      const updated=NodeSchema.parse(node);
      actionRegistry[updated.actionType as ActionType].config.parse(updated.config);
      const base={...current,editingPolicy:policy,snapshot:{...current.snapshot,workflow:{...previous,workspaceId:policy.workspaceId},status:'idle' as const},targetWorkflow:null,pendingEvents:[]};
      const workflow=structuredClone(base.snapshot.workflow);
      workflow.nodes=workflow.nodes.map(item=>item.id===node.id?updated:item);
      return replaceCanvasGraph(base,workflow,base.positions);
    });
    if(saved){setNotice('Reviewed AI configuration saved to this draft. Nothing was executed.');setGraphPreview(null);}
    return saved;
  }

  function suggest() {
    if (!document) return;
    try { setProposal(proposeEdit(document, editPrompt)); setError(''); setNotice('Review the mock suggestion before applying it.'); }
    catch (error) { setError(message(error)); }
  }

  function applyWorkspacePolicy(policy: CompilePolicy): boolean {
    const existing = documentRef.current;
    if (!existing) return false;
    if (playing || existing.pendingEvents.length) { setError('Finish or cancel the current draft generation before changing workspace policy.'); return false; }
    if (existing.snapshot.workflow.workspaceId !== invoicePolicy.workspaceId && existing.snapshot.workflow.workspaceId !== policy.workspaceId) {
      setError('This draft belongs to another workspace. Open a new blank scenario or load a saved workflow.');
      return false;
    }
    setPlaying(false);
    return commit(current => {
      const workflow = {...current.snapshot.workflow, workspaceId:policy.workspaceId};
      return {...current, editingPolicy:policy, snapshot:{...current.snapshot, workflow, status:'idle'}, pendingEvents:[], targetWorkflow:null};
    });
  }

  function validate() {
    if (!document) return;
    try {
      const result = compileWorkflow(document.snapshot.workflow, document.editingPolicy ?? invoicePolicy);
      setError(''); setNotice(`Definition valid: ${result.workflow.nodes.length} steps; ${result.connectionRequirements.length} connection requirements remain. Nothing was executed.`);
    } catch (error) { setError(`Definition is not ready: ${message(error)}`); }
  }

  function importValue(value: unknown, policy?: CompilePolicy, preservePositions = false, recordUndo = false): boolean {
    if (!document) return false;
    setPlaying(false);
    if (commit(current => importWorkflow(current, value, document.snapshot.revision, policy, preservePositions))) {
      const imported = documentRef.current!.snapshot.workflow;
      setAcceptedUndo(recordUndo
        ? { workflow: { ...document.snapshot.workflow, id: imported.id, workspaceId: imported.workspaceId }, positions: document.positions }
        : null);
      setProposal(null); setSelectedId(''); setNotice('Workflow imported into this studio draft. The source local draft was not changed.');
      return true;
    }
    return false;
  }

  if (!document) return <div className="studio" ref={element}><h1>Runspell Canvas</h1><div className="studio-alert" role="alert">{error}</div><p>The stored data has not been reset or overwritten.</p><button type="button" onClick={reload}>Reload saved draft</button></div>;

  const snapshot = document.snapshot;
  const edges = snapshot.workflow.edges.map(edge => ({ id: edge.id, source: edge.source, target: edge.target, label: edge.branch }));
  const hasPending = document.targetWorkflow !== null && snapshot.status !== 'ready';
  const incomplete = snapshot.status !== 'ready';
  const browserSteps = snapshot.workflow.nodes.filter(node => actionRegistry[node.actionType as ActionType]?.manifest.connection === 'browser').length;
  const apiSteps = snapshot.workflow.nodes.filter(node => actionRegistry[node.actionType as ActionType]?.manifest.connection === 'api').length;

  return <div className={`studio${entry.draftKey ? ' reference-canvas' : ''}`} ref={element} onKeyDown={event => event.stopPropagation()}>
    <header className="studio-header">
      <div className="studio-heading"><a href="#/scenarios" className="studio-back" aria-label="Back to scenarios" title="Back to scenarios">←</a><h1>Runspell Canvas</h1></div>
      <div className="studio-badges"><span>{document.editingPolicy ? 'Connected draft' : 'Offline prototype'}</span><span>{document.editingPolicy ? 'Authenticated authoring' : 'Mock planner'}</span><small>Saved in this browser</small></div>
      <div className="studio-main-actions" aria-label="Workflow actions"><Collaboration workspace={assistantWorkspace} graph={graphForSharing(snapshot.workflow,document.positions)} selectedId={selectedId} cursor={cursor} blocked={playing||draggingNode||inspectorDirty||!!document.pendingEvents.length} onRemote={applySharedGraph} onPeers={setCollaborators} onActive={setCollaborationActive} connect={()=>showTool('prompt')}/><button type="button" className="studio-accent" onClick={() => showTool('ghost')}>GHOST</button><button type="button" onClick={validate}>Validate</button><button type="button" className="studio-accent" onClick={() => showTool('execute')}>Run</button></div>
    </header>
    {entry.legacyModules?.length ? <details className="studio-prototype-note"><summary>Previous preview workflow · rebuild with supported nodes</summary><p>{entry.legacyModules.join(' → ')}</p><p>Legacy simulated modules are not executable backend actions. The original draft is preserved. Rebuild or import a canonical workflow before running.</p></details> : null}
    {error && <div className="studio-alert" role="alert"><span>{error}</span><button type="button" className="studio-text-button" onClick={reload}>Reload saved draft</button></div>}
    {notice && <p className="studio-notice" role="status">{notice}</p>}
    <div className="studio-layout">
      <main className="studio-canvas-panel">
        {!entry.draftKey && <><div className="studio-canvas-heading"><div><h2>{snapshot.workflow.name || 'Your workflow'}</h2><label className="studio-name-label">Workflow name<input aria-label="Workflow name" value={snapshot.workflow.name} maxLength={100} onChange={event => { const name=event.target.value; if(name.trim()) commit(current => replaceCanvasGraph(current,{...current.snapshot.workflow,name},current.positions)); }} /></label><p>Draft revision {snapshot.revision} · {snapshot.workflow.triggers.map(trigger => trigger.type).join(', ')} trigger kind · draft definition</p></div><span className="studio-draft-tag">Draft only</span></div></>}
        <div className="studio-flow engineered-flow" data-testid="studio-flow">
          <CanvasEditor collaborators={collaborators} collaborationActive={collaborationActive} onCursor={setCursor} onDragging={setDraggingNode} configureEveryNode={!!entry.draftKey} generating={playing || snapshot.status !== 'ready'} runEvidence={runEvidence} replayMode={!!replayEvidence} preview={graphPreview} acceptedUndo={acceptedUndo} workflow={snapshot.workflow} positions={document.positions} selectedId={selectedId} select={selectNode} notify={setNotice} change={graph => { setPlaying(false); return commit(current => replaceCanvasGraph(current, graph.workflow, graph.positions)); }} />
        </div>
        <div className="studio-step-strip" aria-label="Editable workflow steps">{snapshot.workflow.nodes.map((node, index) => <button type="button" key={node.id} className={node.id === selectedId ? 'selected' : ''} onClick={() => selectNode(node.id)}><small>{index + 1}</small>{node.label}</button>)}</div>
        {entry.draftKey ? <details className="studio-workflow-settings"><summary>Workflow settings · {snapshot.workflow.name}</summary><div className="studio-canvas-heading"><div><h2>{snapshot.workflow.name || 'Your workflow'}</h2><label className="studio-name-label">Workflow name<input aria-label="Workflow name" value={snapshot.workflow.name} maxLength={100} onChange={event => { const name=event.target.value; if(name.trim()) commit(current => replaceCanvasGraph(current,{...current.snapshot.workflow,name},current.positions)); }} /></label><p>Draft revision {snapshot.revision} · {snapshot.workflow.triggers.map(trigger => trigger.type).join(', ')} trigger kind · draft definition</p></div><span className="studio-draft-tag">Draft only</span></div><div className="studio-review-bar"><p>{incomplete ? 'This draft is unfinished. Saved steps remain editable.' : 'Review connections and permissions before activating in Connected Prompt Studio.'}</p><div className="studio-button-row"><button type="button" onClick={validate} disabled={!snapshot.workflow.nodes.length}>Validate draft</button><button type="button" onClick={() => setShowSample(value => !value)} disabled={incomplete || !document.targetWorkflow?.nodes.some(node=>node.id==='read_invoice' && node.actionType==='browser.read_invoice')}>View sample result</button><button type="button" onClick={() => showTool('execute')}>Execution settings</button></div></div></details> : <><div className="studio-review-bar"><p>{incomplete ? 'This draft is unfinished. Saved steps remain editable.' : 'Review connections and permissions before activating in Connected Prompt Studio.'}</p><div className="studio-button-row"><button type="button" onClick={validate} disabled={!snapshot.workflow.nodes.length}>Validate draft</button><button type="button" onClick={() => setShowSample(value => !value)} disabled={incomplete || !document.targetWorkflow?.nodes.some(node=>node.id==='read_invoice' && node.actionType==='browser.read_invoice')}>View sample result</button><button type="button" onClick={() => showTool('execute')}>Execution settings</button></div></div></>}
        {showSample && document.targetWorkflow?.nodes.some(node=>node.id==='read_invoice' && node.actionType==='browser.read_invoice') && <div className="studio-sample" role="status"><h3>Illustrative invoice sample · not executed</h3><p>{invoiceMockEvidence.invoiceId} · sample amount {invoiceMockEvidence.amount.toLocaleString('en-IN')}</p><p>{invoiceMockEvidence.note}</p></div>}
      </main>
      <aside ref={rightPanel} className="studio-right-sidebar" style={{width:panels.rightWidth}}><details open={toolsOpen} onToggle={e=>{setToolsOpen(e.currentTarget.open);saveEditorPreferences({rightOpen:e.currentTarget.open});}}><summary className="studio-tool-summary">Workflow tools</summary>{entry.draftKey && <h2 className="studio-side-title">{rightTab === 'ghost' ? 'GHOST' : rightTab === 'execute' ? 'Run workflow' : rightTab === 'inspector' ? 'Node Inspector' : rightTab === 'run' ? 'Run Details' : 'Prompt Studio'}</h2>}<div role="tablist" aria-label="Workflow tools">{[['prompt','Prompt Studio'],['inspector','Node Inspector'],['ghost','GHOST recorder'],['execute','Execution'],['run','Run Details']].map(([key,label]) => <button type="button" role="tab" aria-label={label} aria-selected={rightTab === key} key={key} className={`studio-tab-${key}`} onClick={() => showTool(key)}>{entry.draftKey && key==='inspector'?'Inspector':label}</button>)}</div>
      <div hidden={!['prompt','ghost','execute'].includes(rightTab)}><LiveStudio onWorkspaceChange={setAssistantWorkspace} compact={!!entry.draftKey} tool={rightTab} draftScope={entry.draftKey} onPolicy={applyWorkspacePolicy} onRunEvidence={setLiveEvidence} onPreview={setGraphPreview} current={snapshot.workflow} selectedId={selectedId} onCandidate={importValue} /></div>
      <div className="studio-prompt-panel" hidden={rightTab !== 'prompt'}>
        <details className="studio-panel studio-offline" open={!entry.draftKey}><summary>Offline invoice example</summary><h2>Start with the outcome</h2>
          <label htmlFor="studio-prompt">What should this workflow do?</label>
          <textarea id="studio-prompt" value={prompt} onChange={event => setPrompt(event.target.value)} maxLength={2000} rows={5} placeholder="Collect one invoice and request approval…" />
          <p className="studio-hint" id="studio-mock-help">Build mock draft creates the fixed local invoice example; it does not execute it or configure real actions. To execute a reviewed activated version, use Start manual run in Connected Prompt Studio.</p>
          <div className="studio-button-row"><button type="button" className="studio-primary" onClick={requestBuild} disabled={playing} aria-describedby="studio-mock-help">Build mock draft</button><button type="button" className="studio-text-button" onClick={() => setPrompt(EXAMPLE)}>Use invoice example</button></div>
          {replaceRequested && <div className="studio-callout" role="group" aria-label="Replace current draft confirmation"><h3>Replace the current draft?</h3><p>A new mock build replaces your saved graph and canvas positions. Use a suggested edit to revise the current workflow instead.</p><div className="studio-button-row"><button type="button" className="studio-primary" onClick={build}>Replace and build mock</button><button type="button" onClick={() => setReplaceRequested(false)}>Keep current draft</button></div></div>}
          <div className="studio-build-state" role="status"><strong>{stateLabels[snapshot.status] || snapshot.status}</strong><span>{snapshot.workflow.nodes.length} steps added{playing ? ' · accepting draft events' : ''}</span></div>
          <div className="studio-button-row">
            {playing && <button type="button" onClick={() => { setPlaying(false); commit(cancelGeneration); }}>Cancel build</button>}
            {!playing && hasPending && <button type="button" onClick={() => resume()}>Resume build</button>}
            {!playing && hasPending && <button type="button" className="studio-text-button" onClick={() => resume(true)}>Reconnect draft</button>}
          </div>
          {!playing && snapshot.status === 'planning' && hasPending && <p className="studio-hint">The previous build was interrupted. Accepted steps are saved; resume when ready.</p>}
          {snapshot.clarification && <div className="studio-callout"><h3>Clarification needed</h3><p>{snapshot.clarification.question}</p></div>}
          {snapshot.failure && <div className="studio-callout"><h3>Build stopped</h3><p>{snapshot.failure.message}</p></div>}
          {!!document.assumptions.length && <div className="studio-assumptions"><h3>Example assumptions</h3><ul>{document.assumptions.map((assumption, index) => <li key={index}>{assumption}</li>)}</ul></div>}
          {!!snapshot.warnings.length && <div className="studio-assumptions"><h3>Review warnings</h3><ul>{snapshot.warnings.map(warning => <li key={warning.eventId}>{warning.message}</li>)}</ul></div>}
        </details>
        <details className="studio-panel studio-offline" open={!entry.draftKey}><summary>Offline example editing</summary>
          <h2>Refine the draft</h2><label htmlFor="studio-edit-prompt">Ask for a mock suggestion</label>
          <input id="studio-edit-prompt" value={editPrompt} onChange={event => setEditPrompt(event.target.value)} maxLength={500} />
          <p className="studio-hint">Try “change threshold to 25000”, “rename node read_invoice to Read vendor invoice”, or “switch trigger to webhook”.</p>
          <button type="button" onClick={suggest} disabled={playing || !snapshot.workflow.nodes.length}>Suggest edit</button>
          {proposal && <div className="studio-proposal" aria-label="Proposed edit"><h3>{proposal.description}</h3><div><strong>Before</strong><pre>{proposal.before}</pre></div><div><strong>After</strong><pre>{proposal.after}</pre></div><div className="studio-button-row"><button type="button" className="studio-primary" onClick={() => { if (commit(current => acceptProposal(current, proposal))) { setProposal(null); setNotice('Reviewed change saved to the draft. Nothing was activated.'); } }}>Accept change</button><button type="button" onClick={() => { setProposal(null); setNotice('Suggestion rejected. Draft unchanged.'); }}>Reject change</button></div></div>}
        </details>
      </div>
      <div className="studio-inspector" hidden={rightTab !== 'inspector'}>
        <section className="studio-panel"><h2>Step details</h2>{selected && <NodeAssistant key={selected.id+":"+assistantWorkspace} workflow={snapshot.workflow} node={selected} workspace={assistantWorkspace} dirty={playing || nodeLabel!==selected.label || nodeConfig!==JSON.stringify(selected.config,null,2) || nodeInputs!==JSON.stringify(selected.inputs,null,2) || nodeConnection!==(selected.connectionId||'')} connect={()=>showTool('prompt')} apply={applyNodeSuggestion}/>} {selected ? <form onSubmit={event => { event.preventDefault(); saveNode(); }}><p className="studio-action-type">{selected.actionType}</p><label htmlFor="studio-node-label">Step label</label><input id="studio-node-label" value={nodeLabel} onChange={event => setNodeLabel(event.target.value)} maxLength={100} required />{entry.draftKey && <NodeFields node={selected} workflow={snapshot.workflow} configText={nodeConfig} inputsText={nodeInputs} setConfig={setNodeConfig} setInputs={setNodeInputs}/>}<details className="node-advanced" open={!entry.draftKey}><summary>Advanced JSON</summary><label htmlFor="studio-node-config">Configuration JSON</label><textarea id="studio-node-config" value={nodeConfig} onChange={event => setNodeConfig(event.target.value)} rows={8} spellCheck={false} /><label htmlFor="studio-node-inputs">Typed input mappings JSON</label><textarea id="studio-node-inputs" value={nodeInputs} onChange={event=>setNodeInputs(event.target.value)} rows={5}/></details><label htmlFor="studio-node-connection">Credential connection reference</label><input id="studio-node-connection" value={nodeConnection} onChange={event=>setNodeConnection(event.target.value)} placeholder="Server connection ID; never paste secrets"/><details><summary>Declared outputs</summary><pre>{JSON.stringify(actionRegistry[selected.actionType as ActionType]?.manifest.outputSchema,null,2)}</pre></details><p className="studio-hint">Only the supported fields for this step are accepted. Values are never executed here.</p><button type="submit" className="studio-primary node-save" disabled={playing}>Save step changes</button><div className="studio-permission"><strong>{actionRegistry[selected.actionType as ActionType]?.manifest.sideEffect === 'unsafe_write' ? 'External write · verify outcome' : 'Read or control step'}</strong><p>Required scopes: {actionRegistry[selected.actionType as ActionType]?.manifest.scopes.join(', ') || 'No external account'}</p></div></form> : <p>Select a step on the graph or in the list to edit its label and configuration.</p>}</section>
        <section className="studio-panel"><h2>Connections needed</h2><p>This summary describes draft requirements, not verified account status. Manage and verify workspace connections in Connected Prompt Studio.</p><ul className="studio-connections">{!!browserSteps && <li><span>Browser portal</span><strong>Review connection</strong><small>{browserSteps} browser steps</small></li>}{!!apiSteps && <li><span>Delivery API</span><strong>Review connection</strong><small>{apiSteps} API steps</small></li>}{!browserSteps && !apiSteps && <li>Review each step’s required scopes and the connected workspace catalog.</li>}</ul></section>
        <details className="studio-panel studio-import"><summary>Import an existing draft</summary><p>Import explicitly into this studio draft. Existing workspace drafts remain unchanged.</p>{legacy.error && <p className="studio-import-error">{legacy.error}</p>}{legacy.entries.length > 0 && <><label htmlFor="studio-legacy">Existing browser draft</label><select id="studio-legacy" value={legacyId} onChange={event => setLegacyId(event.target.value)}>{legacy.entries.map(([id, value]) => <option key={id} value={id}>{typeof value === 'object' && value && 'name' in value ? String(value.name) : id}</option>)}</select><button type="button" onClick={() => importValue(legacy.entries.find(([id]) => id === legacyId)?.[1])}>Import selected local draft</button><p className="studio-hint">Old simulated modules may be incompatible; unsupported entries are rejected without changing the original.</p></>}<label htmlFor="studio-import-json">Canonical workflow JSON</label><textarea id="studio-import-json" value={importText} onChange={event => setImportText(event.target.value)} rows={5} spellCheck={false} /><button type="button" onClick={() => { try { importValue(JSON.parse(importText)); } catch (error) { setError(message(error)); } }}>Import workflow JSON</button></details>
      </div><section hidden={rightTab !== 'run'} className="studio-panel"><RunDetails evidence={runEvidence} selectedId={selectedId} /></section></details></aside>
      <ExecutionDrawer workflow={snapshot.workflow} live={liveEvidence} replay={setReplayEvidence} />
    </div>
  </div>;
}
