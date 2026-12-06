// T17: performance budget (spec, non-functional requirements): JS bundle size, search p95
// < 300 ms (LOG-1), first load < 3 s, repeat load < 1 s, Heute renders from local data.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import {
  createOnboardedUser,
  externalBaseUrl,
  percentile,
  seedFoods,
  signIn,
  timedFoodSearch,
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

  // The single LOG-1 check. It measures the server-side search time (Server-Timing), not the
  // round trip: round-trip time on a shared machine mostly measures CPU contention from other
  // processes (ADR-0058). Round-trip numbers are still reported as an annotation.
  test('food search answers in < 300 ms at the 95th percentile', async () => {
    await seedFoods();
    const user = await createOnboardedUser();
    const queries = [
      'apfel',
      'äpfel',
      'apfl', // typo
      'Magerquark',
      'magerqurk', // typo
      'banane',
      'brot',
      'vollkornbrot',
      'roggen',
      'käse',
      'kaese',
      'gouda',
      'milch',
      'joghurt',
      'haferflocken',
      'hähnchen',
      'haehnchen',
      'rind',
      'lachs',
      'thunfisch',
      'reis',
      'nudeln',
      'kartoffel',
      'tomate',
      'gurke',
      'paprika',
      'zwiebel',
      'spinat',
      'brokkoli',
      'möhre',
      'karotte',
      'salat',
      'ei',
      'butter',
      'schokolade',
      'nüsse',
      'walnuss',
      'mandeln',
      'olivenoel',
      'linsen',
    ];
    // warm up (JSVM pool, compiled statements, SQLite page cache)
    for (const q of queries.slice(0, 10)) await timedFoodSearch(user.token, q);
    const server: number[] = [];
    const roundTrip: number[] = [];
    for (let round = 0; round < 2; round++) {
      for (const q of queries) {
        const res = await timedFoodSearch(user.token, q);
        expect(res.status, q).toBe(200);
        expect(res.serverMs, `Server-Timing for ${q}`).not.toBeNull();
        server.push(res.serverMs!);
        roundTrip.push(res.roundTripMs);
      }
    }
    const p95 = percentile(server, 0.95);
    test.info().annotations.push({
      type: 'search',
      description:
        `server p50 ${percentile(server, 0.5).toFixed(0)} ms, p95 ${p95.toFixed(0)} ms; ` +
        `round trip p50 ${percentile(roundTrip, 0.5).toFixed(0)} ms, ` +
        `p95 ${percentile(roundTrip, 0.95).toFixed(0)} ms (n=${server.length})`,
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
