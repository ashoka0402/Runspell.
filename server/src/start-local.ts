import { Pool } from 'pg';
import { buildDraftApi } from './app.js';
import { dispatchRuntimeRun } from '../../trigger/dispatch.js';
import { resolve } from 'node:path';
import { localDemoRecorder } from './recording/local-demo.js';
import { resolveOidcActor } from './database.js';
import { buildOidcAuthenticator } from './oidc.js';
import { buildClerkAuthenticator } from './clerk-auth.js';
import { credentialKey, localLiveBlockers } from './local-runtime-config.js';
import { verifyPublicBrowser } from './runtime/browser.js';
import {
  allowLocalPreview, assertLocalPreviewDatabase, exposeLocalClerk, localClerkConfig,
  localClerkParties, localPreviewActorId, localWorkspaceId,
} from './local-clerk.js';

function setting(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Set ${name} before starting the API`);
  return value;
}

async function start() {
  const connectionString = setting('RUNSPELL_DATABASE_URL');
  const identityConnectionString = setting('RUNSPELL_IDENTITY_DATABASE_URL');
  const localPreview = process.env.RUNSPELL_LOCAL_PREVIEW_WITHOUT_SIGN_IN === 'true';
  if (localPreview) {
    assertLocalPreviewDatabase(connectionString, 'runspell_api_local');
    assertLocalPreviewDatabase(identityConnectionString, 'runspell_identity_local');
  }
  const publishableKey = process.env.CLERK_PUBLISHABLE_KEY?.trim();
  const clerk = !localPreview && publishableKey ? localClerkConfig(publishableKey) : undefined;
  const oidc = localPreview || clerk ? undefined : {
    issuer: setting('RUNSPELL_OIDC_ISSUER'),
    audience: setting('RUNSPELL_OIDC_AUDIENCE'),
    jwksUrl: setting('RUNSPELL_OIDC_JWKS_URL'),
  };
  const allowedOrigins = (process.env.RUNSPELL_ALLOWED_ORIGINS ?? '').split(',').map((origin) => origin.trim()).filter(Boolean);
  const encryptionKey = credentialKey(process.env);
  const liveBlockers = localLiveBlockers(process.env);
  const liveEnabled = liveBlockers.length === 0;
  const steelKey = process.env.STEEL_API_KEY?.trim();
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 3000, max: 5 });
  const identityPool = new Pool({ connectionString: identityConnectionString, connectionTimeoutMillis: 3000, max: 3 });
  const webhookPool = process.env.RUNSPELL_MOCK_DATABASE_URL ? new Pool({ connectionString: process.env.RUNSPELL_MOCK_DATABASE_URL, connectionTimeoutMillis: 3000, max: 2 }) : undefined;
  for (const connectionPool of [pool, identityPool, ...(webhookPool ? [webhookPool] : [])]) {
    connectionPool.on('error', () => console.error('A Runspell database connection closed unexpectedly.'));
  }

  let app;
  try {
    const resolveActor = (issuer: string, subject: string) => resolveOidcActor(identityPool, issuer, subject);
    const verifyIdentity = clerk
      ? buildClerkAuthenticator({ issuer: clerk.frontendApi, authorizedParties: localClerkParties, resolveActor })
      : oidc && buildOidcAuthenticator({ ...oidc, resolveActor });
    app = buildDraftApi({
      pool, allowedOrigins,
      runtime: {
        webhookPool,
        artifactDirectory: resolve(process.env.RUNSPELL_ARTIFACT_DIRECTORY ?? '.runtime/artifacts'),
        approvedEmailRecipients: (process.env.RUNSPELL_APPROVED_EMAIL_RECIPIENTS ?? '').split(',').map(value => value.trim()).filter(Boolean),
        encryptionKey,
        liveEnabled,
        dispatch: liveEnabled ? dispatchRuntimeRun : undefined,
        verifyBrowser: liveEnabled && steelKey ? (origin, url, selector) => verifyPublicBrowser(steelKey, origin, url, selector) : undefined,
      },
      recordingSessionFactory: process.env.RUNSPELL_ENABLE_LOCAL_DEMO_RECORDING === 'true' ? localDemoRecorder(pool) : undefined,
      authenticate: async (request) => localPreview && allowLocalPreview(request)
        ? localPreviewActorId : (await verifyIdentity?.(request)) ?? null,
      previewMembership: localPreview ? { actorId: localPreviewActorId, workspaceId: localWorkspaceId } : undefined,
    });
    if (localPreview) exposeLocalClerk(app, { provider: 'local-preview' });
    else if (clerk) exposeLocalClerk(app, clerk);
    app.addHook('onClose', async () => {
      await Promise.all([pool.end(), identityPool.end(), webhookPool?.end()]);
    });
    const address = await app.listen({ host: '127.0.0.1', port: 8002 });
    console.log(`Runspell API is listening at ${address}`);
    if (localPreview) console.log('Temporary local read-only run history preview is enabled.');
    if (process.env.RUNSPELL_ENABLE_LIVE === 'true' && !liveEnabled) {
      console.log(`Development execution blocked by configuration: ${liveBlockers.join(', ')}.`);
    }
  } catch {
    if (app) await app.close();
    else await Promise.all([pool.end(), identityPool.end(), webhookPool?.end()]);
    throw new Error('Unable to start the local API. Check its configuration and loopback port 8002.');
  }

  const close = () => {
    void app.close().catch(() => { process.exitCode = 1; });
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}

try {
  await start();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Unable to start the local API.');
  process.exitCode = 1;
}
