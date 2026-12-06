// T12 nutrition extras: water, flags, micronutrients, food-quality feedback.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WATER_GOAL_ML,
  isValidWaterAmount,
  isValidWaterGoal,
  waterGoalMl,
  waterProgress,
  waterTotalMl,
} from './water';
import {
  combinedFoodFlags,
  flagConflicts,
  foodFlags,
  normalizeDietPrefs,
  normalizeFoodFlags,
} from './flags';
import { mainMicros, microRows, parseMicroKey, weeklyMicros } from './micros';
import { dayQuality, isVegOrFruit, periodQuality, rateQuality } from './quality';
import { emptyNutrients } from './nutrition';
import { profileSchema } from './schemas';
import type { NutrientSet } from './types';

const n = (patch: Partial<NutrientSet>): NutrientSet => ({ ...emptyNutrients(), ...patch });

describe('water', () => {
  it('defaults the goal to 2 l', () => {
    expect(waterGoalMl(undefined)).toBe(2000);
    expect(waterGoalMl({ water_goal_ml: 0 })).toBe(DEFAULT_WATER_GOAL_ML);
    expect(waterGoalMl({ water_goal_ml: 2500 })).toBe(2500);
  });

  it('sums entries and ignores deleted ones', () => {
    const entries = [{ ml: 250 }, { ml: 500 }, { ml: 300, deleted: true }];
    expect(waterTotalMl(entries)).toBe(750);
    expect(waterProgress(entries, 1000)).toEqual({
      totalMl: 750,
      goalMl: 1000,
      ratio: 0.75,
      remainingMl: 250,
      reached: false,
    });
    expect(waterProgress([{ ml: 2100 }], 2000)).toMatchObject({ reached: true, remainingMl: 0 });
    expect(waterProgress([], 0).goalMl).toBe(2000);
  });

  it('validates amounts and goals', () => {
    expect(isValidWaterAmount(250)).toBe(true);
    expect(isValidWaterAmount(0)).toBe(false);
    expect(isValidWaterAmount(6000)).toBe(false);
    expect(isValidWaterGoal(2000)).toBe(true);
    expect(isValidWaterGoal(100)).toBe(false);
    expect(isValidWaterGoal(Number.NaN)).toBe(false);
  });

  it('profile schema defaults the new fields for older records', () => {
    const parsed = profileSchema.parse({
      id: 'abcdefghijklmno',
      owner: 'abcdefghijklmnp',
      modified_at: 1,
      deleted: false,
      birth_year: 0,
      sex: '',
      height_cm: 0,
      activity: '',
      goal: '',
      pace_kg_week: 0,
      show_calories: true,
      no_numbers: false,
      activity_adjust: '',
      macro_mode: '',
      sources: null,
      onboarded: true,
    });
    expect(parsed.water_goal_ml).toBe(0);
    expect(parsed.diet_prefs).toBeNull();
  });
});

describe('flags', () => {
  const milk = { allergens: ['milch'], diet_flags: [] };
  const lactoseFreeMilk = { allergens: ['milch'], diet_flags: ['laktosefrei'] };
  const bread = { allergens: ['gluten'], diet_flags: ['vegan'] };
  const unknown = { allergens: null, diet_flags: null };

  it('reports diet conflicts only when proven by the data', () => {
    expect(flagConflicts(milk, ['vegan'])).toEqual([
      { kind: 'diet', pref: 'vegan', allergens: ['milch'] },
    ]);
    expect(flagConflicts(milk, ['laktosefrei'])).toHaveLength(1);
    expect(flagConflicts(lactoseFreeMilk, ['laktosefrei'])).toEqual([]);
    expect(flagConflicts(milk, ['vegetarisch'])).toEqual([]);
    expect(flagConflicts(bread, ['vegan', 'glutenfrei'])).toEqual([
      { kind: 'diet', pref: 'glutenfrei', allergens: ['gluten'] },
    ]);
    expect(flagConflicts(unknown, ['vegan', 'glutenfrei'])).toEqual([]);
    expect(flagConflicts({ allergens: ['fisch'] }, ['vegetarisch'])).toHaveLength(1);
  });

  it('reports avoided allergens', () => {
    expect(flagConflicts({ allergens: ['erdnuesse', 'soja'] }, ['erdnuesse'])).toEqual([
      { kind: 'allergen', allergen: 'erdnuesse' },
    ]);
    expect(flagConflicts(milk, [])).toEqual([]);
    expect(flagConflicts(milk, null)).toEqual([]);
  });

  it('normalises preferences and lists flags in order', () => {
    expect(normalizeDietPrefs(['senf', 'vegan', 'x', 'vegan', 'glutenfrei'])).toEqual([
      'vegan',
      'glutenfrei',
      'senf',
    ]);
    expect(
      foodFlags({ allergens: ['milch', 'gluten', 'foo'], diet_flags: ['bio', 'vegan'] }),
    ).toEqual({ allergens: ['gluten', 'milch'], diet: ['vegan', 'bio'] });
  });

  it('normalises user-entered food flags, empty = unknown', () => {
    expect(normalizeFoodFlags({ allergens: ['milch', 'x', 'eier'], diet_flags: ['bio'] })).toEqual({
      allergens: ['eier', 'milch'],
      diet_flags: ['bio'],
    });
    expect(normalizeFoodFlags({ allergens: [], diet_flags: ['keto'] })).toEqual({
      allergens: null,
      diet_flags: null,
    });
  });

  it('combines ingredient flags for recipes', () => {
    const oats = { allergens: ['gluten'], diet_flags: ['vegan'] };
    const tofu = { allergens: ['soja'], diet_flags: ['vegan', 'glutenfrei'] };
    const cheese = { allergens: ['milch'], diet_flags: ['vegetarisch'] };
    const unknown = { allergens: null, diet_flags: null };
    expect(combinedFoodFlags([oats, tofu])).toEqual({
      allergens: ['gluten', 'soja'],
      diet_flags: ['vegan'],
    });
    // vegan implies vegetarian, so tofu + cheese is still vegetarian
    expect(combinedFoodFlags([tofu, cheese])).toEqual({
      allergens: ['soja', 'milch'],
      diet_flags: ['vegetarisch'],
    });
    // unknown ingredients add no allergens and block every diet claim
    expect(combinedFoodFlags([tofu, unknown])).toEqual({ allergens: ['soja'], diet_flags: null });
    expect(combinedFoodFlags([])).toEqual({ allergens: null, diet_flags: null });
    // a recipe with a milk ingredient conflicts with "vegan"
    expect(flagConflicts(combinedFoodFlags([tofu, cheese]), ['vegan'])).toEqual([
      { kind: 'diet', pref: 'vegan', allergens: ['milch'] },
    ]);
    expect(flagConflicts(combinedFoodFlags([oats, tofu]), ['laktosefrei'])).toEqual([]);
  });
});

describe('micros', () => {
  it('rates the four main micronutrients', () => {
    const rows = mainMicros(n({ fibre_g: 24, sugar_g: 60, sat_fat_g: 10, salt_g: 6 }), 25);
    expect(rows.map((r) => [r.key, r.reference, r.ok])).toEqual([
      ['fibre_g', 25, false],
      ['sugar_g', 50, false],
      ['sat_fat_g', 20, true],
      ['salt_g', 6, true],
    ]);
    expect(mainMicros(n({ fibre_g: 30 }))[0]).toMatchObject({ reference: 30, ok: true, ratio: 1 });
  });

  it('parses micro keys and orders vitamins/minerals', () => {
    expect(parseMicroKey('vitamin_b12_ug')).toEqual({ name: 'vitamin_b12', unit: 'µg' });
    expect(parseMicroKey('iron_mg')).toEqual({ name: 'iron', unit: 'mg' });
    expect(parseMicroKey('weird')).toBeNull();
    expect(
      microRows({ iron_mg: 2, vitamin_c_mg: 10, zz_new_mg: 1, aa_new_g: 1, zero_mg: 0 }).map(
        (r) => r.key,
      ),
    ).toEqual(['vitamin_c_mg', 'iron_mg', 'aa_new_g', 'zz_new_mg']);
    expect(microRows({ iron_mg: 1, vitamin_k_ug: 2, vitamin_e_mg: 1 }).map((r) => r.key)).toEqual([
      'vitamin_e_mg',
      'vitamin_k_ug',
      'iron_mg',
    ]);
    expect(microRows(undefined)).toEqual([]);
  });

  it('averages a week over logged days', () => {
    const week = '2026-11-30';
    const entries = [
      { date: '2026-11-30', nutrients: n({ fibre_g: 20, micros: { vitamin_c_mg: 40 } }) },
      { date: '2026-11-30', nutrients: n({ fibre_g: 10 }) },
      { date: '2026-12-02', nutrients: n({ fibre_g: 30, micros: { vitamin_c_mg: 20 } }) },
      { date: '2026-12-02', nutrients: n({ fibre_g: 100 }), deleted: true },
      { date: '2026-12-07', nutrients: n({ fibre_g: 100 }) },
    ];
    const result = weeklyMicros(entries, week);
    expect(result.loggedDays).toBe(2);
    expect(result.average?.fibre_g).toBe(30);
    expect(result.average?.micros?.vitamin_c_mg).toBe(30);
    expect(weeklyMicros([], week)).toEqual({ loggedDays: 0, average: null });
  });
});

describe('quality', () => {
  it('detects vegetables and fruit by name', () => {
    expect(isVegOrFruit('Brokkoli, gekocht')).toBe(true);
    expect(isVegOrFruit('Apfel')).toBe(true);
    expect(isVegOrFruit('Gemischter Salat')).toBe(true);
    expect(isVegOrFruit('Apfelsaft')).toBe(false);
    expect(isVegOrFruit('Zwiebelkuchen')).toBe(false);
    expect(isVegOrFruit('Magerquark')).toBe(false);
  });

  it('rates days with simple rules', () => {
    const good = rateQuality(
      n({ kcal: 2000, protein_g: 110, fibre_g: 30, sugar_g: 30, salt_g: 5 }),
      4,
      { protein_g: 120, fibre_g: 30 },
    );
    expect(good.every((i) => i.level === 'good')).toBe(true);
    const bad = rateQuality(
      n({ kcal: 2000, protein_g: 20, fibre_g: 5, sugar_g: 120, salt_g: 12 }),
      0,
    );
    expect(bad.map((i) => i.level)).toEqual([
      'improve',
      'improve',
      'improve',
      'improve',
      'improve',
    ]);
    const ok = rateQuality(
      n({ kcal: 1000, protein_g: 35, fibre_g: 18, sugar_g: 60, salt_g: 7 }),
      1,
    );
    expect(ok.map((i) => i.level)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
  });

  it('rates entries of a day and of a period', () => {
    expect(dayQuality([])).toEqual([]);
    const day = dayQuality([
      { name: 'Apfel', nutrients: n({ kcal: 100, fibre_g: 4 }) },
      { name: 'Cola', nutrients: n({ kcal: 400, sugar_g: 100 }) },
      { name: 'Banane', nutrients: n({}), deleted: true },
    ]);
    expect(day.find((i) => i.kind === 'veg')?.level).toBe('ok');
    expect(day.find((i) => i.kind === 'sugar')?.level).toBe('improve');

    const week = periodQuality([
      { date: '2026-12-01', name: 'Cola', nutrients: n({ sugar_g: 60 }) },
      { date: '2026-12-02', name: 'Wasser', nutrients: n({ sugar_g: 0 }) },
    ]);
    // 30 g sugar per day on average → good
    expect(week.find((i) => i.kind === 'sugar')?.level).toBe('good');
    expect(periodQuality([])).toEqual([]);
  });
});
