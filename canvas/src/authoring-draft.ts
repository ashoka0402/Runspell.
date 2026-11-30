import { EdgeSchema, NodeSchema, type Workflow } from '../../shared/index';
import { canonicalWorkflow } from '../../shared/fingerprint';

export function draftContent(workflow: Workflow) {
  return canonicalWorkflow({ ...workflow, id: 'workflow_draft', workspaceId: 'workspace_draft' });
}

type Change = 'added' | 'changed' | 'removed';
export function compareGraph(before: Workflow, after: Pick<Workflow, 'nodes' | 'edges'>) {
  function compare<T extends {id: string}>(previous: T[], next: T[]) {
    const previousById = new Map(previous.map(item => [item.id, item]));
    const nextIds = new Set(next.map(item => item.id));
    const changes: Record<string, Change> = Object.create(null);
    for (const item of next) {
      const old = previousById.get(item.id);
      if (!old) changes[item.id] = 'added';
      else if (JSON.stringify(item) !== JSON.stringify(old)) changes[item.id] = 'changed';
    }
    for (const item of previous) {
      if (!nextIds.has(item.id)) changes[item.id] = 'removed';
    }
    return changes;
  }
  return { nodes: compare(before.nodes, after.nodes), edges: compare(before.edges, after.edges) };
}

export function readGraphEvents(text: string, cursor: number, generationId: string) {
  return text.trim().split(/\r?\n\r?\n/).filter(Boolean).map((frame) => {
    const [id, type, body] = frame.split(/\r?\n/);
    if (id !== `id: ${++cursor}` || !type?.startsWith('event: ') || !body?.startsWith('data: ')) {
      throw new Error('Generation event sequence is incomplete. Reconnect to recover the draft proposal.');
    }
    const event = type.slice(7);
    const data = JSON.parse(body.slice(6));
    if (event === 'candidate.node' || event === 'candidate.edge' || event === 'planning.started') {
      if (data.generationId !== generationId) throw new Error('Generation event belongs to another proposal.');
    }
    if (event === 'candidate.node') return { id: cursor, node: NodeSchema.parse(data.node) };
    if (event === 'candidate.edge') return { id: cursor, edge: EdgeSchema.parse(data.edge) };
    if (event === 'planning.started') return { id: cursor };
    if (event.startsWith('planning.')) return { id: cursor, terminal: data };
    throw new Error('Unrecognized graph event.');
  });
}
