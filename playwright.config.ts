import { defineConfig } from '@playwright/test';

const port = Number(process.env.RUNSPELL_PREVIEW_PORT ?? '4173');
if (!Number.isInteger(port) || port < 1024 || port > 65_535) throw new Error('RUNSPELL_PREVIEW_PORT must be an unprivileged TCP port');
const preview = process.platform === 'win32' ? 'py' : 'python3';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    channel: 'chrome',
    headless: true,
    viewport: { width: 1440, height: 1000 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `${preview} scripts/preview.py ${port}`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 15_000,
  },
});
