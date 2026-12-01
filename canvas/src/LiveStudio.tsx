import { useEffect, useMemo, useRef, useState } from 'react';
import { CompilePolicySchema, WorkflowSchema, type CompilePolicy, type Workflow } from '../../shared/index';
import { api, graphEvents } from './live-client';
import { compareGraph, draftContent, readGraphEvents } from './authoring-draft';
import type { RunEvidence } from './run-evidence';
import { ConnectedControls } from './ConnectedControls';
import { ConnectionsPanel } from './ConnectionsPanel';
import { RecordingPanel } from './RecordingPanel';

type Remote = { id: string; revision: number; definition: Workflow };
type Entry = { role: 'user' | 'assistant'; text: string };
type Proposal = {
  id: string;
  definition: Workflow;
  localBefore: string;
  assumptions?: string[];
  connectionRequirements?: unknown[];
  workflowId: string;
};
type DraftLink = { id: string; revision: number; localId: string };
type GenerationLink = { id: string; workflowId: string; revision: number };
type Preview = Pick<Workflow, 'nodes' | 'edges'> & { complete: boolean };
type GenerationResult = {
  status: string;
  message?: string;
  question?: string;
  proposal?: { workflowId: string; definition: unknown };
  assumptions?: string[];
  connectionRequirements?: unknown[];
};
export function LiveStudio({ current, onCandidate, selectedId, onRunEvidence, onPreview, tool = 'prompt', draftScope, onPolicy, compact = false, onWorkspaceChange }: {
  current: Workflow;
  tool?: string;
  compact?: boolean;
  onWorkspaceChange?: (workspace:string)=>void;
  draftScope?: string;
  onPolicy?: (policy: CompilePolicy) => boolean;
  onCandidate: (definition: unknown, policy?: CompilePolicy, preservePositions?: boolean, recordUndo?: boolean) => boolean | void;
  selectedId?: string;
  onRunEvidence?: (evidence: RunEvidence) => void;
  onPreview: (preview: Preview | null) => void;
}) {
  const [workspace, setWorkspace] = useState('');
  useEffect(()=>{onWorkspaceChange?.(workspace);},[workspace,onWorkspaceChange]);
  const [workspaces, setWorkspaces] = useState<Array<{ id: string; name: string }>>([]);
  const [remote, setRemote] = useState<Remote | null>(null);
  const [prompt, setPrompt] = useState('');
  const [history, setHistory] = useState<Entry[]>([]);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('Sign in to use the authenticated planner. Provider allowance must be verified before calling Gemini.');
  const [free, setFree] = useState(false);
  const [savedWorkflows, setSavedWorkflows] = useState<Array<{id:string;name:string}>>([]);
  const [loadId, setLoadId] = useState('');
  const [conflict, setConflict] = useState<string | null>(null);
  const [operation, setOperation] = useState(false);
  const [interrupted, setInterrupted] = useState(false);
  const [pendingGeneration, setPendingGeneration] = useState(false);
  const request = useRef<string | null>(null);
  const generation = useRef<{ id: string; before: string } | null>(null);
  const playback = useRef<AbortController | null>(null);
  const latest = useRef({ current, workspace }); latest.current = { current, workspace };
  const saving = useRef<{ result: Promise<Remote>; content: string } | null>(null);
  const remoteRef = useRef<Remote | null>(null);
  const sourceId = useRef<string | null>(null);
  const content = useMemo(() => draftContent(current), [current]);
  const base = `/workspaces/${workspace}`;
  const storageKey = workspace ? `runspell.conversation.${workspace}${draftScope ? '.' + draftScope : ''}` : null;
  const draftKey = `runspell.connected-draft.${workspace}${draftScope ? '.' + draftScope : ''}`;
  const generationKey = 'runspell.pending-generation.' + workspace + (draftScope ? '.' + draftScope : '');
  useEffect(() => {
    request.current = null; setBusy(false); setFree(false); sourceId.current = null;
    remoteRef.current = null; setRemote(null); setProposal(null); setHistory([]);
    setConflict(null); setOperation(false); setSavedWorkflows([]); setLoadId('');
    generation.current = null; setInterrupted(false); setPendingGeneration(false); onPreview(null);
    if (storageKey) { try { const value = JSON.parse(localStorage.getItem(storageKey) ?? '[]'); if (Array.isArray(value)) setHistory(value.filter(item => ['user', 'assistant'].includes(item.role) && typeof item.text === 'string').slice(-40)); } catch {} }
    return () => playback.current?.abort();
  }, [storageKey]);

  function bind(next: Remote, localId: string) {
    sourceId.current = localId;
    remoteRef.current = next;
    setRemote(next);
    try {
      const pointer: DraftLink = { id: next.id, revision: next.revision, localId };
      localStorage.setItem(draftKey, JSON.stringify(pointer));
    } catch { /* the current session retains the revision even when local storage is unavailable */ }
  }
  function conversation(entries: Entry[]) {
    setHistory(entries);
    if (storageKey) try { localStorage.setItem(storageKey, JSON.stringify(entries.slice(-40))); } catch { setNotice('Conversation could not be persisted in this browser.'); }
  }
  function rememberGeneration(next: GenerationLink | null) {
    try {
      if (next) localStorage.setItem(generationKey, JSON.stringify(next));
      else localStorage.removeItem(generationKey);
    } catch { /* session recovery remains available without browser storage */ }
  }
  async function connect() {
    try { const result = await api('/me'); setWorkspaces(result.workspaces); setWorkspace(result.workspaces[0]?.id ?? ''); setNotice(result.workspaces.length ? 'Authenticated. Choose a workspace.' : 'No enrolled workspace. Follow local identity enrollment instructions.'); } catch (error) { setNotice((error as Error).message); }
  }
  async function useWorkspaceCatalog() {
    if (!workspace || !onPolicy) return;
    const chosen = workspace;
    setOperation(true);
    try {
      const catalog = await api(`/workspaces/${chosen}/node-catalog`);
      if (latest.current.workspace !== chosen) return;
      const policy = CompilePolicySchema.parse({workspaceId:'workspace_'+chosen.replaceAll('-',''),allowedOrigins:catalog.allowedOrigins,connections:catalog.connections ?? []});
      if (!onPolicy(policy)) throw new Error('The current draft could not use this catalog. Review the draft and its destinations.');
      setNotice('Workspace action catalog loaded. Approved origins and connection references are available for editing.');
    } catch (error) { setNotice((error as Error).message); }
    finally { if (latest.current.workspace === chosen) setOperation(false); }
  }
  async function listDrafts() {
    try { const result = await api(`${base}/workflows`); setSavedWorkflows(result.workflows); setLoadId(result.workflows[0]?.id ?? ''); }
    catch (error) { setNotice((error as Error).message); }
  }
  async function loadDraft(id = loadId, recover = false) {
    if (saving.current) { setNotice('Wait for the draft save to finish before loading.'); return; }
    const before = content; const selectedWorkspace = workspace;
    setOperation(true);
    try {
      const result: Remote = await api(`${base}/workflows/${id}`);
      const catalog = await api(`${base}/node-catalog`);
      if (latest.current.workspace !== selectedWorkspace || draftContent(latest.current.current) !== before) throw new Error('The canvas changed while loading. Retry after reviewing your edits.');
      if (onCandidate(result.definition, { workspaceId: result.definition.workspaceId, allowedOrigins: catalog.allowedOrigins, connections: catalog.connections ?? [] }, recover || current.id === result.definition.id) === false) throw new Error('The saved draft could not be imported.');
      bind(result, result.definition.id);
      setConflict(null); setProposal(null); onPreview(null); setNotice('Loaded the authoritative server draft.');
    } catch (error) { setNotice((error as Error).message); }
    finally { if (latest.current.workspace === selectedWorkspace) setOperation(false); }
  }

  useEffect(() => {
    if (!workspace) return;
    let link: DraftLink | null = null;
    try { link = JSON.parse(localStorage.getItem(draftKey) ?? 'null'); } catch { return; }
    if (!link || link.localId !== current.id || typeof link.id !== 'string' || !Number.isInteger(link.revision)) return;
    const pointer = link;
    const controller = new AbortController();
    setOperation(true);
    void api(`${base}/workflows/${pointer.id}`, {signal: controller.signal}).then((result: Remote) => {
      if (controller.signal.aborted || latest.current.current.id !== pointer.localId) return;
      if (result.revision !== pointer.revision) {
        setConflict(pointer.id);
        setNotice('The server draft changed while you were away. Local edits are still in this browser.');
        return;
      }
      bind(result, pointer.localId);
      setNotice('Restored the linked workspace draft. Local edits will autosave.');
      try {
        const pending: GenerationLink | null = JSON.parse(localStorage.getItem(generationKey) ?? 'null');
        const before = draftContent(latest.current.current);
        if (pending?.workflowId === result.id && pending.revision === result.revision
          && typeof pending.id === 'string' && /^[0-9a-f-]{36}$/i.test(pending.id) && before === draftContent(result.definition)) {
          generation.current = { id: pending.id, before };
          setInterrupted(true);
          setPendingGeneration(true);
        }
      } catch { /* an unreadable recovery pointer is ignored */ }
    }).catch((error: Error) => {
      if (!controller.signal.aborted) {
        setConflict(pointer.id);
        setNotice(`Could not verify the linked draft revision: ${error.message}. Local edits were kept.`);
      }
    }).finally(() => { if (!controller.signal.aborted) setOperation(false); });
    return () => controller.abort();
  }, [workspace]);

  async function save(): Promise<Remote> {
    if (!workspace) throw new Error('Select an authenticated workspace.');
    if (conflict || operation) throw new Error('Resolve the linked draft state before saving.');
    if (saving.current) {
      if (saving.current.content !== content) throw new Error('Saving an earlier draft. Retry after it finishes.');
      return saving.current.result;
    }
    const { id: _id, workspaceId: _workspace, ...definition } = current;
    const known = remoteRef.current;
    const matching = known && (current.id === known.definition.id || current.id === sourceId.current) ? known : null;
    if (matching && content === draftContent(matching.definition)) return matching;
    const result = (matching
      ? api(`${base}/workflows/${matching.id}`, { method: 'PATCH', body: JSON.stringify({ expectedRevision: matching.revision, definition }) })
      : api(`${base}/workflows`, { method: 'POST', body: JSON.stringify({ definition }) }))
      .then((next: Remote) => {
        if (latest.current.workspace !== workspace) throw new Error('Workspace changed. Reload the authoritative draft.');
        bind(next, current.id);
        return next;
      }).catch((error: Error) => {
        if (matching && error.message === 'REVISION_CONFLICT' && latest.current.workspace === workspace) setConflict(matching.id);
        throw error;
      });
    saving.current = { result, content };
    try { return await result; }
    finally { saving.current = null; }
  }
  useEffect(() => {
    if (busy || operation || conflict || !remote || sourceId.current !== current.id || draftContent(remote.definition) === content) return;
    const timer = setTimeout(() => {
      if (saving.current) return;
      void save().then(() => setNotice('Workspace draft autosaved.')).catch((error: Error) => {
        setNotice(error.message === 'REVISION_CONFLICT' ? 'Server revision conflict. Local edits were kept.' : `Workspace autosave stopped: ${error.message}. Local edits were kept.`);
      });
    }, 650);
    return () => clearTimeout(timer);
  }, [content, busy, conflict, operation, remote, workspace, current.id]);
  async function showGeneration(result: GenerationResult, before: string, id: string, entries = history) {
    if (request.current !== id) return;
    if (result.status === 'running') {
      setInterrupted(true);
      setNotice('Planning is still running. Reconnect to retrieve its saved result.');
      return;
    }
    if (result.status === 'ready' && result.proposal) {
      const definition = WorkflowSchema.parse(result.proposal.definition);
      const controller = new AbortController();
      playback.current?.abort();
      playback.current = controller;
      const preview: Preview = { nodes: [], edges: [], complete: false };
      try {
        const path = `${base}/ai/generations/${id}/graph-events`;
        const events = readGraphEvents(await graphEvents(path, 0, controller.signal), 0, id);
        const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
        for (const event of events) {
          if (controller.signal.aborted || request.current !== id) return;
          if (draftContent(latest.current.current) !== before) break;
          if ('node' in event && event.node) preview.nodes.push(event.node);
          else if ('edge' in event && event.edge) preview.edges.push(event.edge);
          else continue;
          onPreview({ nodes: [...preview.nodes], edges: [...preview.edges], complete: false });
          if (!reduceMotion) await new Promise(resolve => setTimeout(resolve, 32));
        }
      } catch {
        // The validated terminal snapshot is the recovery path for interrupted graph-event delivery.
      }
      if (controller.signal.aborted || request.current !== id) return;
      if (draftContent(latest.current.current) !== before) {
        onPreview(null);
        generation.current = null; rememberGeneration(null); setPendingGeneration(false); setInterrupted(false);
        setNotice('The draft changed during planning. Request a new proposal for the current revision.');
        return;
      }
      setProposal({ id, definition, localBefore: before, workflowId: result.proposal.workflowId, assumptions: result.assumptions, connectionRequirements: result.connectionRequirements });
      onPreview({ nodes: definition.nodes, edges: definition.edges, complete: true });
      setNotice('Validated proposal ready. Review the highlighted changes before applying.');
    } else {
      rememberGeneration(null);
      setNotice(result.message ?? result.question ?? result.status);
    }
    setInterrupted(false);
    generation.current = null;
    setPendingGeneration(false);
    conversation([...entries, { role: 'assistant', text: result.message ?? result.question ?? (result.status === 'ready' ? 'A validated graph proposal is ready for review.' : result.status) }]);
  }

  async function generate() {
    if (!free || !prompt.trim() || busy || interrupted || operation || conflict) return;
    setBusy(true); setProposal(null); onPreview(null);
    const id = crypto.randomUUID(); request.current = id;
    const entries: Entry[] = [...history, { role: 'user', text: prompt }]; conversation(entries);
    try {
      const saved = await save();
      if (request.current !== id || draftContent(latest.current.current) !== content) throw new Error('Canvas changed before planning. Review the current draft and retry.');
      generation.current = { id, before: content };
      rememberGeneration({ id, workflowId: saved.id, revision: saved.revision });
      setPendingGeneration(true);
      const context = history.slice(-4).map(entry => `${entry.role}: ${entry.text}`).join('\n');
      const text = [
        prompt,
        selectedId ? `Selected node ID: ${selectedId}` : '',
        context && prompt.length < 3200 ? `Recent conversation:\n${context.slice(0, 3400 - prompt.length)}` : '',
      ].filter(Boolean).join('\n\n');
      const result = await api(`${base}/workflows/${saved.id}/draft/ai-edit`, { method: 'POST', body: JSON.stringify({ prompt: text, expectedRevision: saved.revision, requestId: id }) });
      await showGeneration(result, content, id, entries);
    } catch (error) {
      if (request.current !== id) return;
      setInterrupted(Boolean(generation.current));
      setNotice((error as Error).message);
    }
    finally { if (request.current === id) { setBusy(false); request.current = null; } }
  }

  async function reconnectGeneration() {
    const pending = generation.current;
    if (!pending || busy) return;
    const { id, before } = pending;
    request.current = id; setBusy(true);
    try {
      await showGeneration(await api(`${base}/ai/generations/${id}`), before, id);
    } catch (error) {
      if (request.current !== id) return;
      if ((error as Error).message === 'GENERATION_NOT_FOUND') {
        generation.current = null; rememberGeneration(null); setPendingGeneration(false); setInterrupted(false);
      }
      setNotice((error as Error).message);
    } finally {
      if (request.current === id) { setBusy(false); request.current = null; }
    }
  }

  async function accept() {
    if (saving.current || busy || operation || conflict) return;
    setBusy(true);
    const acceptedWorkspace = workspace;
    try {
      if (!proposal || content !== proposal.localBefore) throw new Error('The canvas changed after this proposal. Generate a new revision.');
      const catalog = await api(`${base}/node-catalog`);
      if (latest.current.workspace !== acceptedWorkspace || draftContent(latest.current.current) !== proposal.localBefore) throw new Error('The canvas or workspace changed. Generate a new revision.');
      const result = await api(`${base}/workflows/${proposal.workflowId}/draft/apply-patch`, { method: 'POST', body: JSON.stringify({ generationId: proposal.id }) });
      if (latest.current.workspace !== acceptedWorkspace) return;
      if (draftContent(latest.current.current) !== proposal.localBefore) {
        setConflict(result.id);
        throw new Error('The canvas changed while saving. Local edits were kept. Reload the server draft to resolve the revision.');
      }
      const accepted = onCandidate(result.definition, { workspaceId: result.definition.workspaceId, allowedOrigins: catalog.allowedOrigins, connections: catalog.connections ?? [] }, true, true);
      if (accepted === false) setConflict(result.id);
      if (accepted === false) throw new Error('Server revision saved, but canvas import failed. Reload the server draft before continuing.');
      bind(result, result.definition.id); rememberGeneration(null); setProposal(null); onPreview(null); setNotice('Accepted revision saved to the draft.');
    } catch (error) {
      if (proposal && (error as Error).message === 'REVISION_CONFLICT') setConflict(proposal.workflowId);
      setNotice((error as Error).message);
    }
    finally { setBusy(false); }
  }
  async function cancel() {
    const id = generation.current?.id;
    if (!id) return;
    try {
      const outcome = await api(`${base}/ai/generations/${id}/cancel`, { method: 'POST', body: '{}' });
      if (latest.current.workspace !== workspace || generation.current?.id !== id) return;
      playback.current?.abort();
      request.current = null; generation.current = null; rememberGeneration(null); setPendingGeneration(false); setInterrupted(false);
      setProposal(null); onPreview(null); setBusy(false);
      setNotice(outcome.status === 'cancelled' ? 'Generation cancelled.' : 'Generation already finished. Its proposal was dismissed.');
    } catch (error) { setNotice((error as Error).message); }
  }
  const diff = proposal && compareGraph(current, proposal.definition);
  return <section className={`studio-panel${compact ? ' compact-live-panel' : ''}`} aria-label="Authenticated Prompt Studio">
    {!compact && <h2>{tool === 'ghost' ? 'GHOST' : tool === 'execute' ? 'Run workflow' : 'Prompt Studio'}</h2>}<button className="workspace-connect" type="button" disabled={busy || operation} onClick={connect}>{compact ? (workspace ? 'Refresh workspace' : 'Connect workspace') : 'Sign in / load workspaces'}</button>
    {!!workspaces.length && <label>Workspace<select value={workspace} onChange={event => setWorkspace(event.target.value)} disabled={busy || operation}>{workspaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
    {workspace && <details className="workspace-options" open={!compact}><summary>Workspace settings</summary>{onPolicy && <button type="button" disabled={busy || operation} onClick={useWorkspaceCatalog}>Use workspace node catalog</button>}<button type="button" disabled={busy || operation} onClick={listDrafts}>List saved workflows</button>{!!savedWorkflows.length && <><select aria-label="Saved workflow" value={loadId} onChange={event => setLoadId(event.target.value)}>{savedWorkflows.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><button type="button" disabled={busy || operation} onClick={() => loadDraft()}>Load selected workflow</button></>}</details>}
    {conflict && <div role="alert"><p>Local edits are still in this browser. Copy any edits you want to keep before replacing them with the server revision.</p><button type="button" disabled={operation} onClick={() => { if (confirm('Replace this local draft with the saved server revision?')) void loadDraft(conflict, true); }}>Reload server revision</button></div>}
    {(!compact || workspace || !notice.startsWith('Sign in to use')) && <p className="workspace-notice" role="status">{notice}</p>}{!compact && !workspace && <p className="studio-hint">Sign in and load the workspace node catalog before configuring real website URLs or connections. Live actions remain gated.</p>}<div hidden={tool !== 'prompt'}>{(!compact || workspace) && <label><input type="checkbox" checked={free} onChange={event => setFree(event.target.checked)} />I verified free allowance and disabled paid overages for this provider.</label>}
    {(!compact || history.length > 0) && <ol aria-label="AI conversation">{history.map((entry, index) => <li key={index}><strong>{entry.role}: </strong>{entry.text}</li>)}</ol>}
    <label className="prompt-composer"><span className={compact ? 'visually-hidden' : undefined}>Message</span><textarea value={prompt} maxLength={3800} onChange={event => setPrompt(event.target.value)} placeholder={compact ? 'Describe your workflow...' : 'Create, revise or clarify this workflow'} /></label>
    <button className="prompt-propose" type="button" disabled={!workspace || !free || busy || operation || !!conflict || interrupted || !prompt.trim()} title={!workspace ? 'Connect a workspace first' : !free ? 'Verify provider allowance first' : undefined} onClick={generate}>{busy && pendingGeneration ? 'Planning…' : 'Propose workflow changes'}</button>{pendingGeneration && <button type="button" onClick={cancel}>Cancel generation</button>}
    {interrupted && <button type="button" disabled={busy} onClick={reconnectGeneration}>Reconnect to generation</button>}
    {(!compact || workspace) && <button type="button" disabled={!workspace || busy || operation || !!conflict} onClick={() => save().then(() => setNotice('Draft saved to the authenticated workspace.')).catch(error => setNotice(error.message))}>Save draft to workspace</button>}
    </div><div hidden={tool !== 'execute'}><ConnectedControls onRunEvidence={onRunEvidence} workspace={workspace} remote={remote} save={async () => {
      if (busy) throw new Error('Wait for authoring to finish before using execution controls.');
      return save();
    }} selectedId={selectedId} current={current} notice={setNotice} />
    </div><div hidden={compact && !workspace && tool === 'prompt'}><ConnectionsPanel workspace={workspace} /></div><div hidden={tool !== 'ghost'}><RecordingPanel workspace={workspace} current={current} onCandidate={onCandidate} /></div>
    {proposal && diff && <div hidden={tool !== 'prompt'} aria-label="Review AI revision"><h3>Review proposed graph</h3>
      <p>Green marks additions, amber marks changes, and red marks removals. The canvas labels proposed nodes and summarizes changed connections here.</p>
      <ul>{Object.entries(diff.nodes).map(([id, change]) => <li key={id}>{change}: {proposal.definition.nodes.find(node => node.id === id)?.label ?? current.nodes.find(node => node.id === id)?.label ?? id}</li>)}
      {Object.entries(diff.edges).map(([id, change]) => <li key={id}>{change} connection: {id}</li>)}
      {proposal.assumptions?.map((assumption, index) => <li key={index}>{assumption}</li>)}</ul>
      {!!proposal.connectionRequirements?.length && <p>{proposal.connectionRequirements.length} connection requirements need review before activation.</p>}
      <details><summary>Inspect proposed definition</summary><pre>{JSON.stringify(proposal.definition, null, 2)}</pre></details>
      <button type="button" disabled={busy || operation || !!conflict || proposal.localBefore !== content} onClick={accept}>Accept AI revision</button>
      <button type="button" disabled={busy} onClick={() => { rememberGeneration(null); setProposal(null); onPreview(null); }}>Reject AI revision</button>
    </div>}
  </section>;
}
