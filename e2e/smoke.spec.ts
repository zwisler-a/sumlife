import { expect, test } from '@playwright/test';
import { createOnboardedUser, signIn, type TestUser } from './fixtures';

test.describe('app shell', () => {
  // T02: app pages require a signed-in user with finished onboarding
  let user: TestUser;
  test.beforeAll(async () => {
    user = await createOnboardedUser();
  });
  test.beforeEach(async ({ context }) => {
    await signIn(context, user);
  });

  test('loads with German navigation', async ({ page }) => {
    await page.goto('/');
    // per-route document title (ADR-0056); index.html keeps the plain 'Sumlife' fallback
    await expect(page).toHaveTitle('Heute – Sumlife');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
    for (const label of ['Heute', 'Vorlagen', 'Fortschritt', 'Einstellungen']) {
      await expect(nav.getByRole('link', { name: label })).toBeVisible();
    }
    await expect(page.getByRole('heading', { level: 1, name: 'Heute' })).toBeVisible();

    await nav.getByRole('button', { name: 'Hinzufügen' }).click();
    const sheet = page.getByRole('dialog', { name: 'Hinzufügen' });
    await expect(sheet.getByRole('tab')).toHaveText([
      'Text',
      'Foto',
      'Suche',
      'Zuletzt',
      'Barcode',
    ]);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();

    await nav.getByRole('link', { name: 'Fortschritt' }).click();
    await expect(page).toHaveURL(/\/fortschritt$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Fortschritt' })).toBeVisible();
  });

  test('is installable: manifest and service worker present', async ({ page, request }) => {
    await page.goto('/');
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(href).toBeTruthy();
    const res = await request.get(href!);
    expect(res.ok()).toBe(true);
    const manifest = await res.json();
    expect(manifest).toMatchObject({
      name: 'Sumlife',
      short_name: 'Sumlife',
      lang: 'de',
      display: 'standalone',
      start_url: '/',
    });
    const sizes = (manifest.icons as { sizes: string; purpose?: string }[]).map((i) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(manifest.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true);
    for (const icon of manifest.icons as { src: string }[]) {
      expect((await request.get(`/${icon.src}`)).ok(), icon.src).toBe(true);
    }

    const scope = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return reg.scope;
    });
    expect(new URL(scope).pathname).toBe('/');
  });

  test('reloads offline from the service worker cache', async ({ page, context }) => {
    await page.goto('/vorlagen');
    await expect(page.getByRole('heading', { level: 1, name: 'Vorlagen' })).toBeVisible();
    // wait until the service worker controls the page (clientsClaim)
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (navigator.serviceWorker.controller) return;
      await new Promise<void>((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
          once: true,
        }),
      );
    });

    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Vorlagen' })).toBeVisible();
    await expect(page.getByTestId('sync-status')).toHaveAccessibleName(/Offline/);

    // client-side navigation and deep links work offline too
    await page.getByRole('link', { name: 'Einstellungen' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();
    await page.goto('/fortschritt');
    await expect(page.getByRole('heading', { level: 1, name: 'Fortschritt' })).toBeVisible();
    await context.setOffline(false);
  });
});
