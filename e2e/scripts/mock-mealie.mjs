// A tiny stand-in for the owner's Mealie (https://mealie.io, API v3) in e2e runs and server
// tests: GET /api/recipes (paged, ?search=), GET /api/recipes/{slug}, GET /api/groups/self and
// recipe images under /api/media/recipes/{id}/images/*.webp. Every API request needs
// `Authorization: Bearer <token>` (401 otherwise). Sumlife must only read: any other method is
// recorded and answered with 405. GET /__requests lists what was received (method + path),
// POST /__reset clears that list.
import http from 'node:http';

export const MOCK_MEALIE_TOKEN = 'e2e-mealie-token';

/** 1×1 lossless WebP. */
export const MOCK_MEALIE_IMAGE = Buffer.from(
  'UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==',
  'base64',
);

const nutritionNull = {
  calories: null,
  carbohydrateContent: null,
  cholesterolContent: null,
  fatContent: null,
  fiberContent: null,
  proteinContent: null,
  saturatedFatContent: null,
  sodiumContent: null,
  sugarContent: null,
  transFatContent: null,
  unsaturatedFatContent: null,
};

const ing = (display) => ({
  quantity: null,
  unit: null,
  food: null,
  note: display,
  display,
  title: null,
  originalText: null,
});

/** Recipes like the owner's: nutrition empty, servings 0, yield text "2 Portionen". */
export const MOCK_MEALIE_RECIPES = [
  {
    id: '1b0e8a52-6f0c-4d36-9a57-3f1f2d6a0001',
    slug: 'ruehrei-mit-roggenbrot',
    name: 'Rührei mit Roggenbrot',
    image: 'Ab12',
    description: 'Schnelles Frühstück.',
    recipeServings: 0,
    recipeYieldQuantity: 0,
    recipeYield: '2 Portionen',
    totalTime: '10 Minuten',
    updatedAt: '2026-12-20T07:30:52.809768+00:00',
    // matches the AI mock fixture text-eier-roggenbrot (2 Eier + 1 Scheibe Roggenbrot)
    recipeIngredient: [ing('2 Eier'), ing('1 Scheibe Roggenbrot')],
    nutrition: nutritionNull,
  },
  {
    id: '1b0e8a52-6f0c-4d36-9a57-3f1f2d6a0002',
    slug: 'linsen-curry',
    name: 'Linsen-Curry',
    image: null,
    description: 'Mit Kokosmilch.',
    recipeServings: 4,
    recipeYieldQuantity: 0,
    recipeYield: '4 Portionen',
    totalTime: '35 Minuten',
    updatedAt: '2026-12-19T18:00:00+00:00',
    recipeIngredient: [
      ing('250 g rote Linsen'),
      ing('400 ml Kokosmilch'),
      ing('1 Zwiebel'),
      ing('2 EL Currypaste'),
    ],
    nutrition: {
      ...nutritionNull,
      calories: '450 kcal',
      proteinContent: '21,5 g',
      carbohydrateContent: '55 g',
      sugarContent: '8 g',
      fatContent: '14 g',
      saturatedFatContent: '6 g',
      fiberContent: '12 g',
      sodiumContent: '600 mg',
    },
  },
  {
    id: '1b0e8a52-6f0c-4d36-9a57-3f1f2d6a0003',
    slug: 'notizen-ohne-zutaten',
    name: 'Notizen ohne Zutaten',
    image: null,
    description: '',
    recipeServings: 0,
    recipeYieldQuantity: 0,
    recipeYield: '',
    totalTime: null,
    updatedAt: '2026-12-18T10:00:00+00:00',
    recipeIngredient: [],
    nutrition: nutritionNull,
  },
];

function summary(r) {
  const rest = { ...r };
  // the list endpoint has no ingredients and no nutrition
  delete rest.recipeIngredient;
  delete rest.nutrition;
  return { ...rest, tags: [], recipeCategory: [], rating: null };
}

/** Starts the mock on 127.0.0.1:`port`; resolves with { url, token, requests, close }. */
export async function startMockMealie(port, options = {}) {
  const token = options.token ?? MOCK_MEALIE_TOKEN;
  const recipes = options.recipes ?? MOCK_MEALIE_RECIPES;
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const json = (status, body) => {
      res.statusCode = status;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(body));
    };
    if (url.pathname === '/__requests') return json(200, requests);
    if (url.pathname === '/__reset' && req.method === 'POST') {
      requests.length = 0;
      return json(200, { ok: true });
    }
    requests.push({ method: req.method, path: url.pathname + url.search });
    if (req.method !== 'GET') return json(405, { detail: 'read-only mock' });
    if (req.headers.authorization !== `Bearer ${token}`)
      return json(401, { detail: 'Unauthorized' });

    if (url.pathname === '/api/groups/self')
      return json(200, { id: 'g1', name: 'Home', slug: 'home' });
    if (url.pathname === '/api/recipes') {
      const search = (url.searchParams.get('search') ?? '').toLowerCase();
      const perPage = Number(url.searchParams.get('perPage') ?? 50);
      const page = Number(url.searchParams.get('page') ?? 1);
      const hits = recipes
        .filter((r) => !search || r.name.toLowerCase().includes(search))
        .sort((a, b) => a.name.localeCompare(b.name, 'de'));
      return json(200, {
        page,
        per_page: perPage,
        total: hits.length,
        total_pages: Math.max(1, Math.ceil(hits.length / perPage)),
        items: hits.slice((page - 1) * perPage, page * perPage).map(summary),
      });
    }
    const detail = /^\/api\/recipes\/([^/]+)$/.exec(url.pathname);
    if (detail) {
      const r = recipes.find((x) => x.slug === decodeURIComponent(detail[1]));
      return r ? json(200, r) : json(404, { detail: 'Not found' });
    }
    const image =
      /^\/api\/media\/recipes\/([^/]+)\/images\/(tiny-original|min-original|original)\.webp$/.exec(
        url.pathname,
      );
    if (image) {
      const r = recipes.find((x) => x.id === image[1]);
      if (!r || !r.image) return json(404, { detail: 'Not found' });
      res.setHeader('content-type', 'image/webp');
      res.end(MOCK_MEALIE_IMAGE);
      return;
    }
    json(404, { detail: 'Not found' });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${port}`,
    token,
    requests,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

// `node e2e/scripts/mock-mealie.mjs <port>` runs it standalone (manual testing).
if (import.meta.url === `file://${process.argv[1]}`) {
  const mock = await startMockMealie(Number(process.argv[2] ?? 8094));
  console.log(`[mock-mealie] ${mock.url} (token ${mock.token})`);
}
