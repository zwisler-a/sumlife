import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  collectionSchemas,
  foodSchema,
  logEntrySchema,
  profileSchema,
  recordIdSchema,
  targetSchema,
  type LogEntryRecord,
  type nutrientSetSchema,
} from './schemas';
import type { z } from 'zod';
import {
  aiLabelResultSchema,
  aiMealResultSchema,
  apiPaths,
  registerRequestSchema,
  shareLinkCreateRequestSchema,
} from './api';
import { ALL_COLLECTIONS, SYNCED_COLLECTIONS, type NutrientSet } from './types';
import { emptyNutrients } from './nutrition';

const base = { id: 'abcdefghij12345', owner: 'user00000000001', modified_at: 1, deleted: false };

describe('schemas', () => {
  it('has a schema for every collection', () => {
    expect(Object.keys(collectionSchemas).sort()).toEqual([...ALL_COLLECTIONS].sort());
    for (const c of SYNCED_COLLECTIONS) expect(ALL_COLLECTIONS).toContain(c);
  });

  it('infers NutrientSet', () => {
    expectTypeOf<z.infer<typeof nutrientSetSchema>>().toEqualTypeOf<NutrientSet>();
  });

  it('validates record ids in PocketBase format', () => {
    expect(recordIdSchema.safeParse('abcdefghij12345').success).toBe(true);
    expect(recordIdSchema.safeParse('ABCDEFGHIJ12345').success).toBe(false);
    expect(recordIdSchema.safeParse('short').success).toBe(false);
  });

  it('accepts a valid log entry and rejects bad dates/meals', () => {
    const entry: LogEntryRecord = {
      ...base,
      date: '2026-12-06',
      meal: 'breakfast',
      logged_at: Date.now(),
      food: '',
      recipe: '',
      name: 'Apfel',
      quantity: 150,
      unit: 'g',
      grams: 150,
      nutrients: emptyNutrients(),
      input_method: 'search',
    };
    expect(logEntrySchema.parse(entry)).toEqual(entry);
    expect(logEntrySchema.safeParse({ ...entry, date: '06.12.2026' }).success).toBe(false);
    expect(logEntrySchema.safeParse({ ...entry, meal: 'brunch' }).success).toBe(false);
    expect(logEntrySchema.safeParse({ ...entry, nutrients: { kcal: -1 } }).success).toBe(false);
  });

  it('accepts a global catalog food (empty owner)', () => {
    const food = {
      id: 'food00000000001',
      owner: '',
      modified_at: 0,
      deleted: false,
      source: 'usda',
      source_id: '171688',
      barcode: '',
      name_de: 'Apfel',
      brand: '',
      base_unit: 'g',
      nutrients_per_100: emptyNutrients(),
      servings: [{ label: '1 Stück', grams: 180 }],
      allergens: null,
      diet_flags: ['vegan'],
      image_url: '',
      verified: true,
      search_text: 'apfel',
    };
    expect(foodSchema.safeParse(food).success).toBe(true);
  });

  it('accepts an empty profile as PocketBase returns it', () => {
    const profile = {
      ...base,
      birth_year: 0,
      sex: '',
      height_cm: 0,
      activity: '',
      goal: '',
      pace_kg_week: 0,
      show_calories: false,
      no_numbers: false,
      activity_adjust: '',
      macro_mode: '',
      sources: null,
      onboarded: false,
    };
    expect(profileSchema.safeParse(profile).success).toBe(true);
  });

  it('validates targets day type', () => {
    const t = {
      ...base,
      valid_from: '2026-12-06',
      kcal: 2000,
      protein_g: 120,
      carbs_g: 220,
      fat_g: 67,
      fibre_g: 30,
      day_type: 'all',
    };
    expect(targetSchema.safeParse(t).success).toBe(true);
    expect(targetSchema.safeParse({ ...t, day_type: 'cheat' }).success).toBe(false);
  });
});

describe('api contracts', () => {
  it('validates AI results', () => {
    const meal = {
      items: [
        {
          name_de: 'Spaghetti',
          grams: 250,
          confidence: 'high',
          nutrients_per_100: emptyNutrients(),
        },
      ],
    };
    expect(aiMealResultSchema.safeParse(meal).success).toBe(true);
    expect(
      aiMealResultSchema.safeParse({ items: [{ ...meal.items[0], confidence: 'sure' }] }).success,
    ).toBe(false);
    expect(
      aiLabelResultSchema.safeParse({ base_unit: 'ml', nutrients_per_100: emptyNutrients() })
        .success,
    ).toBe(true);
  });
  it('validates register and share requests', () => {
    expect(
      registerRequestSchema.safeParse({ email: 'a@b.de', password: 'short', name: 'A' }).success,
    ).toBe(false);
    expect(
      shareLinkCreateRequestSchema.safeParse({
        from_date: '2026-12-01',
        to_date: '2026-12-07',
        days_valid: 7,
      }).success,
    ).toBe(true);
  });
  it('builds encoded paths', () => {
    expect(apiPaths.offBarcode('4000417025005')).toBe('/off/barcode/4000417025005');
    expect(apiPaths.share('a/b')).toBe('/share/a%2Fb');
  });
});
