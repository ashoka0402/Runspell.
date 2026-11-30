import { useEffect, useRef, useState } from 'react';
import type { CompilePolicy, Workflow } from '../../shared/index';
import { api } from './live-client';
import { ConnectedControls } from './ConnectedControls';
import { ConnectionsPanel } from './ConnectionsPanel';
import { RecordingPanel } from './RecordingPanel';

type Remote = { id: string; revision: number; definition: Workflow };
type Entry = { role: 'user' | 'assistant'; text: string };
export function LiveStudio({ current, onCandidate, selectedId, onRunStates }: { current: Workflow; onCandidate: (definition: unknown, policy?: CompilePolicy) => boolean | void; selectedId?: string; onRunStates?:(states:Record<string,{status:string;durationMs?:number;attempt?:number}>)=>void }) {
  const [workspace, setWorkspace] = useState('');
  const [workspaces, setWorkspaces] = useState<Array<{ id: string; name: string }>>([]);
  const [remote, setRemote] = useState<Remote | null>(null);
  const [prompt, setPrompt] = useState('');
  const [history, setHistory] = useState<Entry[]>([]);
  const [proposal, setProposal] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('Sign in to use the authenticated planner. Provider allowance must be verified before calling Gemini.');
  const [free, setFree] = useState(false);
  const [savedWorkflows, setSavedWorkflows] = useState<Array<{id:string;name:string}>>([]);
  const [loadId, setLoadId] = useState('');
  const request = useRef<string | null>(null);
  const latest = useRef({ current, workspace }); latest.current = { current, workspace };
  const saving = useRef(false);
  const sourceId = useRef<string | null>(null);
  const base = `/workspaces/${workspace}`;
  const storageKey = workspace ? `runspell.conversation.${workspace}` : null;
  useEffect(() => {
    request.current = null; setBusy(false); setFree(false); sourceId.current = null;
    setRemote(null); setProposal(null); setHistory([]);
    if (storageKey) { try { const value = JSON.parse(localStorage.getItem(storageKey) ?? '[]'); if (Array.isArray(value)) setHistory(value.filter(item => ['user', 'assistant'].includes(item.role) && typeof item.text === 'string').slice(-40)); } catch {} }
  }, [storageKey]);
  function conversation(entries: Entry[]) {
    setHistory(entries);
    if (storageKey) try { localStorage.setItem(storageKey, JSON.stringify(entries.slice(-40))); } catch { setNotice('Conversation could not be persisted in this browser.'); }
  }
  async function connect() {
    try { const result = await api('/me'); setWorkspaces(result.workspaces); setWorkspace(result.workspaces[0]?.id ?? ''); setNotice(result.workspaces.length ? 'Authenticated. Choose a workspace.' : 'No enrolled workspace. Follow local identity enrollment instructions.'); } catch (error) { setNotice((error as Error).message); }
  }
  async function listDrafts() {
    try { const result = await api(`${base}/workflows`); setSavedWorkflows(result.workflows); setLoadId(result.workflows[0]?.id ?? ''); }
    catch (error) { setNotice((error as Error).message); }
  }
  async function loadDraft() {
    const before = JSON.stringify(current); const selectedWorkspace = workspace;
    try {
      const result = await api(`${base}/workflows/${loadId}`);
      const catalog = await api(`${base}/node-catalog`);
      if (latest.current.workspace !== selectedWorkspace || JSON.stringify(latest.current.current) !== before) throw new Error('The canvas changed while loading. Retry after reviewing your edits.');
      if (onCandidate(result.definition, { workspaceId: result.definition.workspaceId, allowedOrigins: catalog.allowedOrigins, connections: [] }) === false) throw new Error('The saved draft could not be imported.');
      sourceId.current = result.definition.id; setRemote(result); setProposal(null); setNotice('Loaded the authoritative server draft.');
    } catch (error) { setNotice((error as Error).message); }
  }
  async function save(): Promise<Remote> {
    if (!workspace) throw new Error('Select an authenticated workspace.');
    const { id: _id, workspaceId: _workspace, ...definition } = current;
    const matching = remote && (current.id === remote.definition.id || current.id === sourceId.current);
    const result = matching
      ? await api(`${base}/workflows/${remote.id}`, { method: 'PATCH', body: JSON.stringify({ expectedRevision: remote.revision, definition }) })
      : await api(`${base}/workflows`, { method: 'POST', body: JSON.stringify({ definition }) });
    if (latest.current.workspace !== workspace) throw new Error('Workspace changed. Reload the authoritative draft.');
    sourceId.current = current.id; setRemote(result); return result;
  }
  async function generate() {
    if (!free || !prompt.trim() || busy) return;
    setBusy(true); setProposal(null);
    const id = crypto.randomUUID(); request.current = id;
    const entries: Entry[] = [...history, { role: 'user', text: prompt }]; conversation(entries);
    try {
      const saved = await save();
      // Manual edits are saved before planning, so the server revision is authoritative.
      const text = selectedId ? `${prompt}\nSelected node ID: ${selectedId}` : prompt;
      const result = await api(`${base}/workflows/${saved.id}/draft/ai-edit`, { method: 'POST', body: JSON.stringify({ prompt: text, expectedRevision: saved.revision, requestId: id }) });
      if (request.current !== id) return;
      if (result.status === 'ready' && result.proposal) { setProposal({ ...result, localBefore: JSON.stringify(current) }); setNotice('Validated proposal ready. Review before applying.'); }
      else setNotice(result.message ?? result.status);
      conversation([...entries, { role: 'assistant', text: result.message ?? (result.status === 'ready' ? 'A validated graph proposal is ready for review.' : result.status) }]);
    } catch (error) { if (request.current === id) setNotice((error as Error).message); }
    finally { if (request.current === id) { setBusy(false); request.current = null; } }
  }
  async function accept() {
    if (saving.current) return;
    saving.current = true; setBusy(true);
    const acceptedWorkspace = workspace;
    try {
      if (!proposal || JSON.stringify(current) !== proposal.localBefore) throw new Error('The canvas changed after this proposal. Generate a new revision.');
      const result = await api(`${base}/workflows/${proposal.proposal.workflowId}/draft/apply-patch`, { method: 'POST', body: JSON.stringify({ generationId: proposal.id }) });
      const catalog = await api(`${base}/node-catalog`);
      if (latest.current.workspace !== acceptedWorkspace || JSON.stringify(latest.current.current) !== proposal.localBefore) throw new Error('The canvas or workspace changed while saving. Reload the saved server revision before applying it locally.');
      const accepted = onCandidate(result.definition, { workspaceId: result.definition.workspaceId, allowedOrigins: catalog.allowedOrigins, connections: [] });
      if (accepted === false) throw new Error('Server revision saved, but canvas import failed. Reload the server draft before continuing.');
      sourceId.current = result.definition.id; setRemote(result); setProposal(null); setNotice('Accepted revision saved. No workflow was activated or executed.');
    } catch (error) { setNotice((error as Error).message); }
    finally { saving.current = false; setBusy(false); }
  }
  async function cancel() {
    const id = request.current;
    if (!id) return;
    try { await api(`${base}/ai/generations/${id}/cancel`, { method: 'POST', body: '{}' }); request.current = null; setBusy(false); setNotice('Generation cancelled; no proposal applied.'); } catch (error) { setNotice((error as Error).message); }
  }
  return <section className="studio-panel" aria-label="Authenticated Prompt Studio">
    <h2>Connected Prompt Studio</h2><button type="button" onClick={connect}>Sign in / load workspaces</button>
    {!!workspaces.length && <label>Workspace<select value={workspace} onChange={event => setWorkspace(event.target.value)} disabled={busy}>{workspaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
    {workspace && <div><button type="button" disabled={busy} onClick={listDrafts}>List saved workflows</button>{!!savedWorkflows.length && <><select aria-label="Saved workflow" value={loadId} onChange={event => setLoadId(event.target.value)}>{savedWorkflows.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><button type="button" disabled={busy} onClick={loadDraft}>Load selected workflow</button></>}</div>}
    <p role="status">{notice}</p><label><input type="checkbox" checked={free} onChange={event => setFree(event.target.checked)} />I verified free allowance and disabled paid overages for this provider.</label>
    <ol aria-label="AI conversation">{history.map((entry, index) => <li key={index}><strong>{entry.role}: </strong>{entry.text}</li>)}</ol>
    <label>Message<textarea value={prompt} maxLength={3800} onChange={event => setPrompt(event.target.value)} placeholder="Create, revise or clarify this workflow" /></label>
    <button type="button" disabled={!workspace || !free || busy || !prompt.trim()} onClick={generate}>{busy ? 'Planning…' : 'Propose workflow changes'}</button>{busy && <button type="button" onClick={cancel}>Cancel generation</button>}
    <button type="button" disabled={!workspace || busy} onClick={() => save().then(() => setNotice('Draft saved to the authenticated workspace.')).catch(error => setNotice(error.message))}>Save draft to workspace</button>
    <ConnectedControls onStates={onRunStates} workspace={workspace} remote={remote} save={save} selectedId={selectedId} current={current} notice={setNotice} />
    <ConnectionsPanel workspace={workspace} />
    <RecordingPanel workspace={workspace} current={current} onCandidate={onCandidate} />
    {proposal && <div aria-label="Review AI revision"><h3>Review proposed graph</h3><pre>{JSON.stringify(proposal.proposal.definition, null, 2)}</pre><button type="button" onClick={accept}>Accept AI revision</button><button type="button" onClick={() => setProposal(null)}>Reject AI revision</button></div>}
  </section>;
}
