import { expect, test } from '@playwright/test';
import { createStudioDocument } from '../../studio/model';
import type { Workflow } from '../../shared';

const workspaceId = '550e8400-e29b-41d4-a716-446655440000';
const draftId = '550e8400-e29b-41d4-a716-446655440001';
const api = 'http://127.0.0.1:8002/api/v1';
const workspacePath = `/workspaces/${workspaceId}`;
const draftPath = `${workspacePath}/workflows/${draftId}`;
const studioKey = 'relay.studio.v1';

test('connected proposal review preserves positions and conflicts preserve local edits after refresh', async ({ page, baseURL }) => {
  const initial = createStudioDocument();
  initial.snapshot.workflow.nodes = [{id: 'return', label: 'Return data', actionType: 'output.return', actionVersion: 1, config: {}, inputs: { data: {kind: 'literal', value: {ok: true}} }}];
  initial.positions = { return: { x: 100, y: 180 } };
  const remoteWorkflowId = 'workflow_' + draftId.replaceAll('-', '');
  const remoteWorkspaceId = 'workspace_' + workspaceId.replaceAll('-', '');
  let remote = { id: draftId, revision: 0, definition: { ...initial.snapshot.workflow, id: remoteWorkflowId, workspaceId: remoteWorkspaceId } };
  let candidate: Workflow | undefined;
  let generationId: string | undefined;
  let plannerRequests = 0;
  let writes = 0;
  const headers = {
    'Access-Control-Allow-Origin': baseURL!,
    'Access-Control-Allow-Methods': 'GET, OPTIONS, POST, PATCH',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Last-Event-ID',
  };
  await page.addInitScript(() => {
    Object.assign(window, {Clerk: {session: {getToken: async () => 'test-session'}}});
  });
  await page.route(`${api}/**`, async route => {
    const method = route.request().method();
    const path = route.request().url().slice(api.length);
    if (method === 'OPTIONS') return route.fulfill({headers, status: 204});
    if (path === '/me') return route.fulfill({headers, json: { workspaces: [{id: workspaceId, name: 'Workspace'}] }});
    if (path === `${workspacePath}/workflows` && method === 'POST') return route.fulfill({headers, json: remote});
    if (path === `${workspacePath}/node-catalog`) return route.fulfill({headers, json: { allowedOrigins: [], connections: [], actions: [] }});
    if (path === draftPath && method === 'GET') return route.fulfill({headers, json: remote});
    if (path === draftPath && method === 'PATCH') {
      const body = route.request().postDataJSON();
      writes++;
      if (body.expectedRevision !== remote.revision) return route.fulfill({headers, status: 409, json: {code: 'REVISION_CONFLICT'}});
      remote = { ...remote, revision: remote.revision + 1, definition: { ...body.definition, id: remoteWorkflowId, workspaceId: remoteWorkspaceId } };
      return route.fulfill({headers, json: remote});
    }
    if (path === `${draftPath}/draft/ai-edit`) {
      plannerRequests++;
      generationId = route.request().postDataJSON().requestId;
      candidate = structuredClone(remote.definition);
      candidate.nodes[0]!.label = 'Return confirmed data';
      return route.fulfill({headers, json: { id: generationId, status: 'ready', proposal: { workflowId: draftId, expectedRevision: remote.revision, definition: candidate } }});
    }
    if (path === `${workspacePath}/ai/generations/${generationId}`) {
      return route.fulfill({headers, json: { id: generationId, status: 'ready', proposal: { workflowId: draftId, expectedRevision: remote.revision, definition: candidate } }});
    }
    if (path === `${workspacePath}/ai/generations/${generationId}/graph-events`) {
      const node = JSON.stringify({ generationId, node: candidate!.nodes[0] });
      return route.fulfill({headers, contentType: 'text/event-stream', body: `id: 1\nevent: planning.started\ndata: ${JSON.stringify({generationId})}\n\nid: 2\nevent: candidate.node\ndata: ${node}\n\n`});
    }
    if (path === `${draftPath}/draft/apply-patch`) {
      remote = { ...remote, revision: remote.revision + 1, definition: candidate! };
      return route.fulfill({headers, json: remote});
    }
    return route.fulfill({headers, status: 404, json: {code:'NOT_FOUND'}});
  });

  await page.goto('/');
  await page.evaluate(([key, draft]) => localStorage.setItem(key, draft), [studioKey, JSON.stringify(initial)]);
  await page.goto('/app/#/studio');
  await page.getByRole('button', { name: 'Sign in / load workspaces' }).click();
  await page.getByRole('button', { name: 'Save draft to workspace' }).click();
  await expect(page.getByText('Draft saved to the authenticated workspace.')).toBeVisible();
  await page.getByLabel('I verified free allowance', {exact: false}).check();
  await page.getByLabel('Message', {exact: true}).fill('Rename the returned data');
  await page.getByRole('button', { name: 'Propose workflow changes' }).click();
  await expect(page.locator('[data-proposal=changed]')).toBeVisible();
  await expect(page.locator('.studio-step-strip button')).toContainText('Return data');
  await page.reload();
  await page.getByRole('button', { name: 'Sign in / load workspaces' }).click();
  await page.getByRole('button', { name: 'Reconnect to generation' }).click();
  await expect(page.locator('[data-proposal=changed]')).toBeVisible();
  expect(plannerRequests).toBe(1);
  await page.getByRole('button', {name: 'Accept AI revision'}).click();
  const stored = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), studioKey);
  await expect.poll(async () => (await stored()).snapshot.workflow.nodes[0].label).toBe('Return confirmed data');
  expect((await stored()).positions.return).toEqual({ x: 100, y: 180 });

  await page.reload();
  await page.getByRole('button', { name: 'Sign in / load workspaces' }).click();
  await expect(page.getByText('Restored the linked workspace draft.')).toBeVisible();
  await page.locator('.studio-step-strip button').click();
  await page.getByLabel('Step label').fill('First workspace autosave');
  await expect.poll(() => remote.definition.nodes[0]?.label).toBe('First workspace autosave');
  await page.getByRole('tab', { name: 'Prompt Studio', exact: true }).click();
  await expect(page.getByText('Workspace draft autosaved.')).toBeVisible();
  remote = { ...remote, revision: remote.revision + 1 };
  await page.getByRole('tab', { name: 'Node Inspector', exact: true }).click();
  await page.getByLabel('Step label').fill('Unsaved conflict');
  await expect.poll(async () => (await stored()).snapshot.workflow.nodes[0].label).toBe('Unsaved conflict');
  await page.getByRole('tab', { name: 'Prompt Studio', exact: true }).click();
  await expect(page.getByRole('button', {name: 'Reload server revision'})).toBeVisible();
  expect(writes).toBe(2);
  expect((await stored()).snapshot.workflow.nodes[0].label).toBe('Unsaved conflict');
  expect(remote.definition.nodes[0]?.label).toBe('First workspace autosave');
});
