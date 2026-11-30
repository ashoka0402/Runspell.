import { useEffect, useRef, useState } from 'react';
import type { Workflow } from '../../shared/index';
import { workflowFingerprint } from '../../shared/fingerprint';
import { loadEditorPreferences, saveEditorPreferences } from '../../studio/editor-preferences';
import { describeRunEvent, projectRunEvidence, receiptSchema, type RunEvidence } from './run-evidence';

type Props = {workflow: Workflow; live: RunEvidence; replay: (evidence: RunEvidence | null) => void};

export function RunDetails({evidence, selectedId}: {evidence: RunEvidence; selectedId?: string}) {
  const node = selectedId ? evidence.nodes[selectedId] : undefined;
  const failures = evidence.timeline.filter(event => event.diagnosticCode && (!selectedId || !event.nodeId || event.nodeId === selectedId));
  return <section className="studio-panel"><h2>Run Details</h2>
    {evidence.runId ? <dl>
      <dt>Run</dt><dd>{evidence.runId}</dd>
      <dt>Mode</dt><dd>{evidence.mode ?? 'Unavailable'}</dd>
      <dt>State</dt><dd>{evidence.status ?? 'Unavailable'}</dd>
      {evidence.versionId && <><dt>Version</dt><dd>{evidence.versionId}</dd></>}
      {evidence.source && <><dt>Trigger</dt><dd>{evidence.source}</dd></>}
    </dl> : <p>Open an authorized run or receipt to inspect execution evidence.</p>}
    {evidence.runId && evidence.versionMatches === false && <p>The current draft differs from the recorded version. Inspect the timeline in Flight Recorder.</p>}
    {node && <><h3>Step {selectedId}</h3>
      <dl><dt>State</dt><dd>{node.status}</dd>
        <dt>Duration</dt><dd>{node.durationMs === undefined ? 'Unavailable' : `${node.durationMs} ms`}</dd>
        <dt>Attempt</dt><dd>{node.attempt ?? 'Unavailable'}</dd>
        <dt>Recorded input fields</dt><dd>{node.inputFields?.join(', ') || 'None recorded'}</dd>
        <dt>Recorded output fields</dt><dd>{node.outputFields?.join(', ') || 'None recorded'}</dd>
      </dl><p>Values are redacted from this execution evidence.</p>
    </>}
    {!node && selectedId && evidence.versionMatches && <p>No step evidence recorded for the selected node.</p>}
    {failures.length > 0 && <><h3>Diagnostics</h3><ul>{failures.slice(-20).map((event, index) => <li key={index}>{describeRunEvent(event)}</li>)}</ul></>}
  </section>;
}

export function ExecutionDrawer({workflow, live, replay}: Props) {
  const [panels] = useState(loadEditorPreferences);
  const [open, setOpen] = useState(panels.drawerOpen);
  const [imported, setImported] = useState<Omit<RunEvidence, 'nodes' | 'edges'> | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [hash, setHash] = useState<{workflow: Workflow; digest: string} | null>(null);
  const drawer = useRef<HTMLElement>(null);
  const source = imported ?? live;
  const digest = hash?.workflow === workflow ? hash.digest : '';
  const matches = imported ? !!digest && source.workflowDigest === digest : live.versionMatches === true;

  useEffect(() => {
    let current = true;
    void workflowFingerprint(workflow).then(digest => { if (current) setHash({workflow,digest}); }).catch(() => {});
    return () => { current = false; };
  }, [workflow]);

  useEffect(() => {
    const element = drawer.current;
    if (!element) return;
    let timer: ReturnType<typeof setTimeout>;
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (element.dataset.open === 'true') saveEditorPreferences({drawerHeight: Math.min(700, Math.max(80, element.getBoundingClientRect().height))});
      }, 250);
    });
    observer.observe(element);
    return () => { observer.disconnect(); clearTimeout(timer); };
  }, []);

  useEffect(() => { setCursor(null); }, [source.runId]);
  useEffect(() => {
    if (cursor === null) { replay(null); return; }
    replay(projectRunEvidence({
      runId: source.runId, versionId: source.versionId, source: source.source, mode: source.mode,
      workflowDigest: source.workflowDigest, timeline: source.timeline.slice(0, cursor + 1), versionMatches: matches,
    }));
  }, [cursor, source, matches, replay]);

  return <section data-open={open} ref={drawer} className="studio-execution-drawer" style={{height: open ? panels.drawerHeight : undefined}}>
    <button type="button" aria-expanded={open} onClick={() => {
      setOpen(!open);
      if (open) setCursor(null);
      saveEditorPreferences({drawerOpen: !open});
    }}>Flight Recorder</button>
    {open && <div className="studio-panel">
      <h2>Recorded execution replay</h2>
      <label>Import execution receipt <input type="file" accept="application/json,.json" onChange={async event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        try {
          if (file.size > 2_000_000) throw new Error('Receipt is too large.');
          const data = receiptSchema.parse(JSON.parse(await file.text()));
          setImported({runId: data.runId, mode: data.mode, timeline: data.timeline, workflowDigest: data.workflowDigest,
            versionId: data.run?.version_id, source: data.run?.source});
          setCursor(null);
          setError('');
        } catch { setError('Unsupported receipt. Choose a JSON execution receipt under 2 MB.'); }
      }} /></label>
      {error && <p role="alert">{error}</p>}
      {source.runId ? <>
        <p>Run {source.runId} · {source.mode ?? 'Mode unavailable'} · {imported ? 'Imported receipt' : 'Authorized runtime events'}</p>
        {!matches && <p>Canvas replay requires a matching pinned workflow version. The timeline remains available.</p>}
        <div className="studio-button-row">
          <button type="button" disabled={cursor === null || cursor <= 0} onClick={() => setCursor(value => (value ?? 0) - 1)}>Previous event</button>
          <button type="button" disabled={(cursor ?? -1) >= source.timeline.length - 1} onClick={() => setCursor(value => (value ?? -1) + 1)}>Next event</button>
          <button type="button" disabled={cursor === null} onClick={() => setCursor(null)}>Reset replay</button>
          {imported && <button type="button" onClick={() => {setImported(null);setCursor(null);}}>Close imported receipt</button>}
        </div>
        <ol aria-label="Execution timeline">{source.timeline.map((item, index) => <li key={index} aria-current={index === cursor ? 'step' : undefined}>
          <button type="button" onClick={() => setCursor(index)}>{item.at ?? 'Time unavailable'} · {describeRunEvent(item)}</button>
        </li>)}</ol>
      </> : <p>No authorized run or receipt loaded.</p>}
      <a href="#/runs/recorder">Open full Flight Recorder</a>
    </div>}
  </section>;
}
