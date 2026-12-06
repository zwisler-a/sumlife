// ADR-0050: a new deploy's service worker waits; the open tab shows "Update verfügbar" and keeps
// whatever the user has typed. Only "Neu laden" activates the new worker and reloads the page.
//
// Playwright cannot intercept the browser's service-worker script fetch, so a "deploy" is
// simulated by registering the worker under a new script URL (`/sw.js?deploy=N`, same scope).
// workbox-window treats that exactly like a byte-changed sw.js found later: an external worker
// that installs and waits.
import { expect, test, type Page } from '@playwright/test';
import { waitForServiceWorker } from './fixtures';

async function deploy(page: Page, n: number): Promise<void> {
  await page.evaluate(async (version) => {
    await navigator.serviceWorker.register(`/sw.js?deploy=${version}`, { scope: '/' });
  }, n);
}

async function reloaded(page: Page): Promise<boolean> {
  return page.evaluate(() => !(window as unknown as { __noReload?: boolean }).__noReload);
}

test('a new service worker is prompted, not applied by an automatic reload', async ({ page }) => {
  // first visit installs the worker; the second load is a tab the worker already controls
  await page.goto('/login');
  await waitForServiceWorker(page);
  await page.reload();
  await waitForServiceWorker(page);

  // the user starts typing; a marker on window shows whether the page was reloaded
  const email = page.getByLabel('E-Mail-Adresse');
  await email.fill('halb@ausgefuellt.de');
  await page.evaluate(() => {
    (window as unknown as { __noReload: boolean }).__noReload = true;
  });

  await deploy(page, 2);
  const prompt = page.getByTestId('sw-update-prompt');
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText('Update verfügbar');

  // the new worker waits; nothing reloaded, typed input is still there
  await expect
    .poll(() =>
      page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting),
    )
    .toBe(true);
  await page.waitForTimeout(500);
  expect(await reloaded(page)).toBe(false);
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toMatch(
    /\/sw\.js$/,
  );
  await expect(email).toHaveValue('halb@ausgefuellt.de');

  // "Später" hides the prompt and does not activate the update
  await prompt.getByRole('button', { name: 'Später' }).click();
  await expect(prompt).toBeHidden();
  await page.waitForTimeout(500);
  expect(await reloaded(page)).toBe(false);
  await expect(email).toHaveValue('halb@ausgefuellt.de');

  // the next deploy shows the prompt again; "Neu laden" activates it and reloads the page
  await deploy(page, 3);
  await expect(prompt).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting),
    )
    .toBe(true);
  await Promise.all([
    page.waitForEvent('load'),
    prompt.getByRole('button', { name: 'Neu laden' }).click(),
  ]);
  await expect(page.getByLabel('E-Mail-Adresse')).toBeVisible();
  expect(await reloaded(page)).toBe(true);
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toMatch(
    /\/sw\.js\?deploy=3$/,
  );
});
