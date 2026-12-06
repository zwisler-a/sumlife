import { defineConfig, devices } from '@playwright/test';
import { appUrl, externalBaseUrl, portBase } from './fixtures/env';

const repoRoot = new URL('..', import.meta.url).pathname;

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
  use: {
    baseURL: appUrl,
    locale: 'de-DE',
    timezoneId: 'Europe/Berlin',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, grepInvert: /@perf/ },
    // Latency/load budgets (tag @perf) run after all other tests, one at a time, so parallel
    // workers do not skew the timings (ADR-0034).
    {
      name: 'perf',
      use: { ...devices['Desktop Chrome'] },
      grep: /@perf/,
      dependencies: ['chromium'],
      workers: 1,
    },
  ],
  webServer: externalBaseUrl
    ? undefined
    : [
        {
          command: 'node e2e/scripts/start-pocketbase.mjs',
          cwd: repoRoot,
          url: `http://127.0.0.1:${portBase}/api/health`,
          reuseExistingServer: false,
          timeout: 120_000,
          // let the script stop PocketBase and remove its temp data dir
          gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
          env: { SUMLIFE_PORT_BASE: String(portBase) },
        },
        {
          command: 'pnpm --filter @sumlife/web build && pnpm --filter @sumlife/web preview',
          cwd: repoRoot,
          url: appUrl,
          reuseExistingServer: false,
          timeout: 180_000,
          env: { SUMLIFE_PORT_BASE: String(portBase) },
        },
      ],
});
