// T16 (DB-6): recipe import from a URL. The test serves recipe pages from a local HTTP server; the
// e2e PocketBase allows private hosts (RECIPE_IMPORT_ALLOW_PRIVATE=1, see start-pocketbase.mjs).
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import {
  api,
  createOnboardedUser,
  externalBaseUrl,
  newId,
  signIn,
  waitForSyncReady,
  type ListResult,
  type TestUser,
} from './fixtures';

test.skip(!!externalBaseUrl, 'the container cannot reach the test page server on this machine');

const RECIPE = {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'WebSite', name: 'Testküche' },
    {
      '@type': 'Recipe',
      name: 'Pfannkuchen &amp; Sirup',
      recipeYield: ['4', '4 Portionen'],
      recipeIngredient: [
        '250 g Weizenmehl',
        '3 Eier',
        '500 ml Vollmilch',
        '1 Prise Salz',
        'Ahornsirup zum Servieren',
      ],
    },
  ],
};

const PAGES: Record<string, string> = {
  '/pfannkuchen.html': `<!doctype html><html><head><title>Pfannkuchen</title>
    <script type="application/ld+json">${JSON.stringify(RECIPE)}</script></head>
    <body><h1>Pfannkuchen</h1></body></html>`,
  '/kein-rezept.html': '<!doctype html><html><body><p>Hier gibt es kein Rezept.</p></body></html>',
};

const REDIRECTS: Record<string, string> = {
  '/weiter': '/pfannkuchen.html',
  '/zu-gopher': 'gopher://127.0.0.1:70/',
  '/zu-file': 'file:///etc/passwd',
  '/schleife': '/schleife',
};

let server: Server;
let base = '';

test.beforeAll(async () => {
  server = createServer((req, res) => {
    // redirects: the server follows checked hops itself, curl never does (ADR-0040)
    const target = REDIRECTS[req.url ?? ''];
    if (target) {
      res.writeHead(302, { Location: target }).end();
      return;
    }
    const body = PAGES[req.url ?? ''];
    if (!body) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

/** Own custom foods, so the matches are predictable (own foods rank first). */
async function createOwnFood(
  user: TestUser,
  name: string,
  base_unit: 'g' | 'ml',
  kcal: number,
  servings: { label: string; grams: number }[] = [],
) {
  const res = await api('/api/collections/foods/records', {
    token: user.token,
    body: {
      id: newId(),
      owner: user.id,
      modified_at: Date.now(),
      deleted: false,
      source: 'user',
      name_de: name,
      base_unit,
      nutrients_per_100: {
        kcal,
        kj: Math.round(kcal * 4.184),
        protein_g: 5,
        carbs_g: 10,
        sugar_g: 1,
        fat_g: 2,
        sat_fat_g: 0.5,
        fibre_g: 1,
        salt_g: 0,
      },
      servings,
      allergens: [],
      diet_flags: [],
      verified: false,
    },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

type RecipeRow = {
  id: string;
  name: string;
  yield_servings: number;
  source_url: string;
  items: { name: string; grams: number }[];
};

test.describe('Rezept-Import per URL (DB-6)', () => {
  test('route returns the parsed draft and German errors', async () => {
    const user = await createOnboardedUser();
    const ok = await api('/api/sumlife/import/recipe-url', {
      token: user.token,
      body: { url: `${base}/pfannkuchen.html` },
    });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({
      name: 'Pfannkuchen & Sirup',
      yield_servings: 4,
      ingredients: RECIPE['@graph'][1]!.recipeIngredient,
      source_url: `${base}/pfannkuchen.html`,
      image_url: '',
    });
    const none = await api<{ message: string }>('/api/sumlife/import/recipe-url', {
      token: user.token,
      body: { url: `${base}/kein-rezept.html` },
    });
    expect(none.status).toBe(422);
    expect(none.body.message).toBe('Auf dieser Seite wurde kein Rezept gefunden.');
    const missing = await api('/api/sumlife/import/recipe-url', {
      token: user.token,
      body: { url: `${base}/gibts-nicht.html` },
    });
    expect(missing.status).toBe(502);
    const invalid = await api('/api/sumlife/import/recipe-url', {
      token: user.token,
      body: { url: 'ftp://example.com/x' },
    });
    expect(invalid.status).toBe(400);
    // a relative redirect is followed as a checked hop
    const redirected = await api<{ name: string; source_url: string }>(
      '/api/sumlife/import/recipe-url',
      { token: user.token, body: { url: `${base}/weiter` } },
    );
    expect(redirected.status).toBe(200);
    expect(redirected.body).toMatchObject({
      name: 'Pfannkuchen & Sirup',
      source_url: `${base}/weiter`,
    });
    // a redirect to another scheme is refused as blocked_url, without fetching it
    for (const path of ['/zu-gopher', '/zu-file']) {
      const blocked = await api<{ data: { url?: { code: string } } }>(
        '/api/sumlife/import/recipe-url',
        { token: user.token, body: { url: `${base}${path}` } },
      );
      expect(blocked.status, path).toBe(400);
      expect(blocked.body.data.url?.code, path).toBe('blocked_url');
    }
    // a redirect loop stops at the hop limit
    const loop = await api('/api/sumlife/import/recipe-url', {
      token: user.token,
      body: { url: `${base}/schleife` },
    });
    expect(loop.status).toBe(502);
    const anonymous = await api('/api/sumlife/import/recipe-url', {
      body: { url: `${base}/pfannkuchen.html` },
    });
    expect(anonymous.status).toBe(401);
  });

  test('import → confirm matches → recipe saved with per-serving nutrition', async ({ page }) => {
    const user = await createOnboardedUser();
    await createOwnFood(user, 'Weizenmehl', 'g', 340);
    await createOwnFood(user, 'Eier', 'g', 150, [{ label: '1 Stück', grams: 60 }]);
    await createOwnFood(user, 'Vollmilch', 'ml', 64);
    await signIn(page, user);
    await page.goto('/rezepte');
    await waitForSyncReady(page, user.id);
    await page.getByRole('link', { name: 'Aus Webadresse importieren' }).click();

    // a page without recipe first
    await page.getByLabel('Webadresse des Rezepts').fill(`${base}/kein-rezept.html`);
    await page.getByRole('button', { name: 'Rezept laden' }).click();
    await expect(page.getByText('Auf dieser Seite wurde kein Rezept gefunden.')).toBeVisible();

    await page.getByLabel('Webadresse des Rezepts').fill(`${base}/pfannkuchen.html`);
    await page.getByRole('button', { name: 'Rezept laden' }).click();
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Pfannkuchen & Sirup');
    await expect(page.getByLabel('Portionen')).toHaveValue('4');
    const rows = page.getByTestId('import-row');
    await expect(rows).toHaveCount(5);
    await expect(page.getByText('Suche passende Lebensmittel …')).toHaveCount(0);

    const food = (text: string) => page.getByLabel(`Lebensmittel für „${text}“`);
    // best matches are preselected (own foods), amounts converted to grams
    await expect(food('250 g Weizenmehl').locator('option:checked')).toHaveText('Weizenmehl');
    await expect(rows.nth(0).getByLabel('Menge')).toHaveValue('250');
    await expect(food('3 Eier').locator('option:checked')).toHaveText('Eier');
    await expect(rows.nth(1).getByLabel('Menge')).toHaveValue('180');
    await expect(food('500 ml Vollmilch').locator('option:checked')).toHaveText('Vollmilch');
    await expect(rows.nth(2).getByLabel('Menge')).toHaveValue('500');
    // the user rejects the rest and corrects one amount
    await food('1 Prise Salz').selectOption({ label: 'Nicht übernehmen' });
    await food('Ahornsirup zum Servieren').selectOption({ label: 'Nicht übernehmen' });
    await rows.nth(0).getByLabel('Menge').fill('240');
    await expect(page.getByTestId('import-confirmed')).toHaveText('3 von 5 Zutaten übernommen');

    await page.getByRole('button', { name: 'Rezept speichern' }).click();
    await expect(page).toHaveURL(/\/rezepte\/[a-z0-9]{15}$/);
    await expect(page.getByText('Rezept „Pfannkuchen & Sirup“ importiert')).toBeVisible();

    await expect
      .poll(async () => {
        const res = await api<ListResult<RecipeRow>>('/api/collections/recipes/records', {
          token: user.token,
        });
        return res.body.items.map((r) => ({
          name: r.name,
          yield_servings: r.yield_servings,
          source_url: r.source_url,
          items: r.items.map((i) => [i.name, i.grams]),
        }));
      })
      .toEqual([
        {
          name: 'Pfannkuchen & Sirup',
          yield_servings: 4,
          source_url: `${base}/pfannkuchen.html`,
          items: [
            ['Weizenmehl', 240],
            ['Eier', 180],
            ['Vollmilch', 500],
          ],
        },
      ]);
  });
});
