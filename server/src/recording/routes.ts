import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import type { Page } from '@playwright/test';
import { z } from 'zod';
import { startRecording, recordingToNodes, type Recording } from './recorder.js';

type InWorkspace = <T>(request: FastifyRequest, workspace: string, write: boolean, work: (client: PoolClient, actor: string) => Promise<T>) => Promise<T>;
export type RecordingSessionFactory = (context: { workspace: string; actor: string; connection: string }) => Promise<{ page: Page; allowedUrls: string[]; release: () => Promise<void> }>;

export function registerRecordingRoutes(app: FastifyInstance, options: { inWorkspace: InWorkspace; sessionFactory?: RecordingSessionFactory }) {
  const base = '/api/v1/workspaces/:wid/recordings';
  const workspace = z.object({ wid: z.uuid() });
  const item = workspace.extend({ rid: z.uuid() });
  type Entry = { workspace: string; actor: string; finish: () => Promise<void>; recording?: Recording };
  const sessions = new Map<string, Entry>();
  const reserved = new Set<string>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  function timer(callback: () => void, milliseconds: number) {
    const handle = setTimeout(() => { timers.delete(handle); callback(); }, milliseconds);
    timers.add(handle); handle.unref(); return handle;
  }
  app.post(base, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const path = workspace.safeParse(request.params);
    const body = z.strictObject({ connectionId: z.uuid(), consent: z.literal(true) }).safeParse(request.body);
    if (!path.success || !body.success) return reply.code(422).send({ code: 'INVALID_RECORDING_REQUEST' });
    const wid = path.data.wid;
    const actor = await options.inWorkspace(request, wid, true, async (client, actor) => {
      const connection = await client.query('SELECT id FROM runspell.connections WHERE workspace_id=$1 AND id=$2 AND kind=\'browser\' AND revoked_at IS NULL', [wid, body.data.connectionId]);
      return connection.rowCount ? actor : null;
    });
    if (!actor) return reply.code(404).send({ code: 'CONNECTION_NOT_FOUND' });
    if (!options.sessionFactory) return reply.code(503).send({ code: 'RECORDING_SESSION_PROVIDER_NOT_CONFIGURED' });
    if (reserved.has(wid) || sessions.size >= 100) return reply.code(409).send({ code: 'RECORDING_CAPACITY_REACHED' });
    reserved.add(wid);
    let session: Awaited<ReturnType<RecordingSessionFactory>> | undefined;
    try {
      session = await options.sessionFactory({ workspace: wid, actor, connection: body.data.connectionId });
      const recorder = await startRecording(session.page, { workspaceId: wid, actorWorkspaceId: wid, consent: true, managedSession: true, allowedUrls: session.allowedUrls });
      const rid = randomUUID();
      let finishing: Promise<void> | undefined;
      let released = false;
      const managed = session;
      const entry: Entry = { workspace: wid, actor, finish: () => {
        if (!finishing) finishing = (async () => {
          try { entry.recording = await recorder.stop(); }
          finally { if (!released) { await managed.release(); released = true; reserved.delete(wid); } }
        })().catch(error => { finishing = undefined; throw error; });
        return finishing;
      } };
      sessions.set(rid, entry);
      timer(() => { void entry.finish().catch(() => {}); }, 120000);
      timer(() => { void entry.finish().then(() => sessions.delete(rid)).catch(() => {}); }, 300000);
      return reply.code(201).send({ id: rid, status: 'recording', expiresInSeconds: 120 });
    } catch {
      if (session) { try { await session.release(); reserved.delete(wid); } catch {} }
      else reserved.delete(wid);
      return reply.code(503).send({ code: 'RECORDING_SESSION_START_FAILED' });
    }
  });
  for (const operation of ['finish', 'convert'] as const) app.post(`${base}/:rid/${operation}`, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const path = item.safeParse(request.params);
    if (!path.success) return reply.code(400).send({ code: 'INVALID_RECORDING_PATH' });
    const { wid, rid } = path.data;
    const actor = await options.inWorkspace(request, wid, true, async (_client, actor) => actor);
    const entry = sessions.get(rid);
    if (!entry || entry.workspace !== wid || entry.actor !== actor) return reply.code(404).send({ code: 'RECORDING_NOT_FOUND' });
    if (operation === 'convert') {
      if (!entry.recording) return reply.code(409).send({ code: 'FINISH_RECORDING_FIRST' });
      return { ...recordingToNodes(entry.recording), requiresReview: true, executionAuthorized: false };
    }
    try { await entry.finish(); return { id: rid, status: 'stopped', recording: entry.recording }; }
    catch { return reply.code(503).send({ code: 'RECORDING_CLEANUP_PENDING' }); }
  });
  app.addHook('onClose', async () => {
    for (const handle of timers) clearTimeout(handle);
    await Promise.allSettled([...sessions.values()].map(entry => entry.finish()));
  });
}
