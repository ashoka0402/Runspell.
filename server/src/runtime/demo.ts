import type { FastifyInstance } from 'fastify';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';

/** Register only on a dedicated loopback test server, never on the public API. */
export function registerDemoPortal(app: FastifyInstance, directory: string, receiverToken: string) {
  if (receiverToken.length < 32) throw new Error('DEMO_RECEIVER_TOKEN_TOO_SHORT');
  const authenticated = (header: string | undefined) => {
    const actual = Buffer.from(header ?? ''); const expected = Buffer.from(`Bearer ${receiverToken}`);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  };
  app.get('/invoices/:id', async (request, reply) => {
    const { id } = z.object({ id: z.enum(['below', 'above']) }).parse(request.params);
    const amount = id === 'above' ? 64000 : 12000;
    return reply.type('text/html').send(`<!doctype html><title>Runspell controlled test portal</title><h1>Controlled test invoice</h1><p>Test data only; INR</p><span data-invoice-id>TEST-${id.toUpperCase()}</span><span data-invoice-amount>${amount}</span><a data-download-invoice download href="/invoices/${id}/download">Download test invoice</a><button type="button" onclick="document.querySelector('[data-result]').hidden=false">Show details</button><p data-result hidden>Verified test data</p>`);
  });
  app.get('/invoices/:id/download', async (request, reply) => {
    const { id } = z.object({ id: z.enum(['below', 'above']) }).parse(request.params);
    return reply.header('Content-Disposition', `attachment; filename="test-${id}.txt"`).type('text/plain').send(`Controlled invoice TEST-${id.toUpperCase()}\nINR ${id === 'above' ? 64000 : 12000}\n`);
  });
  app.post('/results', async (request, reply) => {
    if (!authenticated(request.headers.authorization)) return reply.code(401).send({ code: 'UNAUTHORIZED' });
    const key = z.string().min(1).max(200).parse(request.headers['idempotency-key']);
    const value = z.strictObject({ invoiceId: z.string().regex(/^TEST-(ABOVE|BELOW)$/), artifactId: z.string().min(1).max(100) }).parse(request.body);
    const externalId = createHash('sha256').update(key).digest('hex');
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const file = join(directory, externalId + '.json');
    const contents = JSON.stringify(value);
    try { await writeFile(file, contents, { flag: 'wx', mode: 0o600 }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (await readFile(file, 'utf8') !== contents) return reply.code(409).send({ code: 'IDEMPOTENCY_CONFLICT' });
    }
    return { status: 200, externalId };
  });
  app.get('/results/:id', async (request, reply) => {
    if (!authenticated(request.headers.authorization)) return reply.code(401).send({ code: 'UNAUTHORIZED' });
    const { id } = z.object({ id: z.string().regex(/^[a-f0-9]{64}$/) }).parse(request.params);
    try { return JSON.parse(await readFile(join(directory, id + '.json'), 'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return reply.code(404).send({ code: 'NOT_FOUND' }); throw error; }
  });
}
