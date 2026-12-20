// A synchronous fake of the Mealie API (v3) for the hook library lib/mealie.js: it answers the
// `deps.send` requests like $http.send would (statusCode, headers, json/body) and records them,
// so tests can check that Sumlife only reads (GET) and sends the token.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type SentRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  timeout: number;
};
export type Settings = Json & { enabled: boolean };
export type MealieLib = {
  TIMEOUT_SECONDS: number;
  IMAGE_TIMEOUT_SECONDS: number;
  MAX_IMAGE_BYTES: number;
  MAX_QUERY_LENGTH: number;
  DEFAULT_RATE_LIMIT_PER_MINUTE: number;
  ERRORS: Record<string, { status: number; message: string }>;
  ESTIMATE_ERRORS: Record<string, string>;
  resolveMealieSettings(getenv: (k: string) => string | undefined): Settings;
  parseNumber(raw: unknown): number;
  parseYield(text: unknown): number;
  recipeServings(r: unknown): { servings: number; source: string };
  nutritionFromMealie(n: unknown): Json | null;
  ingredientLines(r: unknown): string[];
  buildEstimateText(name: string, lines: string[], max?: number): string;
  totalFromItems(items: unknown[]): Json | null;
  searchRecipes(s: Settings, input: Json, deps: Json): Json;
  recipeDetail(s: Settings, slug: unknown, options: Json, deps: Json): Json;
  fetchImage(s: Settings, id: unknown, size: unknown, deps: Json): Json;
  handleConfig(e: unknown): unknown;
  handleList(e: unknown): unknown;
  handleDetail(e: unknown): unknown;
  handleImage(e: unknown): unknown;
  mcpAdapterFor(s: Settings, getDeps: () => Json): Json;
};

export const mealie = require('../pb_hooks/lib/mealie.js') as MealieLib;

export const TOKEN = 'mealie-test-token';
export const MEALIE_URL = 'http://mealie:9000';

/** 1×1 lossless WebP. */
export const WEBP = Array.from(
  Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64'),
);

const nullNutrition = {
  calories: null,
  carbohydrateContent: null,
  fatContent: null,
  fiberContent: null,
  proteinContent: null,
  saturatedFatContent: null,
  sodiumContent: null,
  sugarContent: null,
};

const ing = (display: string) => ({
  quantity: null,
  unit: null,
  food: null,
  note: display,
  display,
});

/** Like the owner's recipes: no nutrition, servings 0, yield text only. */
export function sampleRecipes(): Json[] {
  return [
    {
      id: 'c32930b7-80d8-4810-aeea-53efca57be3d',
      slug: 'airfryer-bruschetta',
      name: 'Airfryer-Bruschetta',
      image: '36uY',
      description: 'Knuspriges Brot mit Tomaten.',
      recipeServings: 0,
      recipeYieldQuantity: 0,
      recipeYield: '2 Portionen',
      totalTime: '15 Minuten',
      updatedAt: '2026-12-20T07:30:52.809768+00:00',
      recipeIngredient: [
        ing('½ Baguette'),
        ing('150 g Kirschtomaten'),
        { quantity: 60, unit: { name: 'g' }, food: { name: 'Mozzarella' }, note: '', display: '' },
        { title: 'Zum Servieren', display: '1 EL Olivenöl' },
      ],
      nutrition: { ...nullNutrition },
    },
    {
      id: '69c8f77b-c501-4e4f-9ee2-c01ab249bdee',
      slug: 'linsen-curry',
      name: 'Linsen-Curry',
      image: null,
      description: '',
      recipeServings: 4,
      recipeYieldQuantity: 0,
      recipeYield: '',
      totalTime: null,
      updatedAt: '2026-12-19T18:00:00+00:00',
      recipeIngredient: [ing('250 g rote Linsen')],
      nutrition: {
        ...nullNutrition,
        calories: '450 kcal',
        proteinContent: '21,5 g',
        carbohydrateContent: '55',
        sugarContent: '8 g',
        fatContent: '14 g',
        saturatedFatContent: '6 g',
        fiberContent: '12 g',
        sodiumContent: '600 mg',
      },
    },
  ];
}

export type FakeMealie = {
  recipes: Json[];
  sent: SentRequest[];
  /** Override the answer for a request (return undefined to fall through). */
  intercept?: (req: SentRequest) => Json | undefined;
  send: (req: SentRequest) => Json;
};

/** Fake Mealie behind `send` (needs `Authorization: Bearer TOKEN`). */
export function fakeMealie(recipes: Json[] = sampleRecipes()): FakeMealie {
  const fake: FakeMealie = {
    recipes,
    sent: [],
    send(req) {
      fake.sent.push(req);
      const custom = fake.intercept?.(req);
      if (custom) return custom;
      if (req.method !== 'GET') return { statusCode: 405, headers: {}, json: {} };
      if (req.headers.Authorization !== `Bearer ${TOKEN}`) {
        return { statusCode: 401, headers: {}, json: { detail: 'Unauthorized' } };
      }
      const url = new URL(req.url);
      if (url.origin !== MEALIE_URL) throw new Error('dial tcp: unknown host');
      if (url.pathname === '/api/groups/self') {
        return { statusCode: 200, headers: {}, json: { slug: 'home' } };
      }
      if (url.pathname === '/api/recipes') {
        const search = (url.searchParams.get('search') ?? '').toLowerCase();
        const perPage = Number(url.searchParams.get('perPage'));
        const page = Number(url.searchParams.get('page'));
        const hits = fake.recipes.filter((r) => r.name.toLowerCase().includes(search));
        return {
          statusCode: 200,
          headers: {},
          json: {
            page,
            per_page: perPage,
            total: hits.length,
            total_pages: Math.ceil(hits.length / perPage),
            items: hits.slice((page - 1) * perPage, page * perPage).map((r) => {
              const rest = { ...r };
              delete rest.recipeIngredient;
              delete rest.nutrition;
              return rest;
            }),
          },
        };
      }
      const detail = /^\/api\/recipes\/([^/]+)$/.exec(url.pathname);
      if (detail) {
        const r = fake.recipes.find((x) => x.slug === decodeURIComponent(detail[1]!));
        return r
          ? { statusCode: 200, headers: {}, json: structuredClone(r) }
          : { statusCode: 404, headers: {}, json: { detail: 'Not found' } };
      }
      const image = /^\/api\/media\/recipes\/([^/]+)\/images\/[a-z-]+\.webp$/.exec(url.pathname);
      if (image) {
        const r = fake.recipes.find((x) => x.id === image[1]);
        if (!r?.image) return { statusCode: 404, headers: {}, json: null };
        return { statusCode: 200, headers: { 'Content-Type': ['image/webp'] }, body: WEBP };
      }
      return { statusCode: 404, headers: {}, json: { detail: 'Not found' } };
    },
  };
  return fake;
}

export function settingsFor(env: Record<string, string> = {}): Settings {
  const all: Record<string, string> = {
    MEALIE_URL: MEALIE_URL,
    MEALIE_API_TOKEN: TOKEN,
    ...env,
  };
  return mealie.resolveMealieSettings((k) => all[k]);
}

/** In-memory estimate cache with the same contract as the PocketBase one. */
export function memoryCache() {
  const rows = new Map<string, Json>();
  return {
    rows,
    get: (id: string, version: string) => rows.get(`${id}|${version}`) ?? null,
    put: (rec: Json) => {
      for (const key of [...rows.keys()]) if (key.startsWith(`${rec.recipe_id}|`)) rows.delete(key);
      rows.set(`${rec.recipe_id}|${rec.version}`, structuredClone(rec));
    },
  };
}

/** AI estimate stand-in: per 100 g values of two items (like the text-logging AI result). */
export function fakeEstimate() {
  const calls: string[] = [];
  const estimate = (text: string) => {
    calls.push(text);
    return {
      ok: true,
      notes: 'Mengen geschätzt',
      items: [
        {
          name_de: 'Baguette',
          grams: 125,
          confidence: 'medium',
          nutrients_per_100: {
            kcal: 260,
            kj: 1088,
            protein_g: 8,
            carbs_g: 52,
            sugar_g: 3,
            fat_g: 1.5,
            sat_fat_g: 0.3,
            fibre_g: 2.5,
            salt_g: 1.2,
          },
        },
        {
          name_de: 'Mozzarella',
          grams: 60,
          confidence: 'high',
          nutrients_per_100: {
            kcal: 250,
            kj: 1046,
            protein_g: 18,
            carbs_g: 1,
            sugar_g: 1,
            fat_g: 19,
            sat_fat_g: 13,
            fibre_g: 0,
            salt_g: 0.5,
          },
        },
      ],
    };
  };
  return { calls, estimate };
}
