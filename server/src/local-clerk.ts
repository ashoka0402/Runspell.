import type { FastifyInstance, FastifyRequest } from 'fastify';

export const localClerkParties = ['http://127.0.0.1:8000', 'http://localhost:8000'];
export const localWorkspaceId = '00000000-0000-4000-8000-000000000001';
export const localPreviewActorId = '00000000-0000-4000-8000-000000000002';
const runHistoryPath = /^\/api\/v1\/workspaces\/([0-9a-f-]+)\/runs(?:\/[0-9a-f-]+\/(?:evidence|receipt))?$/i;

export function allowLocalPreview(request: FastifyRequest) {
  const path = request.url.split('?')[0];
  return request.method === 'GET' && request.raw.socket.remoteAddress === '127.0.0.1'
    && request.headers.host === '127.0.0.1:8002' && request.headers.authorization === undefined
    && localClerkParties.includes(request.headers.origin ?? '')
    && (path === '/api/v1/me' || runHistoryPath.exec(path)?.[1].toLowerCase() === localWorkspaceId);
}

export function assertLocalPreviewDatabase(value: string, username: string) {
  let url: URL | undefined;
  try { url = new URL(value); } catch {}
  if (!url || url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' || url.port !== '55432'
    || url.username !== username || !url.password || url.pathname !== '/runspell_local' || /[?#]/.test(value)) {
    throw new Error('Temporary preview requires the isolated local PostgreSQL settings from db:local.');
  }
}

export function localClerkConfig(publishableKey: string) {
  const encoded = /^pk_test_([A-Za-z0-9+/_-]+={0,2})$/.exec(publishableKey)?.[1];
  const decoded = encoded ? Buffer.from(encoded, 'base64').toString('utf8') : '';
  const hostname = /^([a-z0-9-]+\.clerk\.accounts\.dev)\$$/.exec(decoded)?.[1];
  if (!hostname) throw new Error('Set CLERK_PUBLISHABLE_KEY to a Clerk development publishable key.');
  return { provider: 'clerk' as const, publishableKey, frontendApi: `https://${hostname}` };
}

export function exposeLocalClerk(app: FastifyInstance, config: ReturnType<typeof localClerkConfig> | { provider: 'local-preview' }) {
  app.addHook('onRequest', async (request, reply) => {
    const path = request.url.split('?')[0];
    const editorPath = config.provider === 'clerk' && /^\/api\/v1\/workspaces\/[0-9a-f-]{36}\/(?:workflows|ai\/(?:generations|node-configuration)|connections|node-catalog|runtime|operations|recordings|collaboration)(?:\/|$)/i.test(path);
    if (!editorPath && request.method !== 'GET' && request.method !== 'OPTIONS') return;
    const allowedPath = path === '/api/v1/auth/config' || path === '/api/v1/me'
      || runHistoryPath.test(path) || editorPath;
    if (!allowedPath) return;

    const { origin } = request.headers;
    reply.header('Vary', 'Origin');
    if (!origin || !localClerkParties.includes(origin)) return;
    reply.header('Access-Control-Allow-Origin', origin);
    if (editorPath && request.method === 'OPTIONS' && ['GET', 'POST', 'PATCH', 'DELETE'].includes(request.headers['access-control-request-method'] ?? '')) {
      return reply.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE')
        .header('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key, Last-Event-ID')
        .code(204).send();
    }
    if (request.method === 'OPTIONS' && request.headers['access-control-request-method'] === 'GET') {
      return reply.header('Access-Control-Allow-Methods', 'GET')
        .header('Access-Control-Allow-Headers', 'Authorization')
        .code(204).send();
    }
  });
  app.options('/api/v1/*', (_request, reply) => reply.code(404).send());
  app.get('/api/v1/auth/config', (_request, reply) => {
    return reply.header('Cache-Control', 'no-store').send(config);
  });
}
