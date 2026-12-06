// T17: performance budget (spec, non-functional requirements): JS bundle size, search p95
// < 300 ms (LOG-1), first load < 3 s, repeat load < 1 s, Heute renders from local data.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import {
  api,
  createOnboardedUser,
  externalBaseUrl,
  seedFoods,
  signIn,
  waitForServiceWorker,
  waitForSyncReady,
} from './fixtures';

/** Budgets in bytes (gzip). Raise only with a reason in an ADR. */
const BUDGET = {
  initialJs: 300 * 1024,
  css: 20 * 1024,
  totalJs: 360 * 1024,
};
const SEARCH_P95_MS = 300;

const dist = new URL('../apps/web/dist/', import.meta.url);

function gz(file: URL): number {
  return gzipSync(readFileSync(file)).length;
}

// @perf: measured in the isolated 'perf' project (playwright.config.ts, ADR-0034)
test.describe('performance budget', { tag: '@perf' }, () => {
  test('JS and CSS bundles stay within budget; the barcode decoder is not in it', () => {
    test.skip(!!externalBaseUrl || !existsSync(dist), 'needs the local build (apps/web/dist)');
    const html = readFileSync(new URL('index.html', dist), 'utf8');
    const initial = [
      ...html.matchAll(/<script[^>]+src="\/([^"]+\.js)"/g),
      ...html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="\/([^"]+\.js)"/g),
    ].map((m) => m[1]!);
    expect(initial.length).toBeGreaterThan(0);
    const initialJs = initial.reduce((sum, f) => sum + gz(new URL(f, dist)), 0);
    const css = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="\/([^"]+\.css)"/g)]
      .map((m) => m[1]!)
      .reduce((sum, f) => sum + gz(new URL(f, dist)), 0);
    const assets = readdirSync(new URL('assets/', dist));
    const totalJs = assets
      .filter((f) => f.endsWith('.js'))
      .reduce((sum, f) => sum + gz(new URL(`assets/${f}`, dist)), 0);

    const kb = (n: number) => `${(n / 1024).toFixed(1)} kB`;
    test.info().annotations.push({
      type: 'bundle',
      description: `initial JS ${kb(initialJs)}, CSS ${kb(css)}, all JS ${kb(totalJs)} (gzip)`,
    });
    expect(initialJs, `initial JS ${kb(initialJs)}`).toBeLessThanOrEqual(BUDGET.initialJs);
    expect(css, `CSS ${kb(css)}`).toBeLessThanOrEqual(BUDGET.css);
    expect(totalJs, `all JS ${kb(totalJs)}`).toBeLessThanOrEqual(BUDGET.totalJs);
    // the zxing WebAssembly decoder (~1 MB) is a separate, lazily loaded file
    expect(initial.some((f) => f.includes('zxing'))).toBe(false);
  });

  test('food search answers in < 300 ms at the 95th percentile', async () => {
    await seedFoods();
    const user = await createOnboardedUser();
    const queries = [
      'apfel',
      'Magerquark',
      'magerqurk', // typo
      'brot',
      'roggen',
      'milch',
      'joghurt',
      'haferflocken',
      'hähnchen',
      'haehnchen',
      'reis',
      'nudeln',
      'kartoffel',
      'lachs',
      'brokkoli',
      'tomate',
      'walnuss',
      'olivenoel',
      'schokolade',
      'gouda',
    ];
    // warm up (first query compiles statements, fills caches)
    await api(`/api/sumlife/foods/search?q=apfel`, { token: user.token });
    const times: number[] = [];
    for (let round = 0; round < 3; round++) {
      for (const q of queries) {
        const start = performance.now();
        const res = await api(`/api/sumlife/foods/search?q=${encodeURIComponent(q)}&limit=20`, {
          token: user.token,
        });
        times.push(performance.now() - start);
        expect(res.status, q).toBe(200);
      }
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.ceil(times.length * 0.95) - 1]!;
    test.info().annotations.push({
      type: 'search',
      description: `p50 ${times[Math.floor(times.length / 2)]!.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms (n=${times.length})`,
    });
    expect(p95).toBeLessThan(SEARCH_P95_MS);
  });

  test('first load < 3 s, repeat load < 1 s, Heute shows local data without the network', async ({
    page,
    context,
  }) => {
    const user = await createOnboardedUser();
    await signIn(page, user);

    let start = Date.now();
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Heute' })).toBeVisible();
    const first = Date.now() - start;
    await waitForSyncReady(page, user.id);
    await waitForServiceWorker(page);

    start = Date.now();
    await page.reload();
    await expect(page.getByTestId('day-summary')).toBeVisible();
    const repeat = Date.now() - start;
    test.info().annotations.push({
      type: 'load',
      description: `first ${first} ms, repeat ${repeat} ms`,
    });
    expect(first).toBeLessThan(3_000);
    expect(repeat).toBeLessThan(1_000);

    // no barcode decoder download on a normal page load
    const wasm: string[] = [];
    page.on('request', (r) => {
      if (r.url().endsWith('.wasm')) wasm.push(r.url());
    });
    // Heute renders from IndexedDB even when the API is unreachable
    await context.route('**/api/**', (r) => r.abort());
    start = Date.now();
    await page.reload();
    await expect(page.getByTestId('day-summary')).toBeVisible();
    expect(Date.now() - start).toBeLessThan(1_000);
    expect(wasm).toEqual([]);
  });
});
