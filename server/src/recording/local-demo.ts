import { chromium } from '@playwright/test';
import type { Pool } from 'pg';
import { withDatabaseRole } from '../database.js';
import type { RecordingSessionFactory } from './routes.js';

/** Explicit development fixture bridge. This does not bypass production egress policy. */
export function localDemoRecorder(pool: Pool): RecordingSessionFactory {
  return async ({ workspace, actor, connection }) => {
    const origin = await withDatabaseRole(pool, 'runspell_runtime', async client => {
      await client.query("SELECT set_config('runspell.user_id',$1,true)", [actor]);
      return (await client.query<{ origin: string }>('SELECT origin FROM runspell.connections WHERE workspace_id=$1 AND id=$2 AND kind=\'browser\' AND revoked_at IS NULL', [workspace, connection])).rows[0]?.origin;
    });
    if (origin !== 'https://runspell-demo.invalid') throw new Error('LOCAL_DEMO_CONNECTION_REQUIRED');
    const browser = await chromium.launch({ channel: 'chrome', headless: false });
    try {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin || !/^\/invoices\/(above|below)(\/download)?$/.test(url.pathname) || url.search || route.request().method() !== 'GET') return route.abort();
        try {
          const response = await fetch(`http://127.0.0.1:8003${url.pathname}`, { redirect: 'error', signal: AbortSignal.timeout(5000) });
          const bytes = Buffer.from(await response.arrayBuffer());
          if (bytes.length > 1024 * 1024) throw new Error('DEMO_RESPONSE_TOO_LARGE');
          await route.fulfill({ status: response.status, contentType: response.headers.get('content-type') ?? 'text/plain', body: bytes });
        } catch { await route.abort(); }
      });
      const page = await context.newPage();
      await page.goto(`${origin}/invoices/above`, { timeout: 10000 });
      return { page, allowedUrls: [`${origin}/invoices/above`, `${origin}/invoices/below`], release: async () => { await browser.close(); } };
    } catch (error) { await browser.close(); throw error; }
  };
}
