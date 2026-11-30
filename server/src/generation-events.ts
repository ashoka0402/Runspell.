import type { Workflow } from '../../shared/index.js';

// Derived only from the persisted, validated outcome; these are authoring events, never run evidence.
export function generationEvents(id: string, state: { status: string; draft?: { definition: Workflow }; proposal?: { definition: Workflow } }) {
  const events: Array<{ id: number; type: string; data: unknown }> = [{ id: 1, type: 'planning.started', data: { generationId: id } }];
  const workflow = state.draft?.definition ?? state.proposal?.definition;
  const add = (type: string, data: unknown) => events.push({ id: events.length + 1, type, data });
  if (state.status === 'ready' && workflow) {
    for (const node of workflow.nodes) add('candidate.node', { generationId: id, node });
    for (const edge of workflow.edges) add('candidate.edge', { generationId: id, edge });
  }
  if (state.status !== 'running') add(`planning.${state.status}`, state);
  return events;
}
