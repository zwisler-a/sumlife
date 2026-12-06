// T04: food search route (/api/sumlife/foods/search) against the full generic-food seed.
import { expect, test } from '@playwright/test';
import type { FoodRecord } from '@sumlife/shared';
import { api, createUser, newId, seedFoods, superuserToken, type ListResult } from './fixtures';

const NUTRIENTS = {
  kcal: 300,
  kj: 1255,
  protein_g: 4,
  carbs_g: 40,
  sugar_g: 20,
  fat_g: 12,
  sat_fat_g: 5,
  fibre_g: 2,
  salt_g: 0.3,
};

async function search(token: string, q: string, limit?: number) {
  const params = new URLSearchParams({ q });
  if (limit) params.set('limit', String(limit));
  return api<FoodRecord[]>(`/api/sumlife/foods/search?${params}`, { token });
}

test.describe('food search', () => {
  test.beforeAll(async () => {
    await seedFoods();
  });

  test('the generic USDA seed is loaded with German names and servings', async () => {
    const token = await superuserToken();
    const res = await api<ListResult<FoodRecord>>(
      `/api/collections/foods/records?filter=${encodeURIComponent("source = 'usda' && owner = '' && source_id !~ 'e2e-'")}&perPage=1`,
      { token },
    );
    expect(res.status).toBe(200);
    expect(res.body.totalItems).toBeGreaterThanOrEqual(1500);
    const apfel = await api<ListResult<FoodRecord>>(
      `/api/collections/foods/records?filter=${encodeURIComponent("source = 'usda' && source_id = '171688'")}`,
      { token },
    );
    const food = apfel.body.items[0]!;
    expect(food.name_de).toBe('Apfel');
    expect(food.nutrients_per_100.kcal).toBeCloseTo(52, 0);
    expect(food.servings?.some((s) => /Stück/.test(s.label))).toBe(true);
    expect(food.search_text).toContain('apfel');
  });

  for (const q of ['apfel', 'äpfel', 'aepfel', 'apfl', 'Apfel', 'ÄPFEL']) {
    test(`"${q}" returns Apfel first`, async () => {
      const user = await createUser();
      const res = await search(user.token, q);
      expect(res.status).toBe(200);
      expect(res.body.length).toBeGreaterThan(1);
      expect(res.body[0]!.name_de).toBe('Apfel');
    });
  }

  test('finds common foods with umlauts, typos and prefixes', async () => {
    const user = await createUser();
    const cases: [string, RegExp][] = [
      ['banane', /^Banane/],
      ['haehnchen', /Hähnchen/],
      ['kartofel', /Kartoffel/],
      ['brokoli', /Brokkoli/],
      ['haferfl', /Haferflocken/],
    ];
    for (const [q, expected] of cases) {
      const res = await search(user.token, q);
      expect(res.status, q).toBe(200);
      expect(res.body[0]?.name_de, q).toMatch(expected);
    }
  });

  test('respects limit and validates the query', async () => {
    const user = await createUser();
    const limited = await search(user.token, 'apfel', 3);
    expect(limited.body).toHaveLength(3);
    expect((await search(user.token, '   ')).status).toBe(400);
    expect((await search(user.token, 'apfel', -1)).status).toBe(400);
    expect((await api('/api/sumlife/foods/search?q=apfel')).status).toBe(401);
  });

  test('ranks own custom foods, then recently used foods, then the catalog', async () => {
    const user = await createUser();
    const other = await createUser();
    const ownId = newId();
    const created = await api('/api/collections/foods/records', {
      token: user.token,
      body: {
        id: ownId,
        owner: user.id,
        modified_at: Date.now(),
        deleted: false,
        source: 'user',
        name_de: 'Apfelkuchen nach Omas Rezept',
        base_unit: 'g',
        nutrients_per_100: NUTRIENTS,
      },
    });
    expect(created.status).toBe(200);

    // log a catalog food that matches "apfel" but is not the best text match
    const before = await search(user.token, 'apfel', 50);
    const recent = before.body.find((f) => f.owner === '' && f.name_de !== 'Apfel')!;
    expect(recent).toBeTruthy();
    const logged = await api('/api/collections/log_entries/records', {
      token: user.token,
      body: {
        id: newId(),
        owner: user.id,
        modified_at: Date.now(),
        deleted: false,
        date: '2026-12-06',
        meal: 'snacks',
        logged_at: Date.now(),
        food: recent.id,
        name: recent.name_de,
        quantity: 100,
        unit: 'g',
        grams: 100,
        nutrients: recent.nutrients_per_100,
        input_method: 'search',
      },
    });
    expect(logged.status).toBe(200);

    const ranked = await search(user.token, 'apfel');
    expect(ranked.body[0]!.id).toBe(ownId);
    expect(ranked.body[1]!.id).toBe(recent.id);
    expect(ranked.body[2]!.name_de).toBe('Apfel');

    // another user sees neither the custom food nor the recency boost
    const foreign = await search(other.token, 'apfel');
    expect(foreign.body.some((f) => f.id === ownId)).toBe(false);
    expect(foreign.body[0]!.name_de).toBe('Apfel');
  });

  test('custom foods get a normalised search text and deleted foods disappear', async () => {
    const user = await createUser();
    const id = newId();
    const res = await api<FoodRecord>('/api/collections/foods/records', {
      token: user.token,
      body: {
        id,
        owner: user.id,
        modified_at: Date.now(),
        deleted: false,
        source: 'user',
        name_de: 'Grießbrei à la Müller',
        brand: 'Hausmarke',
        base_unit: 'g',
        nutrients_per_100: NUTRIENTS,
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.search_text).toContain('griessbrei');
    expect(res.body.search_text).toContain('mueller');
    expect(res.body.search_text).toContain('muller');
    expect(res.body.search_text).toContain('hausmarke');

    expect((await search(user.token, 'griesbrei')).body[0]?.id).toBe(id);

    // renaming replaces the old tokens
    const renamed = await api<FoodRecord>(`/api/collections/foods/records/${id}`, {
      method: 'PATCH',
      token: user.token,
      body: { name_de: 'Milchreis', modified_at: Date.now() },
    });
    expect(renamed.body.search_text).not.toContain('griessbrei');
    expect((await search(user.token, 'milchreis')).body[0]?.id).toBe(id);

    await api(`/api/collections/foods/records/${id}`, {
      method: 'PATCH',
      token: user.token,
      body: { deleted: true, modified_at: Date.now() + 1 },
    });
    expect((await search(user.token, 'milchreis')).body.some((f) => f.id === id)).toBe(false);
  });

  // @perf: measured in the isolated 'perf' project (playwright.config.ts, ADR-0034)
  test('p95 latency < 300 ms on the full seed', { tag: '@perf' }, async () => {
    const user = await createUser();
    const queries = [
      'apfel',
      'äpfel',
      'apfl',
      'banane',
      'brot',
      'vollkornbrot',
      'käse',
      'kaese',
      'milch',
      'joghurt',
      'hähnchen',
      'rind',
      'lachs',
      'reis',
      'nudeln',
      'kartoffel',
      'tomate',
      'gurke',
      'paprika',
      'zwiebel',
      'ei',
      'butter',
      'schokolade',
      'nüsse',
      'mandeln',
      'haferflocken',
      'orangensaft',
      'kaffee',
      'bier',
      'wurst',
      'schinken',
      'thunfisch',
      'linsen',
      'bohnen',
      'erbsen',
      'spinat',
      'brokkoli',
      'möhre',
      'karotte',
      'salat',
    ];
    // warm-up (JSVM pools, SQLite page cache)
    for (const q of queries.slice(0, 5)) await search(user.token, q);
    const timings: number[] = [];
    for (let round = 0; round < 2; round++) {
      for (const q of queries) {
        const start = performance.now();
        const res = await search(user.token, q);
        timings.push(performance.now() - start);
        expect(res.status).toBe(200);
      }
    }
    timings.sort((a, b) => a - b);
    const p95 = timings[Math.ceil(timings.length * 0.95) - 1]!;
    console.log(
      `[perf] /foods/search p50=${timings[Math.floor(timings.length / 2)]!.toFixed(1)} ms p95=${p95.toFixed(1)} ms (n=${timings.length})`,
    );
    expect(p95).toBeLessThan(300);
  });
});
