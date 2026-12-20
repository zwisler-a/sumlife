// Mealie recipes (lib/mealie.js, ADR-0088): settings, parsing of Mealie's loose number strings,
// servings, the request flow against a fake Mealie (read-only, token, errors), the AI estimate
// cache keyed by recipe id + updatedAt, the image proxy's path and content checks, and the route
// handlers (not configured, rate limit, response headers) with stubbed PocketBase globals.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MEALIE_URL,
  TOKEN,
  WEBP,
  fakeEstimate,
  fakeMealie,
  mealie,
  memoryCache,
  sampleRecipes,
  settingsFor,
} from './mealie-support';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const BRUSCHETTA_ID = 'c32930b7-80d8-4810-aeea-53efca57be3d';

describe('settings', () => {
  it('is off without MEALIE_URL and normalises the URLs', () => {
    expect(mealie.resolveMealieSettings(() => undefined)).toMatchObject({
      enabled: false,
      url: '',
    });
    expect(
      mealie.resolveMealieSettings((k) => ({ MEALIE_URL: 'ftp://x' })[k as 'MEALIE_URL']).enabled,
    ).toBe(false);
    const s = settingsFor({
      MEALIE_URL: ' http://mealie:9000/ ',
      MEALIE_PUBLIC_URL: 'https://mealie.example.org/',
      MEALIE_RATE_LIMIT_PER_MINUTE: '30',
    });
    expect(s).toMatchObject({
      enabled: true,
      url: 'http://mealie:9000',
      token: TOKEN,
      publicUrl: 'https://mealie.example.org',
      rateLimit: 30,
    });
    // the link is shown to users: http public URLs are ignored
    expect(settingsFor({ MEALIE_PUBLIC_URL: 'http://mealie.lan' }).publicUrl).toBe('');
    expect(settingsFor().rateLimit).toBe(mealie.DEFAULT_RATE_LIMIT_PER_MINUTE);
  });
});

describe('parsing', () => {
  it('reads German and English number strings', () => {
    const cases: [unknown, number][] = [
      ['350 kcal', 350],
      ['12,5 g', 12.5],
      ['12.5 g', 12.5],
      ['1.200 kcal', 1200],
      ['1.234,5', 1234.5],
      ['1,234.5', 1234.5],
      ['0.125', 0.125],
      ['½', 0.5],
      ['1 ½', 1.5],
      ['2-3 Portionen', 2],
      [4, 4],
    ];
    for (const [raw, want] of cases) expect(mealie.parseNumber(raw), String(raw)).toBeCloseTo(want);
    expect(mealie.parseNumber('etwas')).toBeNaN();
    expect(mealie.parseNumber(null)).toBeNaN();
  });

  it('parses servings: recipeServings, then recipeYieldQuantity, then the yield text, else 1', () => {
    expect(mealie.parseYield('2 Portionen')).toBe(2);
    expect(mealie.parseYield('Für 4 Personen')).toBe(4);
    expect(mealie.parseYield('1,5 Bleche')).toBe(1.5);
    expect(mealie.parseYield('2 Wraps (1 Portion)')).toBe(1);
    expect(mealie.parseYield('ca. 3 Personen, 12 Stück')).toBe(3);
    expect(mealie.parseYield('4 servings')).toBe(4);
    expect(mealie.parseYield('')).toBe(0);
    expect(mealie.parseYield('viele')).toBe(0);
    expect(mealie.parseYield('1000 Stück')).toBe(100);
    expect(mealie.recipeServings({ recipeServings: 3, recipeYield: '2 Portionen' })).toEqual({
      servings: 3,
      source: 'mealie',
    });
    expect(
      mealie.recipeServings({ recipeServings: 0, recipeYieldQuantity: 6, recipeYield: '' }),
    ).toEqual({ servings: 6, source: 'mealie' });
    // the owner's recipes: 0 / 0 / "2 Portionen"
    expect(
      mealie.recipeServings({
        recipeServings: 0.0,
        recipeYieldQuantity: 0.0,
        recipeYield: '2 Portionen',
      }),
    ).toEqual({ servings: 2, source: 'yield' });
    expect(mealie.recipeServings({ recipeServings: 0, recipeYield: null })).toEqual({
      servings: 1,
      source: 'default',
    });
  });

  it('turns Mealie nutrition strings into per-serving nutrients (sodium mg → salt)', () => {
    const n = mealie.nutritionFromMealie(sampleRecipes()[1]!.nutrition)!;
    expect(n).toEqual({
      kcal: 450,
      kj: 1883,
      protein_g: 21.5,
      carbs_g: 55,
      sugar_g: 8,
      fat_g: 14,
      sat_fat_g: 6,
      fibre_g: 12,
      salt_g: 1.5,
    });
    // kJ only, sodium in grams, sugar capped at carbs, saturates at fat
    expect(
      mealie.nutritionFromMealie({
        calories: '1465 kJ',
        carbohydrateContent: '10 g',
        sugarContent: '12 g',
        fatContent: '5',
        saturatedFatContent: '7 g',
        sodiumContent: '0,4 g',
        proteinContent: '500 mg',
      }),
    ).toMatchObject({
      kcal: 350,
      carbs_g: 10,
      sugar_g: 10,
      fat_g: 5,
      sat_fat_g: 5,
      salt_g: 1,
      protein_g: 0.5,
    });
    // macros without energy → Atwater
    expect(
      mealie.nutritionFromMealie({
        proteinContent: '10',
        carbohydrateContent: '20',
        fatContent: '5',
      }),
    ).toMatchObject({ kcal: 165 });
    // the owner's recipes: everything null → no Mealie values
    expect(mealie.nutritionFromMealie(sampleRecipes()[0]!.nutrition)).toBeNull();
    expect(mealie.nutritionFromMealie(null)).toBeNull();
    expect(mealie.nutritionFromMealie({ calories: 'k. A.' })).toBeNull();
    expect(mealie.nutritionFromMealie({ calories: '99999' })).toBeNull();
  });

  it('builds ingredient lines and an estimate text within the AI text limit', () => {
    expect(mealie.ingredientLines(sampleRecipes()[0])).toEqual([
      '½ Baguette',
      '150 g Kirschtomaten',
      '60 g Mozzarella',
      '1 EL Olivenöl',
    ]);
    expect(mealie.ingredientLines({ recipeIngredient: ['2 Eier', null, '  '] })).toEqual([
      '2 Eier',
    ]);
    const text = mealie.buildEstimateText('Bruschetta', ['½ Baguette', '150 g Tomaten']);
    expect(text).toContain('„Bruschetta“');
    expect(text).toContain('das ganze Rezept');
    expect(text).toContain('\n- ½ Baguette\n- 150 g Tomaten');
    const many = Array.from({ length: 60 }, (_, i) =>
      `${i + 1} g Zutat Nummer ${i}`.padEnd(60, '.'),
    );
    const long = mealie.buildEstimateText('X', many);
    expect(long.length).toBeLessThanOrEqual(2000);
    expect(long).toContain('- 1 g Zutat Nummer 0');
  });

  it('sums AI items (per 100 g × grams) into a recipe total', () => {
    const total = mealie.totalFromItems(fakeEstimate().estimate('').items)!;
    expect(total.kcal).toBe(475);
    expect(total.protein_g).toBe(20.8);
    expect(total.salt_g).toBe(1.8);
    expect(mealie.totalFromItems([])).toBeNull();
  });
});

describe('Mealie requests (read-only)', () => {
  it('lists and searches recipes with paging and the token, GET only', () => {
    const fake = fakeMealie();
    const s = settingsFor();
    const all = mealie.searchRecipes(s, {}, { send: fake.send });
    expect(all.ok).toBe(true);
    expect(all.value).toMatchObject({ page: 1, per_page: 20, total: 2 });
    expect(all.value.items[0]).toEqual({
      id: BRUSCHETTA_ID,
      slug: 'airfryer-bruschetta',
      name: 'Airfryer-Bruschetta',
      description: 'Knuspriges Brot mit Tomaten.',
      image: true,
      servings: 2,
      yield_text: '2 Portionen',
      total_time: '15 Minuten',
      updated_at: '2026-12-20T07:30:52.809768+00:00',
    });
    const found = mealie.searchRecipes(
      s,
      { q: 'Linsen & Co', page: '1', per_page: '500' },
      {
        send: fake.send,
      },
    );
    expect(found.value.per_page).toBe(50);
    const req = fake.sent.at(-1)!;
    expect(req.url).toBe(
      `${MEALIE_URL}/api/recipes?page=1&perPage=50&orderBy=name&orderDirection=asc&search=Linsen%20%26%20Co`,
    );
    expect(req.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(req.timeout).toBe(mealie.TIMEOUT_SECONDS);
    expect(fake.sent.every((r) => r.method === 'GET')).toBe(true);
  });

  it('rejects bad parameters before calling Mealie', () => {
    const fake = fakeMealie();
    const s = settingsFor();
    expect(mealie.searchRecipes(s, { q: 'x'.repeat(101) }, fake).error.code).toBe('invalid_query');
    expect(mealie.searchRecipes(s, { page: '0' }, fake).error.code).toBe('invalid_page');
    expect(mealie.searchRecipes(s, { per_page: 'abc' }, fake).error.code).toBe('invalid_page');
    expect(mealie.recipeDetail(s, '../etc/passwd', {}, fake).error.code).toBe('invalid_slug');
    expect(mealie.recipeDetail(s, 'a/b', {}, fake).error.code).toBe('invalid_slug');
    expect(mealie.recipeDetail(s, 'linsen-curry', { servings: '0' }, fake).error.code).toBe(
      'invalid_servings',
    );
    expect(mealie.recipeDetail(s, 'linsen-curry', { servings: 101 }, fake).error.code).toBe(
      'invalid_servings',
    );
    expect(fake.sent).toEqual([]);
    expect(mealie.searchRecipes(settingsFor({ MEALIE_URL: '' }), {}, fake).error.code).toBe(
      'not_configured',
    );
  });

  it('maps Mealie failures to German errors and never throws', () => {
    const fake = fakeMealie();
    const s = settingsFor();
    const deps = { send: fake.send };
    expect(mealie.recipeDetail(s, 'gibt-es-nicht', {}, deps).error).toMatchObject({
      status: 404,
      message: 'Dieses Rezept gibt es in Mealie nicht (mehr).',
    });
    const wrongToken = mealie.searchRecipes({ ...s, token: 'falsch' }, {}, deps);
    expect(wrongToken.error).toMatchObject({ code: 'unauthorized', status: 502 });
    expect(wrongToken.error.message).toContain('API-Token');
    fake.intercept = () => ({ statusCode: 500, headers: {}, json: {} });
    expect(mealie.searchRecipes(s, {}, deps).error).toMatchObject({
      code: 'unavailable',
      message: 'Mealie ist gerade nicht erreichbar. Bitte versuche es später erneut.',
    });
    fake.intercept = () => {
      throw new Error('context deadline exceeded');
    };
    expect(mealie.recipeDetail(s, 'linsen-curry', {}, deps).error.code).toBe('unavailable');
    fake.intercept = () => ({ statusCode: 200, headers: {}, json: null, raw: '<html>' });
    expect(mealie.searchRecipes(s, {}, deps).error.code).toBe('unavailable');
  });
});

describe('recipe detail and nutrients', () => {
  it('uses Mealie nutrition per serving and scales it when the servings are changed', () => {
    const fake = fakeMealie();
    const ai = fakeEstimate();
    const deps = { send: fake.send, estimate: ai.estimate, cache: memoryCache() };
    const s = settingsFor({ MEALIE_PUBLIC_URL: 'https://mealie.example.org' });
    const r = mealie.recipeDetail(s, 'linsen-curry', {}, deps).value;
    expect(r).toMatchObject({
      slug: 'linsen-curry',
      servings: 4,
      servings_source: 'mealie',
      nutrition_source: 'mealie',
      estimate: null,
      estimate_error: null,
      ingredients: ['250 g rote Linsen'],
      mealie_url: 'https://mealie.example.org/g/home/r/linsen-curry',
    });
    expect(r.nutrients_per_serving).toMatchObject({ kcal: 450, protein_g: 21.5, salt_g: 1.5 });
    expect(r.nutrients_total).toMatchObject({ kcal: 1800 });
    // the user made 2 bigger portions from the same pot
    const two = mealie.recipeDetail(s, 'linsen-curry', { servings: '2' }, deps).value;
    expect(two).toMatchObject({ servings: 2, servings_source: 'user', mealie_servings: 4 });
    expect(two.nutrients_per_serving.kcal).toBe(900);
    expect(ai.calls).toEqual([]);
    // the group slug comes from Mealie once (then from the store), MEALIE_GROUP_SLUG wins
    const own = mealie.recipeDetail(
      settingsFor({ MEALIE_PUBLIC_URL: 'https://m.example.org', MEALIE_GROUP_SLUG: 'familie' }),
      'linsen-curry',
      {},
      deps,
    ).value;
    expect(own.mealie_url).toBe('https://m.example.org/g/familie/r/linsen-curry');
    expect(mealie.recipeDetail(settingsFor(), 'linsen-curry', {}, deps).value.mealie_url).toBe('');
  });

  it('estimates nutrients once per recipe version (id + updatedAt) and divides by the servings', () => {
    const fake = fakeMealie();
    const ai = fakeEstimate();
    const cache = memoryCache();
    const deps = { send: fake.send, estimate: ai.estimate, cache, aiMock: false };
    const s = settingsFor();
    const preview = mealie.recipeDetail(s, 'airfryer-bruschetta', {}, deps).value;
    expect(preview).toMatchObject({ nutrients_total: null, estimate: null, estimate_error: null });
    expect(ai.calls).toHaveLength(0);
    expect(cache.rows.size).toBe(0);
    const first = mealie.recipeDetail(s, 'airfryer-bruschetta', { estimate: true }, deps).value;
    expect(first).toMatchObject({
      servings: 2,
      servings_source: 'yield',
      nutrition_source: 'estimate',
      estimate: {
        cached: false,
        notes: 'Mengen geschätzt',
        items: [
          { name: 'Baguette', grams: 125 },
          { name: 'Mozzarella', grams: 60 },
        ],
      },
    });
    expect(first.nutrients_total.kcal).toBe(475);
    expect(first.nutrients_per_serving.kcal).toBe(238);
    expect(first.nutrients_per_serving.protein_g).toBe(10.4);
    expect(ai.calls).toHaveLength(1);
    expect(ai.calls[0]).toContain('- 150 g Kirschtomaten');
    expect([...cache.rows.keys()]).toEqual([`${BRUSCHETTA_ID}|2026-12-20T07:30:52.809768+00:00`]);

    // same version: from the cache, also for another servings count
    const again = mealie.recipeDetail(s, 'airfryer-bruschetta', { servings: 3 }, deps).value;
    expect(again.estimate.cached).toBe(true);
    expect(again.nutrients_per_serving.kcal).toBe(158);
    expect(ai.calls).toHaveLength(1);

    // the recipe was edited in Mealie → new version → new estimate, the old one is replaced
    fake.recipes[0]!.updatedAt = '2026-12-21T09:00:00+00:00';
    expect(mealie.recipeDetail(s, 'airfryer-bruschetta', {}, deps).value.estimate).toBeNull();
    expect(ai.calls).toHaveLength(1);
    const edited = mealie.recipeDetail(s, 'airfryer-bruschetta', { estimate: true }, deps).value;
    expect(edited.estimate.cached).toBe(false);
    expect(ai.calls).toHaveLength(2);
    expect([...cache.rows.keys()]).toEqual([`${BRUSCHETTA_ID}|2026-12-21T09:00:00+00:00`]);

    // an estimate made by the AI mock is not reused once a real provider is configured
    const mockCache = memoryCache();
    mealie.recipeDetail(
      s,
      'airfryer-bruschetta',
      { estimate: true },
      { ...deps, cache: mockCache, aiMock: true },
    );
    expect(ai.calls).toHaveLength(3);
    const real = mealie.recipeDetail(
      s,
      'airfryer-bruschetta',
      { estimate: true },
      { ...deps, cache: mockCache },
    );
    expect(real.value.estimate.cached).toBe(false);
    expect(ai.calls).toHaveLength(4);
  });

  it('returns the recipe without nutrients when the estimate fails or there are no ingredients', () => {
    const fake = fakeMealie();
    const cache = memoryCache();
    const s = settingsFor();
    const failed = mealie.recipeDetail(
      s,
      'airfryer-bruschetta',
      { estimate: true },
      {
        send: fake.send,
        cache,
        estimate: () => ({ ok: false, message: 'Die KI ist gerade nicht erreichbar.' }),
      },
    ).value;
    expect(failed).toMatchObject({
      nutrition_source: null,
      nutrients_per_serving: null,
      estimate_error: 'Die KI ist gerade nicht erreichbar.',
      ingredients: expect.arrayContaining(['½ Baguette']),
    });
    expect(cache.rows.size).toBe(0);
    fake.recipes[0]!.recipeIngredient = [];
    const ai = fakeEstimate();
    const empty = mealie.recipeDetail(
      s,
      'airfryer-bruschetta',
      {},
      {
        send: fake.send,
        cache,
        estimate: ai.estimate,
      },
    ).value;
    expect(empty.estimate_error).toBe(mealie.ESTIMATE_ERRORS.no_ingredients);
    expect(ai.calls).toEqual([]);
    // estimate: false (list-like use) skips the AI
    fake.recipes[0]!.recipeIngredient = [{ display: '1 Ei' }];
    const skipped = mealie.recipeDetail(
      s,
      'airfryer-bruschetta',
      { estimate: false },
      {
        send: fake.send,
        estimate: ai.estimate,
      },
    ).value;
    expect(skipped.nutrition_source).toBeNull();
    expect(ai.calls).toEqual([]);
  });
});

describe('image proxy', () => {
  it('only fetches the recipe media path for a valid id and size', () => {
    const fake = fakeMealie();
    const s = settingsFor();
    const ok = mealie.fetchImage(s, BRUSCHETTA_ID, 'tiny', { send: fake.send });
    expect(ok).toMatchObject({ ok: true, type: 'image/webp' });
    expect(ok.bytes).toEqual(WEBP);
    expect(fake.sent.at(-1)).toMatchObject({
      method: 'GET',
      url: `${MEALIE_URL}/api/media/recipes/${BRUSCHETTA_ID}/images/tiny-original.webp`,
      timeout: mealie.IMAGE_TIMEOUT_SECONDS,
    });
    mealie.fetchImage(s, BRUSCHETTA_ID, undefined, { send: fake.send });
    expect(fake.sent.at(-1)!.url).toMatch(/\/images\/min-original\.webp$/);
    const count = fake.sent.length;
    for (const bad of ['..', '../users', `${BRUSCHETTA_ID}/../x`, 'abc', '', null]) {
      expect(mealie.fetchImage(s, bad, 'min', fake).error.code, String(bad)).toBe('invalid_id');
    }
    for (const size of ['big', '../../x', 'min/../../etc']) {
      expect(mealie.fetchImage(s, BRUSCHETTA_ID, size, fake).error.code).toBe('invalid_size');
    }
    expect(fake.sent).toHaveLength(count);
  });

  it('checks status, size and content type of what Mealie sends', () => {
    const fake = fakeMealie();
    const s = settingsFor();
    const deps = { send: fake.send };
    expect(
      mealie.fetchImage(s, '69c8f77b-c501-4e4f-9ee2-c01ab249bdee', 'min', deps).error.code,
    ).toBe('image_not_found');
    fake.intercept = () => ({
      statusCode: 200,
      headers: { 'Content-Type': ['text/html'] },
      body: Array.from(Buffer.from('<html>')),
    });
    expect(mealie.fetchImage(s, BRUSCHETTA_ID, 'min', deps).error.code).toBe('image_invalid');
    // declared as an image but the bytes are something else
    fake.intercept = () => ({
      statusCode: 200,
      headers: { 'content-type': ['image/png'] },
      body: WEBP,
    });
    expect(mealie.fetchImage(s, BRUSCHETTA_ID, 'min', deps).error.code).toBe('image_invalid');
    fake.intercept = () => ({
      statusCode: 200,
      headers: { 'Content-Type': ['image/webp'] },
      body: { length: mealie.MAX_IMAGE_BYTES + 1 },
    });
    expect(mealie.fetchImage(s, BRUSCHETTA_ID, 'original', deps).error.code).toBe(
      'image_too_large',
    );
    fake.intercept = () => {
      throw new Error('connection refused');
    };
    expect(mealie.fetchImage(s, BRUSCHETTA_ID, 'min', deps).error.code).toBe('unavailable');
  });
});

// ---------------------------------------------------------------- route handlers (JSVM stubs)

const hooksDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../pb_hooks');
const g = globalThis as Record<string, unknown>;
let env: Record<string, string>;
let store: Map<string, unknown>;
let fake: ReturnType<typeof fakeMealie>;

beforeEach(() => {
  env = { MEALIE_URL, MEALIE_API_TOKEN: TOKEN, AI_MOCK: '1' };
  store = new Map();
  fake = fakeMealie();
  g.__hooks = hooksDir;
  g.$os = { getenv: (k: string) => env[k] ?? '' };
  g.$http = { send: (req: Json) => fake.send(req as never) };
  g.$app = {
    store: () => ({
      get: (k: string) => store.get(k),
      set: (k: string, v: unknown) => store.set(k, v),
    }),
    logger: () => ({ warn: () => {}, info: () => {} }),
    findFirstRecordByFilter: () => {
      throw new Error('no rows');
    },
    findRecordsByFilter: () => [],
    findCollectionByNameOrId: () => ({}),
    save: () => {},
  };
});

afterEach(() => {
  for (const k of ['__hooks', '$os', '$http', '$app']) delete g[k];
});

/** A RequestEvent stand-in: path values, query and the response that was sent. */
function event(opts: { path?: Record<string, string>; query?: Record<string, string> } = {}) {
  const headers = new Map<string, string>();
  const sent: { status?: number; body?: unknown; type?: string } = {};
  const e = {
    auth: { id: 'useraaaaaaaaaaa' },
    request: {
      pathValue: (k: string) => opts.path?.[k] ?? '',
      url: { query: () => ({ get: (k: string) => opts.query?.[k] ?? '' }) },
    },
    response: { header: () => ({ set: (k: string, v: string) => headers.set(k, v) }) },
    json: (status: number, body: unknown) => Object.assign(sent, { status, body }),
    blob: (status: number, type: string, body: unknown) =>
      Object.assign(sent, { status, type, body }),
  };
  return { e, sent, headers };
}

describe('route handlers', () => {
  it('config tells the client whether Mealie is set up', () => {
    let r = event();
    mealie.handleConfig(r.e);
    expect(r.sent).toMatchObject({ status: 200, body: { enabled: true } });
    env.MEALIE_URL = '';
    r = event();
    mealie.handleConfig(r.e);
    expect(r.sent.body).toEqual({ enabled: false });
    // feature off: the other routes answer 404 in German, Mealie is never called
    r = event();
    mealie.handleList(r.e);
    expect(r.sent).toMatchObject({
      status: 404,
      body: { message: 'Mealie ist auf diesem Server nicht eingerichtet.' },
    });
    expect(fake.sent).toEqual([]);
  });

  it('lists recipes and rate-limits per user like the AI routes', () => {
    env.MEALIE_RATE_LIMIT_PER_MINUTE = '2';
    for (let i = 0; i < 2; i++) {
      const r = event({ query: { q: 'linsen' } });
      mealie.handleList(r.e);
      expect(r.sent.status).toBe(200);
      expect((r.sent.body as Json).items).toHaveLength(1);
    }
    const limited = event();
    mealie.handleList(limited.e);
    expect(limited.sent).toMatchObject({ status: 429, body: { data: { code: 'rate_limited' } } });
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(fake.sent).toHaveLength(2);
  });

  it('serves the recipe detail and validates the slug', () => {
    const r = event({ path: { slug: 'linsen-curry' }, query: { servings: '2' } });
    mealie.handleDetail(r.e);
    expect(r.sent.status).toBe(200);
    expect(r.sent.body).toMatchObject({ servings: 2, nutrition_source: 'mealie' });
    const bad = event({ path: { slug: '..' } });
    mealie.handleDetail(bad.e);
    expect(bad.sent).toMatchObject({ status: 400, body: { data: { code: 'invalid_slug' } } });
  });

  it('proxies images with cache headers, errors stay JSON', () => {
    const r = event({ path: { id: BRUSCHETTA_ID }, query: { size: 'min' } });
    mealie.handleImage(r.e);
    expect(r.sent).toMatchObject({ status: 200, type: 'image/webp', body: WEBP });
    expect(r.headers.get('Cache-Control')).toBe('private, max-age=86400');
    expect(r.headers.get('X-Content-Type-Options')).toBe('nosniff');
    const bad = event({ path: { id: 'x' } });
    mealie.handleImage(bad.e);
    expect(bad.sent).toMatchObject({ status: 400, body: { data: { code: 'invalid_id' } } });
    expect(fake.sent.every((s) => s.method === 'GET')).toBe(true);
  });
});
