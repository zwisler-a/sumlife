// Rezepte aus Mealie (ADR-0088) against the mock Mealie (e2e/scripts/mock-mealie.mjs): the
// Rezepte page in the nav (ADR-0089: Mealie recipes only; search, images through the proxy,
// detail with an AI estimate from the ingredients, log portions), the recipes in the add sheet,
// the MCP tools, and that Sumlife only ever reads from Mealie.
import { expect, test, type Page } from '@playwright/test';
import { logEntrySchema, toLocalDateInZone, type LogEntryRecord } from '@sumlife/shared';
import {
  api,
  createOnboardedUser,
  externalBaseUrl,
  mealieRequests,
  pocketbaseUrl,
  signIn,
  waitForSyncReady,
  type TestUser,
} from './fixtures';
import { dayList, entryRow, openAddFromList, serverEntries } from './fixtures/logging';

type Repo = { byIndex(index: string, value: unknown): Promise<Record<string, unknown>[]> };

function localEntries(page: Page, date: string): Promise<LogEntryRecord[]> {
  return page.evaluate(
    (d) =>
      (window.__sumlife!.repo('log_entries') as unknown as Repo).byIndex('date', d) as Promise<
        never[]
      >,
    date,
  );
}

async function openApp(page: Page, user: TestUser, path: string) {
  await signIn(page, user);
  await page.goto(path);
  await waitForSyncReady(page, user.id);
}

test.describe('Rezepte aus Mealie', () => {
  test.skip(!!externalBaseUrl, 'the container has no mock Mealie');
  test('search, open a recipe with estimated nutrients and log two portions', async ({ page }) => {
    const user = await createOnboardedUser({ name: 'Rezept Rita' });
    const today = toLocalDateInZone(Date.now(), 'Europe/Berlin');
    await openApp(page, user, '/');
    await page
      .getByRole('navigation', { name: 'Hauptnavigation' })
      .getByRole('link', { name: 'Rezepte' })
      .click();
    await expect(page).toHaveURL(/\/rezepte$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Rezepte' })).toBeVisible();
    // only Mealie recipes on this page: no tabs for Vorlagen or own foods (ADR-0089)
    await expect(page.getByRole('tab')).toHaveCount(0);

    const list = page.getByRole('list', { name: 'Rezepte aus Mealie' });
    await expect(list.getByRole('listitem')).toHaveCount(3);
    await expect(list.getByRole('listitem').first()).toContainText('Linsen-Curry');
    // the image comes through Sumlife's proxy as a blob (the browser never talks to Mealie)
    const img = list.getByRole('listitem').filter({ hasText: 'Rührei' }).locator('img');
    await expect(img).toHaveAttribute('src', /^blob:/);
    await expect
      .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth))
      .toBe(1);

    await page.getByLabel('Rezepte in Mealie suchen').fill('rührei');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await list.getByRole('button', { name: 'Rührei mit Roggenbrot öffnen' }).click();

    const dialog = page.getByRole('dialog', { name: 'Rührei mit Roggenbrot' });
    await expect(dialog.getByText('1 Scheibe Roggenbrot')).toBeVisible();
    // Mealie has no nutrition and no servings number: "2 Portionen" from the yield text, the AI
    // mock estimates 2 eggs + rye bread (296 kcal) → 148 kcal per portion
    await expect(dialog.getByLabel('Ergibt Portionen')).toHaveValue('2');
    await expect(dialog.getByRole('button', { name: 'Eintragen' })).toBeDisabled();
    await dialog.getByLabel('Gegessene Portionen').fill('2');
    await dialog.getByRole('button', { name: 'Nährwerte mit KI schätzen' }).click();
    await expect(dialog.getByTestId('mealie-source')).toHaveText('geschätzt (KI)');
    await expect(dialog.getByTestId('mealie-nutrients')).toContainText('148 kcal');
    await expect(dialog.getByRole('link', { name: 'In Mealie öffnen' })).toHaveAttribute(
      'href',
      'https://mealie.e2e.invalid/g/home/r/ruehrei-mit-roggenbrot',
    );
    await expect(dialog.getByLabel('Gegessene Portionen')).toHaveValue('2');
    await expect(dialog.getByTestId('mealie-total')).toContainText('296 kcal');
    await dialog.getByLabel('Uhrzeit').fill('08:15');
    await dialog.getByRole('button', { name: 'Eintragen' }).click();
    await expect(page.getByText('Rührei mit Roggenbrot eingetragen.')).toBeVisible();
    await expect(dialog).toBeHidden();

    const [entry] = await localEntries(page, today);
    expect(entry).toMatchObject({
      name: 'Rührei mit Roggenbrot',
      quantity: 2,
      unit: 'serving',
      input_method: 'recipe',
      food: '',
    });
    expect(entry!.nutrients.kcal).toBe(296);
    expect(logEntrySchema.parse(entry)).toBeTruthy();
    // synced to the server like every entry
    await expect
      .poll(async () => (await serverEntries(user)).map((e) => [e.name, e.nutrients.kcal]))
      .toEqual([['Rührei mit Roggenbrot', 296]]);

    await page.goto('/');
    await expect(entryRow(dayList(page), 'Rührei mit Roggenbrot')).toContainText('296');

    // Sumlife never writes to Mealie
    const requests = await mealieRequests();
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.filter((r) => r.method !== 'GET')).toEqual([]);
  });

  test('the add sheet offers Mealie recipes below the search and logs to the shown day', async ({
    page,
  }) => {
    const user = await createOnboardedUser({ name: 'Rezept Rolf' });
    const today = toLocalDateInZone(Date.now(), 'Europe/Berlin');
    await openApp(page, user, '/');
    const sheet = await openAddFromList(page);
    // the tab row stays as it is (ADR-0057: one row at phone width)
    await expect(sheet.getByRole('tab')).toHaveCount(5);
    await sheet.getByLabel('Uhrzeit').fill('12:30');
    await sheet.getByRole('tab', { name: 'Suche' }).click();
    await sheet.getByRole('button', { name: 'Rezept aus Mealie eintragen' }).click();
    await expect(sheet.getByRole('heading', { name: 'Rezepte (Mealie)' })).toBeFocused();
    await sheet.getByRole('button', { name: 'Linsen-Curry öffnen' }).click();
    await expect(sheet.getByRole('heading', { name: 'Linsen-Curry' })).toBeFocused();
    // Mealie's own nutrition (per serving, 4 servings)
    await expect(sheet.getByTestId('mealie-source')).toHaveText('Nährwerte aus Mealie');
    await expect(sheet.getByTestId('mealie-nutrients')).toContainText('450 kcal');
    // the recipe went into 3 bigger portions here → 600 kcal each
    await sheet.getByLabel('Ergibt Portionen').fill('3');
    await expect(sheet.getByTestId('mealie-nutrients')).toContainText('600 kcal');
    await sheet.getByRole('button', { name: 'Eintragen' }).click();
    await expect(page.getByText('Linsen-Curry eingetragen.')).toBeVisible();
    await expect(sheet).toBeHidden();
    const [entry] = await localEntries(page, today);
    expect(entry).toMatchObject({ name: 'Linsen-Curry', quantity: 1, input_method: 'recipe' });
    expect(entry!.nutrients.kcal).toBe(600);
    await expect(entryRow(dayList(page), 'Linsen-Curry')).toContainText('600');
  });

  test('a recipe without nutrition and ingredients cannot be logged', async ({ page }) => {
    const user = await createOnboardedUser();
    await openApp(page, user, '/rezepte');
    await page.getByRole('button', { name: 'Notizen ohne Zutaten öffnen' }).click();
    const dialog = page.getByRole('dialog', { name: 'Notizen ohne Zutaten' });
    await expect(dialog.getByRole('alert')).toContainText('weder Nährwerte noch Zutaten');
    await expect(dialog.getByRole('button', { name: 'Eintragen' })).toBeDisabled();
  });

  test('routes: config, paging, image proxy checks', async () => {
    const user = await createOnboardedUser();
    const config = await api<{ enabled: boolean }>('/api/sumlife/mealie/config', {
      token: user.token,
    });
    expect(config).toMatchObject({ status: 200, body: { enabled: true } });
    const page1 = await api<{ items: unknown[]; total: number; total_pages: number }>(
      '/api/sumlife/mealie/recipes?per_page=2',
      { token: user.token },
    );
    expect(page1.body).toMatchObject({ total: 3, total_pages: 2 });
    expect(page1.body.items).toHaveLength(2);
    const bad = await api<{ message: string }>('/api/sumlife/mealie/recipes/gibt-es-nicht', {
      token: user.token,
    });
    expect(bad).toMatchObject({
      status: 404,
      body: { message: 'Dieses Rezept gibt es in Mealie nicht (mehr).' },
    });
    const image = await fetch(
      `${pocketbaseUrl}/api/sumlife/mealie/images/1b0e8a52-6f0c-4d36-9a57-3f1f2d6a0001?size=tiny`,
      { headers: { Authorization: user.token } },
    );
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/webp');
    expect(image.headers.get('cache-control')).toBe('private, max-age=86400');
    for (const path of ['..%2F..%2Fapi%2Frecipes?size=min', 'abc?size=min']) {
      const res = await fetch(`${pocketbaseUrl}/api/sumlife/mealie/images/${path}`, {
        headers: { Authorization: user.token },
      });
      // rejected by the id check (400) or not even routed (404); never proxied
      expect([400, 404], path).toContain(res.status);
    }
    const size = await fetch(
      `${pocketbaseUrl}/api/sumlife/mealie/images/1b0e8a52-6f0c-4d36-9a57-3f1f2d6a0001?size=..%2Fx`,
      { headers: { Authorization: user.token } },
    );
    expect(size.status).toBe(400);
  });

  test('MCP: search_recipes and log_recipe', async () => {
    const user = await createOnboardedUser();
    const created = await api<{ token: string }>('/api/sumlife/mcp-tokens', {
      token: user.token,
      body: { name: 'Agent', scope: 'write', tz: 'Europe/Berlin' },
    });
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = await fetch(`${pocketbaseUrl}/api/sumlife/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${created.body.token}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      });
      const body = (await res.json()) as { result: { structuredContent: Record<string, any> } }; // eslint-disable-line @typescript-eslint/no-explicit-any
      return body.result.structuredContent;
    };
    const found = await call('search_recipes', { query: 'Linsen' });
    expect(found.recipes).toEqual([expect.objectContaining({ slug: 'linsen-curry', servings: 4 })]);
    const logged = await call('log_recipe', { slug: 'linsen-curry', portions: 2, time: '19:00' });
    expect(logged).toMatchObject({ status: 'gespeichert', total: { kcal: 900 } });
    const entries = await serverEntries(user);
    expect(entries.map((e) => [e.name, e.quantity, e.input_method])).toEqual([
      ['Linsen-Curry', 2, 'recipe'],
    ]);
  });
});

test.describe('Rezepte without Mealie', () => {
  test('the Rezepte page explains that the admin has to set MEALIE_URL (ADR-0089)', async ({
    page,
  }) => {
    const user = await createOnboardedUser();
    // the server answers "not set up" (as a server without MEALIE_URL does)
    await page.route('**/api/sumlife/mealie/config', (route) =>
      route.fulfill({ json: { enabled: false } }),
    );
    await openApp(page, user, '/rezepte');
    await expect(page.getByRole('heading', { level: 1, name: 'Rezepte' })).toBeVisible();
    await expect(page.getByText('Rezepte kommen aus Mealie')).toBeVisible();
    await expect(page.getByText(/MEALIE_URL/)).toBeVisible();
    await expect(page.getByRole('list', { name: 'Rezepte aus Mealie' })).toHaveCount(0);
    // the nav item stays
    await expect(
      page
        .getByRole('navigation', { name: 'Hauptnavigation' })
        .getByRole('link', { name: 'Rezepte' }),
    ).toHaveAttribute('aria-current', 'page');
  });
});
