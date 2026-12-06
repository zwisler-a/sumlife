import { completeEnergy, type NutrientSet, type Serving } from '@sumlife/shared';
import { api, superuserToken, type ListResult } from './pocketbase';

type SeedFood = {
  source_id: string;
  name_de: string;
  base_unit: 'g' | 'ml';
  /** kcal, protein, carbs, sugar, fat, saturates, fibre, salt per 100 g/ml */
  n: [number, number, number, number, number, number, number, number];
  servings?: Serving[];
  barcode?: string;
  brand?: string;
  source?: 'usda' | 'off';
  diet_flags?: string[];
  allergens?: string[];
};

/** 20 German test foods (approximate values, good enough for e2e math). */
export const TEST_FOODS: readonly SeedFood[] = [
  {
    source_id: 'e2e-apfel',
    name_de: 'Apfel',
    base_unit: 'g',
    n: [52, 0.3, 14, 10, 0.2, 0, 2.4, 0],
    servings: [{ label: '1 Stück', grams: 180 }],
    diet_flags: ['vegan', 'glutenfrei', 'laktosefrei'],
  },
  {
    source_id: 'e2e-banane',
    name_de: 'Banane',
    base_unit: 'g',
    n: [89, 1.1, 23, 12, 0.3, 0.1, 2.6, 0],
    servings: [{ label: '1 Stück', grams: 120 }],
    diet_flags: ['vegan', 'glutenfrei', 'laktosefrei'],
  },
  {
    source_id: 'e2e-ei',
    name_de: 'Ei, gekocht',
    base_unit: 'g',
    n: [155, 13, 1.1, 1.1, 11, 3.3, 0, 0.31],
    servings: [{ label: '1 Stück (M)', grams: 58 }],
    allergens: ['eier'],
  },
  {
    source_id: 'e2e-roggenbrot',
    name_de: 'Roggenbrot',
    base_unit: 'g',
    n: [259, 8.5, 48, 3.9, 3.3, 0.6, 5.8, 1.5],
    servings: [{ label: '1 Scheibe', grams: 45 }],
    allergens: ['gluten'],
    diet_flags: ['vegan'],
  },
  {
    source_id: 'e2e-vollkornbrot',
    name_de: 'Vollkornbrot',
    base_unit: 'g',
    n: [247, 13, 41, 6, 3.4, 0.7, 7, 1.2],
    servings: [{ label: '1 Scheibe', grams: 50 }],
    allergens: ['gluten'],
    diet_flags: ['vegan'],
  },
  {
    source_id: 'e2e-haferflocken',
    name_de: 'Haferflocken',
    base_unit: 'g',
    n: [372, 13.5, 58.7, 0.7, 7, 1.3, 10, 0.02],
    servings: [{ label: '1 EL', grams: 10 }],
    allergens: ['gluten'],
    diet_flags: ['vegan'],
  },
  {
    source_id: 'e2e-milch',
    name_de: 'Milch 1,5 %',
    base_unit: 'ml',
    n: [47, 3.4, 4.8, 4.8, 1.5, 1, 0, 0.13],
    servings: [{ label: '1 Glas', grams: 200 }],
    allergens: ['milch'],
  },
  {
    source_id: 'e2e-joghurt',
    name_de: 'Naturjoghurt 3,5 %',
    base_unit: 'g',
    n: [61, 3.5, 4.7, 4.7, 3.3, 2.1, 0, 0.13],
    servings: [{ label: '1 Becher', grams: 150 }],
    allergens: ['milch'],
    diet_flags: ['glutenfrei'],
  },
  {
    source_id: 'e2e-magerquark',
    name_de: 'Magerquark',
    base_unit: 'g',
    n: [67, 12, 4, 4, 0.2, 0.1, 0, 0.1],
    servings: [{ label: '1 Packung', grams: 250 }],
    allergens: ['milch'],
    diet_flags: ['glutenfrei'],
  },
  {
    source_id: 'e2e-gouda',
    name_de: 'Gouda',
    base_unit: 'g',
    n: [356, 25, 0, 0, 27, 18, 0, 2],
    servings: [{ label: '1 Scheibe', grams: 25 }],
    allergens: ['milch'],
    diet_flags: ['glutenfrei'],
  },
  {
    source_id: 'e2e-reis',
    name_de: 'Reis, gekocht',
    base_unit: 'g',
    n: [130, 2.7, 28, 0.1, 0.3, 0.1, 0.4, 0],
    diet_flags: ['vegan', 'glutenfrei', 'laktosefrei'],
  },
  {
    source_id: 'e2e-nudeln',
    name_de: 'Nudeln, gekocht',
    base_unit: 'g',
    n: [158, 5.8, 31, 0.6, 0.9, 0.2, 1.8, 0],
    allergens: ['gluten'],
    diet_flags: ['vegan'],
  },
  {
    source_id: 'e2e-kartoffel',
    name_de: 'Kartoffeln, gekocht',
    base_unit: 'g',
    n: [86, 1.7, 20, 0.9, 0.1, 0, 1.8, 0.01],
    servings: [{ label: '1 Stück', grams: 90 }],
    diet_flags: ['vegan', 'glutenfrei', 'laktosefrei'],
  },
  {
    source_id: 'e2e-haehnchen',
    name_de: 'Hähnchenbrust',
    base_unit: 'g',
    n: [165, 31, 0, 0, 3.6, 1, 0, 0.18],
    diet_flags: ['glutenfrei', 'laktosefrei'],
  },
  {
    source_id: 'e2e-lachs',
    name_de: 'Lachs',
    base_unit: 'g',
    n: [208, 20, 0, 0, 13, 3.1, 0, 0.15],
    allergens: ['fisch'],
    diet_flags: ['glutenfrei', 'laktosefrei'],
  },
  {
    source_id: 'e2e-brokkoli',
    name_de: 'Brokkoli',
    base_unit: 'g',
    n: [34, 2.8, 7, 1.7, 0.4, 0, 2.6, 0.08],
    diet_flags: ['vegan', 'glutenfrei', 'laktosefrei'],
  },
  {
    source_id: 'e2e-tomate',
    name_de: 'Tomate',
    base_unit: 'g',
    n: [18, 0.9, 3.9, 2.6, 0.2, 0, 1.2, 0.01],
    servings: [{ label: '1 Stück', grams: 120 }],
    diet_flags: ['vegan', 'glutenfrei', 'laktosefrei'],
  },
  {
    source_id: 'e2e-walnuss',
    name_de: 'Walnüsse',
    base_unit: 'g',
    n: [654, 15, 14, 2.6, 65, 6.1, 6.7, 0],
    servings: [{ label: '1 Handvoll', grams: 30 }],
    allergens: ['schalenfruechte'],
    diet_flags: ['vegan', 'glutenfrei'],
  },
  {
    source_id: 'e2e-olivenoel',
    name_de: 'Olivenöl',
    base_unit: 'ml',
    n: [884, 0, 0, 0, 100, 14, 0, 0],
    servings: [{ label: '1 EL', grams: 10 }],
    diet_flags: ['vegan', 'glutenfrei', 'laktosefrei'],
  },
  {
    source_id: '4000417025005',
    source: 'off',
    barcode: '4000417025005',
    brand: 'Testmarke',
    name_de: 'Vollmilch Schokolade',
    base_unit: 'g',
    n: [535, 6.3, 57, 56, 31, 19, 1.8, 0.24],
    servings: [{ label: '1 Riegel', grams: 25 }],
    allergens: ['milch', 'soja'],
  },
];

function fold(text: string): string {
  return text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss');
}

function nutrients(n: SeedFood['n']): NutrientSet {
  const [kcal, protein_g, carbs_g, sugar_g, fat_g, sat_fat_g, fibre_g, salt_g] = n;
  return completeEnergy({
    kcal,
    kj: 0,
    protein_g,
    carbs_g,
    sugar_g,
    fat_g,
    sat_fat_g,
    fibre_g,
    salt_g,
  });
}

export type SeededFood = { id: string; source_id: string; name_de: string };

/**
 * Seeds the 20 test foods into the global catalog (owner empty). Idempotent: existing foods
 * (same source + source_id) are reused. Returns them keyed by source_id.
 */
export async function seedFoods(): Promise<Record<string, SeededFood>> {
  const token = await superuserToken();
  const result: Record<string, SeededFood> = {};
  for (const food of TEST_FOODS) {
    const source = food.source ?? 'usda';
    const filter = encodeURIComponent(`source = "${source}" && source_id = "${food.source_id}"`);
    const existing = await api<ListResult<SeededFood>>(
      `/api/collections/foods/records?filter=${filter}&perPage=1`,
      { token },
    );
    const found = existing.body.items?.[0];
    if (found) {
      result[food.source_id] = found;
      continue;
    }
    const created = await api<SeededFood>('/api/collections/foods/records', {
      token,
      body: {
        owner: '',
        modified_at: Date.now(),
        deleted: false,
        source,
        source_id: food.source_id,
        barcode: food.barcode ?? '',
        name_de: food.name_de,
        brand: food.brand ?? '',
        base_unit: food.base_unit,
        nutrients_per_100: nutrients(food.n),
        servings: food.servings ?? [],
        allergens: food.allergens ?? [],
        diet_flags: food.diet_flags ?? [],
        image_url: '',
        verified: true,
        search_text: fold(`${food.name_de} ${food.brand ?? ''}`.trim()),
      },
    });
    if (created.status !== 200) {
      throw new Error(`seedFoods failed for ${food.name_de}: ${JSON.stringify(created.body)}`);
    }
    result[food.source_id] = created.body;
  }
  return result;
}
