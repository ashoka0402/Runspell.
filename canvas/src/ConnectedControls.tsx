import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import type { Workflow } from '../../shared/index';
import { canonicalWorkflow, workflowFingerprint } from '../../shared/fingerprint';
import { api } from './live-client';
import { eventPageSchema, liveRunSchema, projectRunEvidence, type RunEvidence, type RunEvent } from './run-evidence';
import { RunApprovals, TriggerBindings } from './RuntimeBindings';

export type RemoteDraft = {id: string; revision: number; definition: Workflow};
type Props = {
  onRunEvidence?: (evidence: RunEvidence) => void;
  workspace: string;
  remote: RemoteDraft | null;
  save: () => Promise<RemoteDraft>;
  selectedId?: string;
  current: Workflow;
  notice: (text: string) => void;
};
type Active = {workflowId: string; versionId: string; graph: string; workflowDigest: string; revision: number; workspace: string};
const runReference = z.object({id: z.uuid(), status: z.string()});
const terminal = new Set(['succeeded', 'failed', 'cancelled', 'rejected', 'expired', 'needs_attention']);

export function ConnectedControls(props: Props) {
  const [mode, setMode] = useState<'read_only' | 'controlled_write'>('read_only');
  const [reviewedGraph, setReviewedGraph] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState<Active | null>(null);
  const [tracked, setTracked] = useState<{id: string; workspace: string} | null>(null);
  const [evidence, setEvidence] = useState<Omit<RunEvidence, 'nodes' | 'edges'>>({timeline: []});
  const [resume, setResume] = useState(0);
  const [runInputs, setRunInputs] = useState('{}');
  const [lookup, setLookup] = useState('');
  const [message, setMessage] = useState('');
  const [fingerprint, setFingerprint] = useState<{graph: string; digest: string} | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const lock = useRef(false);
  const pending = useRef<{key: string; request: string} | null>(null);
  const cursor = useRef('0');
  const root = `/workspaces/${props.workspace}/runtime`;
  const graph = canonicalWorkflow(props.current);
  const confirmed = reviewedGraph === graph;
  const boundVersion = active && active.workspace === props.workspace && active.graph === graph ? active : null;
  const runId = tracked?.workspace === props.workspace ? tracked?.id : undefined;
  const status = evidence.runId === runId ? evidence.status : undefined;

  useEffect(() => {
    setActive(null);
    setTracked(null);
    setReviewedGraph(null);
    setLookup('');
    setMessage('');
    pending.current = null;
  }, [props.workspace]);

  useEffect(() => {
    let current = true;
    void workflowFingerprint(props.current).then(digest => { if (current) setFingerprint({graph,digest}); }).catch(() => {});
    return () => { current = false; };
  }, [graph]);

  const draftDigest = fingerprint?.graph === graph ? fingerprint.digest : undefined;
  const reviewedDigest = boundVersion?.workflowDigest;
  useEffect(() => {
    const current = runId && evidence.runId === runId ? evidence : {timeline: []};
    const expected = 'workflowDigest' in current ? current.workflowDigest : undefined;
    latest.current.onRunEvidence?.(projectRunEvidence({
      ...current, versionMatches: !!expected && (expected === draftDigest || expected === reviewedDigest),
    }));
  }, [draftDigest, reviewedDigest, evidence, runId]);

  useEffect(() => {
    if (!runId) {
      cursor.current = '0';
      setEvidence({timeline: []});
      return;
    }
    const controller = new AbortController();
    setEvidence(current=>current.runId===runId?{...current,tracking:'polling'}:current);
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    async function poll() {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
        const result = liveRunSchema.parse(await api(`${root}/runs/${runId}`, {signal}));
        const page = eventPageSchema.parse(await api(`${root}/runs/${runId}/events?after=${cursor.current}`, {signal}));
        if (controller.signal.aborted) return;
        cursor.current = page.nextCursor;
        const events: RunEvent[] = page.events.map(({at, event}) => ({ ...event, at }));
        setEvidence(current => ({
          runId: result.id, status: result.status, mode: result.mode,
          versionId: result.version_id, source: result.source, workflowDigest: result.workflowDigest,
          tracking: terminal.has(result.status) && page.events.length < 500 ? 'complete' : 'polling',
          timeline: [...(current.runId === result.id ? current.timeline : []), ...events].slice(-10000),
        }));
        failures = 0;
        setMessage('');
        if (page.events.length === 500) { timer = setTimeout(poll, 0); return; }
        if (terminal.has(result.status)) return;
      } catch (error) {
        if (controller.signal.aborted) return;
        ++failures;
        setEvidence(current=>current.runId===runId?{...current,tracking:failures>=5?'paused':'retrying'}:current);
        if (failures >= 5) {
          setMessage(`Run updates stopped: ${(error as Error).message}. Reconnect to inspect the recorded outcome.`);
          return;
        }
      }
      timer = setTimeout(poll, document.hidden ? 10000 : Math.min(750 * 2 ** failures, 10000));
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [runId, root, resume]);

  function track(id: string, initialStatus?: string) {
    cursor.current = '0';
    setEvidence({timeline: [], runId: id, status: initialStatus,tracking:'polling'});
    setTracked({id, workspace: props.workspace});
    setResume(value => value + 1);
  }

  async function action(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try { await work(); }
    catch (error) { props.notice((error as Error).message); }
    finally { lock.current = false; setBusy(false); }
  }

  function sameContext() {
    if (latest.current.workspace !== props.workspace || canonicalWorkflow(latest.current.current) !== graph) {
      throw new Error('The draft or workspace changed. Review the current version before retrying.');
    }
  }

  async function activate() {
    const draft = await props.save();
    sameContext();
    const result = await api(`${root}/workflows/${draft.id}/activate`, {
      method: 'POST', body: JSON.stringify({expectedRevision: draft.revision, mode}),
    });
    const versionId = z.uuid().parse(result.id);
    const workflowDigest = await workflowFingerprint(draft.definition);
    const currentGraph = canonicalWorkflow(latest.current.current);
    const savedGraph = canonicalWorkflow(draft.definition);
    if (latest.current.workspace !== props.workspace || (currentGraph !== graph && currentGraph !== savedGraph)) {
      throw new Error('The draft or workspace changed during activation. Review the active version.');
    }
    pending.current = null;
    setActive({workflowId: draft.id, versionId, graph: currentGraph, workflowDigest, revision: draft.revision, workspace: props.workspace});
    props.notice(`Activated immutable revision ${draft.revision} in ${result.mode} mode.`);
  }

  async function start() {
    if (!boundVersion) throw new Error('Activate a reviewed version first.');
    sameContext();
    const inputs: unknown = JSON.parse(runInputs);
    if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) throw new Error('Run inputs must be a JSON object.');
    const body = JSON.stringify({inputs, versionId: boundVersion.versionId});
    const request = `${boundVersion.workflowId}:${body}`;
    if (pending.current && pending.current.request !== request) {
      throw new Error('A run request could have reached the server. Restore its inputs and retry before changing them.');
    }
    const key = pending.current?.key ?? crypto.randomUUID();
    pending.current = {key, request};
    let result: z.infer<typeof runReference>;
    try {
      result = runReference.parse(await api(`${root}/workflows/${boundVersion.workflowId}/runs`, {
        method: 'POST', headers: {'Idempotency-Key': key}, body,
      }));
    } catch (error) {
      if (['ACTIVE_VERSION_CHANGED','LIVE_VERSION_NOT_ACTIVE','INVALID_TRIGGER_INPUT','LIVE_ACCEPTANCE_GATE_BLOCKED'].includes((error as Error).message)) {
        pending.current = null;
      }
      throw error;
    }
    if (latest.current.workspace !== props.workspace) return;
    pending.current = null;
    track(result.id, result.status);
    props.notice(`Run ${result.id} accepted. Check the timeline for the observed outcome.`);
  }

  async function testNode(testMode: 'validate' | 'read_only') {
    if (!props.selectedId) throw new Error('Select a node first.');
    const draft = await props.save();
    sameContext();
    const result = await api(`/workspaces/${props.workspace}/workflows/${draft.id}/nodes/${props.selectedId}/test`, {
      method: 'POST', body: JSON.stringify({expectedRevision: draft.revision, mode: testMode}),
    });
    sameContext();
    props.notice(testMode === 'validate'
      ? `Node validation: ${result.status}. Schema check only.`
      : `Read-only node test: ${result.status}. Evidence: ${result.evidence ?? 'unavailable'}.`);
  }

  async function download() {
    if (!runId) return;
    const result = await api(`${root}/runs/${runId}/receipt`);
    const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], {type: 'application/json'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = `run-${runId}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <section className="studio-panel" aria-label="Authorized execution controls">
    <h3>Execution toolbar</h3>
    <p id="studio-run-help">Start manual run executes an explicitly activated, immutable version. Build mock draft only creates an offline example. Live actions require configured server gates, verified connections where required, approved test targets and $0 additional spend.</p>
    <label>Execution mode <select value={mode} disabled={busy} onChange={event => {
      setMode(event.target.value as typeof mode); setReviewedGraph(null); setActive(null);
    }}><option value="read_only">Read-only live</option><option value="controlled_write">Controlled test writes</option></select></label>
    <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setReviewedGraph(event.target.checked ? graph : null)} />
      I reviewed this workflow, its permissions and test destinations. All providers are within verified free allowances.
      {mode === 'controlled_write' && ' I authorize the reviewed controlled test writes.'}
    </label>
    <label>Manual run inputs (JSON) <textarea value={runInputs} onChange={event => setRunInputs(event.target.value)}
      disabled={busy || !!runId && !!status && !terminal.has(status)} maxLength={16000} />
    </label>
    <div className="studio-button-row">
      <button type="button" disabled={busy || !confirmed || !props.workspace} onClick={() => action(activate)}>Activate reviewed version</button>
      <button type="button" disabled={busy || !confirmed || !boundVersion || !!runId && (!status || !terminal.has(status))} aria-describedby="studio-run-help" onClick={() => action(start)}>
        {runId ? 'Start another manual run' : 'Start manual run'}
      </button>
      <button type="button" disabled={busy || !props.workspace || !props.selectedId} onClick={() => action(() => testNode('validate'))}>Validate selected node</button>
      <button type="button" disabled={busy || !confirmed || !props.workspace || !props.selectedId} onClick={() => action(() => testNode('read_only'))}>Test selected node read-only</button>
    </div>
    {active && <p>Active revision {active.revision}{!boundVersion && ' · Draft changed. Review and activate it before starting a new run.'}</p>}
    {props.workspace && <form onSubmit={event => {
      event.preventDefault();
      void action(async () => {
        const id = z.uuid().safeParse(lookup.trim());
        if (!id.success) throw new Error('Enter a recorded run ID.');
        await api(`${root}/runs/${id.data}`);
        if (latest.current.workspace === props.workspace) track(id.data);
      });
    }}><label>Recorded run ID <input value={lookup} onChange={event => setLookup(event.target.value)} required maxLength={36} /></label>
      <button type="submit" disabled={busy}>Open recorded run</button>
    </form>}
    {runId && <>
      <p role="status">Run {runId}: {status ?? 'loading recorded state'}</p>
      {message && <p role="alert">{message}</p>}
      <div className="studio-button-row">
        <button type="button" disabled={busy || !status || terminal.has(status)} onClick={() => action(async () => {
          const result = await api(`${root}/runs/${runId}/cancel`, {method: 'POST', body: '{}'});
          props.notice(`Cancellation requested. Server reports ${result.status}.`);
          setResume(value => value + 1);
        })}>Cancel run</button>
        <button type="button" onClick={() => setResume(value => value + 1)}>Reconnect run state</button>
        <button type="button" disabled={busy} onClick={() => action(download)}>Download actual receipt</button>
      </div>
      { status === 'awaiting_approval' && <RunApprovals key={runId} root={root} runId={runId} onDecision={() => setResume(value => value + 1)} />}
    </>}
    {props.workspace && props.remote && <TriggerBindings key={`${root}:${props.remote.id}`} root={root} workflowId={props.remote.id}
      versionId={confirmed && boundVersion?.workflowId === props.remote.id ? boundVersion.versionId : undefined} />}
  </section>;
}
