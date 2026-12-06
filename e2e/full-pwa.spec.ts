// T17: PWA audit (ACC-3). Lighthouse dropped its PWA category, so the audit uses Chromium's own
// installability check through the DevTools protocol (the same check that enables the install
// prompt) plus explicit checks of manifest, icons, service worker, offline start URL and the
// iOS meta tags. See the T17 ADR.
import { expect, test } from '@playwright/test';
import { createOnboardedUser, signIn, waitForServiceWorker } from './fixtures';

type Manifest = {
  name: string;
  short_name: string;
  lang: string;
  start_url: string;
  scope?: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: { src: string; sizes: string; type?: string; purpose?: string }[];
};

test.describe('PWA audit', () => {
  test('Chromium reports the app as installable, manifest parses without errors', async ({
    page,
  }) => {
    await page.goto('/login');
    await waitForServiceWorker(page);
    const cdp = await page.context().newCDPSession(page);

    const manifest = (await cdp.send('Page.getAppManifest')) as {
      url: string;
      errors: { message: string; critical: number }[];
    };
    expect(manifest.url).toMatch(/\/manifest\.webmanifest$/);
    expect(manifest.errors).toEqual([]);

    // poll: Chromium evaluates installability asynchronously after the SW took control
    await expect
      .poll(
        async () => {
          const res = (await cdp.send('Page.getInstallabilityErrors')) as {
            installabilityErrors: { errorId: string }[];
          };
          return res.installabilityErrors.map((e) => e.errorId);
        },
        { timeout: 15_000 },
      )
      .toEqual([]);
  });

  test('manifest: German name, standalone, colours, PNG icons incl. maskable', async ({
    page,
    request,
  }) => {
    await page.goto('/login');
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    const res = await request.get(href!);
    expect(res.ok()).toBe(true);
    expect(res.headers()['content-type']).toMatch(/application\/manifest\+json|json/);
    const manifest = (await res.json()) as Manifest;
    expect(manifest).toMatchObject({
      name: 'Sumlife',
      short_name: 'Sumlife',
      lang: 'de',
      start_url: '/',
      display: 'standalone',
    });
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
    for (const size of ['192x192', '512x512']) {
      const icon = manifest.icons.find((i) => i.sizes === size && i.purpose !== 'maskable');
      expect(icon, size).toBeTruthy();
    }
    expect(manifest.icons.some((i) => i.purpose?.includes('maskable'))).toBe(true);
    for (const icon of manifest.icons) {
      const file = await request.get(new URL(icon.src, res.url()).toString());
      expect(file.ok(), icon.src).toBe(true);
      const body = await file.body();
      if (icon.type === 'image/png' || icon.src.endsWith('.png')) {
        // PNG signature and the declared size in the IHDR chunk
        expect(body.subarray(1, 4).toString('latin1'), icon.src).toBe('PNG');
        const [w, h] = icon.sizes.split('x').map(Number);
        expect([body.readUInt32BE(16), body.readUInt32BE(20)], icon.src).toEqual([w, h]);
      }
    }
  });

  test('html shell: lang, viewport, theme colour, iOS home screen tags', async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
      'content',
      /width=device-width/,
    );
    // zooming must stay possible (WCAG 1.4.4)
    const viewport = await page.locator('meta[name="viewport"]').getAttribute('content');
    expect(viewport).not.toMatch(/user-scalable=no|maximum-scale=1(\D|$)/);
    expect(await page.locator('meta[name="theme-color"]').count()).toBeGreaterThan(0);
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
    await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute(
      'content',
      'Sumlife',
    );
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /.+/);
  });

  test('service worker: scope /, controls the page, serves the start URL offline', async ({
    page,
    context,
  }) => {
    const user = await createOnboardedUser();
    await signIn(page, user);
    await page.goto('/');
    await waitForServiceWorker(page);
    const sw = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return { scope: reg.scope, active: reg.active?.state };
    });
    expect(new URL(sw.scope).pathname).toBe('/');
    expect(sw.active).toBe('activated');

    await context.setOffline(true);
    try {
      // the start URL and a deep link answer 200 from the cache (navigation fallback)
      const status = await page.evaluate(async () => {
        const start = await fetch('/', { mode: 'same-origin' });
        return start.status;
      });
      expect(status).toBe(200);
      await page.goto('/einstellungen');
      await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
  });

  test('the API is never served from the service worker cache', async ({ page }) => {
    await page.goto('/login');
    await waitForServiceWorker(page);
    const cached = await page.evaluate(async () => {
      const names = await caches.keys();
      const urls: string[] = [];
      for (const name of names) {
        const cache = await caches.open(name);
        for (const req of await cache.keys()) urls.push(new URL(req.url).pathname);
      }
      return urls;
    });
    expect(cached.length).toBeGreaterThan(0);
    expect(cached).toContain('/index.html');
    expect(cached.filter((u) => u.startsWith('/api/'))).toEqual([]);
  });
});
