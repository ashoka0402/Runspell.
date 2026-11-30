import { useEffect, useState } from 'react';
import { api } from './live-client';

type Approval = { id: string; run_id: string; node_id: string; status: string; expires_at: string };
type Binding = {
  id: string; workflow_id: string; kind: 'webhook' | 'github' | 'schedule'; enabled: boolean;
  configuration: { cron?: string; timezone?: string }; next_run?: string;
};

export function RunApprovals({root, runId, onDecision}: {root: string; runId: string; onDecision: () => void}) {
  const [items, setItems] = useState<Approval[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function load(signal?: AbortSignal) {
    try {
      const result: Approval[] = await api(`${root}/approvals`, { signal });
      if (!signal?.aborted) setItems(result.filter(item => item.run_id === runId));
    } catch (error) { if (!signal?.aborted) setError((error as Error).message); }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [root, runId]);
  async function decide(id: string, decision: 'approved' | 'rejected') {
    setBusy(true);
    setError('');
    try {
      await api(`${root}/approvals/${id}/decision`, { method: 'POST', body: JSON.stringify({ decision }) });
      setItems(current => current.map(item => item.id === id ? {...item, status: decision} : item));
      onDecision();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <section aria-label="Run approvals">
    <h4>Run approvals</h4>
    <button type="button" disabled={busy} onClick={() => void load()}>Refresh approvals</button>
    {error && <p role="alert">{error}</p>}
    {items.length === 0 && <p>No approval recorded for this run.</p>}
    <ul>{items.map(item => <li key={item.id}>
      {item.node_id} · {item.status} · expires {item.expires_at}
      {item.status === 'pending' && <div className="studio-button-row">
        <button type="button" disabled={busy} onClick={() => void decide(item.id, 'approved')}>Approve and resume</button>
        <button type="button" disabled={busy} onClick={() => void decide(item.id, 'rejected')}>Reject approval</button>
      </div>}
    </li>)}</ul>
  </section>;
}

export function TriggerBindings({root, workflowId, versionId}: {root: string; workflowId: string; versionId?: string}) {
  const [bindings, setBindings] = useState<Binding[]>([]);
  const [kind, setKind] = useState<Binding['kind']>('webhook');
  const [cron, setCron] = useState('0 9 * * *');
  const [timezone, setTimezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  async function refresh() {
    const result: Binding[] = await api(`${root}/triggers`);
    setBindings(result.filter(binding => binding.workflow_id === workflowId));
  }
  async function perform(operation: () => Promise<string | void>) {
    setBusy(true);
    setNotice('');
    try {
      const result = await operation();
      await refresh();
      setNotice(result ?? 'Trigger bindings loaded.');
    } catch (error) { setNotice((error as Error).message); }
    finally { setBusy(false); }
  }
  return <details onToggle={event => { if (event.currentTarget.open && !busy) void perform(async () => {}); }}>
    <summary>Trigger settings</summary>
    <p>Manual runs use the execution toolbar. Webhook and schedule bindings start the active version without another manual run request.</p>
    <button type="button" disabled={busy} onClick={() => void perform(async () => {})}>Refresh triggers</button>
    <ul>{bindings.map(binding => <li key={binding.id}>
      {binding.kind} · {binding.enabled ? 'enabled' : 'disabled'}
      {binding.kind === 'schedule' ? <> · {binding.configuration.cron} · {binding.configuration.timezone}{binding.next_run && ` · next ${binding.next_run}`}</> : binding.enabled && <code> /api/v1/hooks/{binding.id}</code>}
      {binding.enabled && <button type="button" disabled={busy} onClick={() => void perform(async () => {
        await api(`${root}/triggers/${binding.id}`, { method: 'DELETE' });
        return 'Trigger disabled.';
      })}>Disable {binding.kind}</button>}
    </li>)}</ul>
    <form onSubmit={event => {
      event.preventDefault();
      if (!versionId || busy) return;
      void perform(async () => {
        const body = kind === 'schedule' ? {workflowId,versionId,kind,cron,timezone,overlap:'skip'} : {workflowId,versionId,kind,secret};
        setSecret('');
        const result = await api(`${root}/triggers`, { method: 'POST', body: JSON.stringify(body) });
        return result.endpoint ? `Trigger enabled. Signed webhook path: ${result.endpoint}` : 'Schedule enabled. Overlapping occurrences are skipped.';
      });
    }}>
      <label>Trigger kind <select value={kind} disabled={busy} onChange={event => { setKind(event.target.value as Binding['kind']); setSecret(''); }}>
        <option value="webhook">Signed webhook</option><option value="github">GitHub PR opened</option><option value="schedule">Schedule</option>
      </select></label>
      {kind === 'schedule' ? <>
        <label>Cron <input required minLength={5} maxLength={100} value={cron} onChange={event => setCron(event.target.value)} /></label>
        <label>IANA timezone <input required value={timezone} onChange={event => setTimezone(event.target.value)} /></label>
      </> : <label>Webhook signing secret <input required type="password" autoComplete="new-password" minLength={32} maxLength={512} value={secret} onChange={event => setSecret(event.target.value)} /></label>}
      <button type="submit" disabled={!versionId || busy}>Enable trigger on active version</button>
      {!versionId && <p>Review and activate this draft before enabling a trigger.</p>}
    </form>
    {notice && <p role="status">{notice}</p>}
  </details>;
}
