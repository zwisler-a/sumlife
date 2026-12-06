// T04: Open Food Facts routes. PocketBase runs with OFF_MOCK=1, so lookups are answered from the
// recorded fixtures in server/pb_hooks/fixtures/off — no network.
import { expect, test } from '@playwright/test';
import type { FoodRecord } from '@sumlife/shared';
import { api, createUser, seedFoods, superuserToken, type ListResult } from './fixtures';
import { pocketbaseUrl } from './fixtures/env';

async function barcode(token: string, code: string) {
  const res = await fetch(`${pocketbaseUrl}/api/sumlife/off/barcode/${code}`, {
    headers: { Authorization: token },
  });
  return {
    status: res.status,
    cache: res.headers.get('x-sumlife-cache'),
    body: (await res.json()) as FoodRecord & { message?: string },
  };
}

async function catalogByBarcode(code: string): Promise<FoodRecord[]> {
  const res = await api<ListResult<FoodRecord>>(
    `/api/collections/foods/records?filter=${encodeURIComponent(`barcode = '${code}'`)}`,
    { token: await superuserToken() },
  );
  return res.body.items;
}

test.describe('Open Food Facts', () => {
  // lookups of the same barcodes would race on the catalog cache when run in parallel
  test.describe.configure({ mode: 'serial' });

  test('barcode fixture maps to a German catalog food', async () => {
    const user = await createUser();
    const res = await barcode(user.token, '4061462240133');
    expect(res.status).toBe(200);
    const food = res.body;
    expect(food).toMatchObject({
      owner: '',
      source: 'off',
      source_id: '4061462240133',
      barcode: '4061462240133',
      name_de: 'Haferdrink',
      brand: 'My Vay BIO',
      base_unit: 'ml',
      allergens: [],
      verified: false,
      deleted: false,
    });
    expect(food.nutrients_per_100).toEqual({
      kcal: 46,
      kj: 187.7,
      protein_g: 1.1,
      carbs_g: 8.2,
      sugar_g: 5.7,
      fat_g: 0.8,
      sat_fat_g: 0.2,
      fibre_g: 0,
      salt_g: 0.13,
    });
    expect([...(food.diet_flags ?? [])].sort()).toEqual(
      ['bio', 'laktosefrei', 'vegan', 'vegetarisch'].sort(),
    );
    expect(food.servings).toEqual([{ label: '1 Packung (1000 ml)', grams: 1000 }]);
    expect(food.image_url).toMatch(/^https:\/\/images\.openfoodfacts\.org\//);
    expect(food.search_text).toContain('haferdrink');
    expect(food.search_text).toContain('vay');
  });

  test('maps allergens, labels, per-100 g values and servings (Nutella fixture)', async () => {
    const user = await createUser();
    const res = await barcode(user.token, '3017624010701');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      name_de: 'Nutella',
      brand: 'Ferrero',
      base_unit: 'g',
      allergens: ['schalenfruechte'],
      diet_flags: ['glutenfrei'],
    });
    expect(res.body.nutrients_per_100.kcal).toBe(539);
    expect(res.body.nutrients_per_100.salt_g).toBeCloseTo(0.108, 3);
    expect(res.body.servings?.some((s) => s.grams === 400)).toBe(true);
  });

  test('first lookup caches into the catalog, the second is served from the cache', async () => {
    const user = await createUser();
    const first = await barcode(user.token, '3017624010701');
    expect(first.status).toBe(200);
    const second = await barcode(user.token, '3017624010701');
    expect(second.status).toBe(200);
    expect(second.cache).toBe('hit');
    expect(second.body.id).toBe(first.body.id);
    expect(await catalogByBarcode('3017624010701')).toHaveLength(1);

    // the cached product is now found by the normal food search, too
    const search = await api<FoodRecord[]>('/api/sumlife/foods/search?q=nutella', {
      token: user.token,
    });
    expect(search.body[0]?.id).toBe(first.body.id);
  });

  test('a cached product is served without network (no fixture exists for it)', async () => {
    // 4000417025005 is in the catalog via seedFoods() but has no OFF fixture: only the cache can
    // answer, any network/fixture lookup would yield the fixture's data or a 404.
    await seedFoods();
    const user = await createUser();
    const res = await barcode(user.token, '4000417025005');
    expect(res.status).toBe(200);
    expect(res.cache).toBe('hit');
    expect(res.body.name_de).toBe('Vollmilch Schokolade');
    expect(res.body.brand).toBe('Testmarke');
  });

  test('unknown barcode → 404 with a German message, nothing cached', async () => {
    const user = await createUser();
    const res = await barcode(user.token, '4000000000017');
    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Produkt nicht gefunden.');
    expect(await catalogByBarcode('4000000000017')).toHaveLength(0);
  });

  test('invalid barcode → 400, no auth → 401', async () => {
    const user = await createUser();
    expect((await barcode(user.token, '12ab')).status).toBe(400);
    expect((await barcode(user.token, '1234567')).status).toBe(400);
    expect((await api('/api/sumlife/off/barcode/4061462240133')).status).toBe(401);
  });

  test('German text search returns mapped products and caches them', async () => {
    const user = await createUser();
    const res = await api<FoodRecord[]>('/api/sumlife/off/search?q=Haferdrink', {
      token: user.token,
    });
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThanOrEqual(5);
    expect(res.body.length).toBeLessThanOrEqual(20);
    for (const food of res.body) {
      expect(food.source).toBe('off');
      expect(food.owner).toBe('');
      expect(food.name_de).toMatch(/^Haferdrink$/);
      expect(food.barcode).toMatch(/^\d{8,14}$/);
      expect(food.nutrients_per_100.kcal).toBeGreaterThan(0);
    }
    // brand prefixes ("xx:dennree") are stripped
    expect(res.body.some((f) => f.brand === 'dennree')).toBe(true);
    const barcodes = res.body.map((f) => f.barcode);
    expect(new Set(barcodes).size).toBe(barcodes.length);
    expect(await catalogByBarcode(barcodes[0]!)).toHaveLength(1);

    // repeat search does not duplicate catalog entries
    await api('/api/sumlife/off/search?q=Haferdrink', { token: user.token });
    expect(await catalogByBarcode(barcodes[0]!)).toHaveLength(1);

    const empty = await api<FoodRecord[]>('/api/sumlife/off/search?q=gibtesnicht', {
      token: user.token,
    });
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual([]);
    expect((await api('/api/sumlife/off/search?q=', { token: user.token })).status).toBe(400);
  });
});
