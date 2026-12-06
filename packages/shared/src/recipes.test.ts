import { describe, expect, it } from 'vitest';
import { emptyNutrients } from './nutrition';
import {
  customFoodDraftFromFood,
  customFoodDraftFromLabel,
  customFoodFields,
  customFoodNutrients,
  emptyCustomFoodDraft,
  entriesFromTemplate,
  recipeItemFromFood,
  recipePerServing,
  recipePortionEntry,
  recipeTotalGrams,
  recipeTotals,
  templateItemsFromEntries,
  templateTotals,
  validateCustomFood,
  validateRecipe,
  type CustomFoodDraft,
  type LogTarget,
} from './recipes';
import { isValidGtin } from './gtin';
import type { RecipeItem } from './schemas';
import type { NutrientSet } from './types';

const n = (kcal: number, protein = 0, carbs = 0, fat = 0): NutrientSet => ({
  ...emptyNutrients(),
  kcal,
  kj: kcal * 4.184,
  protein_g: protein,
  carbs_g: carbs,
  fat_g: fat,
});

const oats: RecipeItem = {
  food_id: 'oats',
  name: 'Haferflocken',
  grams: 100,
  nutrients_per_100: n(372, 13.5, 58.7, 7),
};
const milk: RecipeItem = {
  food_id: 'milk',
  name: 'Milch',
  grams: 300,
  nutrients_per_100: n(47, 3.4, 4.8, 1.5),
};
const banana: RecipeItem = {
  food_id: 'banana',
  name: 'Banane',
  grams: 120,
  nutrients_per_100: n(89, 1.1, 23, 0.3),
};
const items = [oats, milk, banana];

const target: LogTarget = { date: '2026-12-06', logged_at: 1_000 };

describe('recipes', () => {
  it('sums totals and divides by yield', () => {
    expect(recipeTotalGrams(items)).toBe(520);
    expect(recipeTotals(items).kcal).toBeCloseTo(372 + 141 + 106.8, 6);
    const perServing = recipePerServing(items, 2);
    expect(perServing.kcal).toBeCloseTo(309.9, 6);
    expect(perServing.protein_g).toBeCloseTo((13.5 + 10.2 + 1.32) / 2, 6);
  });

  it('returns empty nutrients for a recipe without ingredients', () => {
    expect(recipePerServing([], 4)).toEqual(emptyNutrients());
  });

  it('builds a log entry for portions of a recipe', () => {
    const recipe = {
      id: 'rec1',
      name: 'Porridge',
      yield_servings: 2,
      items,
      nutrients_per_serving: null,
    };
    const one = recipePortionEntry(recipe, 1, target);
    expect(one).toMatchObject({
      recipe: 'rec1',
      food: '',
      name: 'Porridge',
      quantity: 1,
      unit: 'serving',
      grams: 260,
      input_method: 'recipe',
      date: '2026-12-06',
      logged_at: 1_000,
    });
    expect(one.nutrients.kcal).toBeCloseTo(309.9, 6);
    const half = recipePortionEntry(recipe, 0.5, target);
    expect(half.grams).toBe(130);
    expect(half.nutrients.kcal).toBeCloseTo(154.95, 6);
    expect(() => recipePortionEntry(recipe, 0, target)).toThrow(RangeError);
  });

  it('falls back to the stored per-serving nutrients when the recipe has no items', () => {
    const recipe = {
      id: 'r',
      name: 'Import',
      yield_servings: 4,
      items: [],
      nutrients_per_serving: n(250),
    };
    expect(recipePortionEntry(recipe, 2, target).nutrients.kcal).toBe(500);
  });

  it('validates recipe drafts', () => {
    expect(validateRecipe({ name: ' ', yield_servings: 0, items: [] })).toEqual([
      'name',
      'yield',
      'items',
    ]);
    expect(validateRecipe({ name: 'A', yield_servings: null, items: [{ grams: null }] })).toEqual([
      'yield',
      'grams',
    ]);
    expect(validateRecipe({ name: 'A', yield_servings: 2, items: [{ grams: 10 }] })).toEqual([]);
  });

  it('snapshots food nutrients into ingredients', () => {
    const food = { id: 'f1', name_de: 'Skyr', brand: 'Arla', nutrients_per_100: n(63) };
    expect(recipeItemFromFood(food, 150)).toEqual({
      food_id: 'f1',
      name: 'Skyr (Arla)',
      grams: 150,
      nutrients_per_100: food.nutrients_per_100,
    });
    expect(recipeItemFromFood({ ...food, brand: '' }, 10).name).toBe('Skyr');
  });

  it('snapshots allergen and diet flags into ingredients (NUT-7)', () => {
    const food = { id: 'f1', name_de: 'Skyr', brand: '', nutrients_per_100: n(63) };
    const item = recipeItemFromFood(
      { ...food, allergens: ['milch'], diet_flags: ['vegetarisch'] },
      150,
    );
    expect(item).toMatchObject({ allergens: ['milch'], diet_flags: ['vegetarisch'] });
    const unknown = recipeItemFromFood({ ...food, allergens: null, diet_flags: null }, 150);
    expect(unknown).not.toHaveProperty('allergens');
    expect(unknown).not.toHaveProperty('diet_flags');
  });
});

describe('templates (Vorlagen)', () => {
  const entries = [
    {
      food: 'apfel',
      recipe: '',
      name: 'Apfel',
      quantity: 1,
      unit: 'piece' as const,
      grams: 180,
      nutrients: n(93.6),
    },
    {
      food: '',
      recipe: 'rec1',
      name: 'Porridge',
      quantity: 1,
      unit: 'serving' as const,
      grams: 260,
      nutrients: n(309.9),
    },
    {
      food: '',
      recipe: '',
      name: 'Leer',
      quantity: 0,
      unit: 'g' as const,
      grams: 0,
      nutrients: n(0),
    },
  ];

  it('creates items from entries and skips zero quantities', () => {
    const tplItems = templateItemsFromEntries(entries);
    expect(tplItems).toHaveLength(2);
    expect(tplItems[0]).toEqual({
      food_id: 'apfel',
      name: 'Apfel',
      quantity: 1,
      unit: 'piece',
      grams: 180,
      nutrients: entries[0]!.nutrients,
    });
    expect(templateTotals(tplItems).kcal).toBeCloseTo(403.5, 6);
  });

  it('turns a template into log entries at the target date and time', () => {
    const tpl = { items: templateItemsFromEntries(entries) };
    const logged = entriesFromTemplate(tpl, { date: '2026-12-07', logged_at: 5 });
    expect(logged).toHaveLength(2);
    expect(logged.every((e) => e.input_method === 'template' && e.date === '2026-12-07')).toBe(
      true,
    );
    expect(logged.map((e) => e.logged_at)).toEqual([5, 5]);
    expect(logged[0]).not.toHaveProperty('meal');
    expect(logged[0]).toMatchObject({
      food: 'apfel',
      recipe: '',
      quantity: 1,
      unit: 'piece',
      grams: 180,
    });
    expect(logged[1]!.nutrients.kcal).toBe(309.9);
  });
});

describe('custom foods', () => {
  const valid = (): CustomFoodDraft => {
    const d = emptyCustomFoodDraft();
    d.name_de = 'Apfelmus';
    d.nutrients = {
      ...d.nutrients,
      kcal: 80,
      protein_g: 0.3,
      carbs_g: 18,
      sugar_g: 16,
      fat_g: 0.1,
    };
    return d;
  };

  it('accepts a plausible draft', () => {
    expect(validateCustomFood(valid(), isValidGtin)).toEqual([]);
  });

  it('reports missing name, energy and implausible values', () => {
    const d = emptyCustomFoodDraft();
    d.nutrients.protein_g = 60;
    d.nutrients.carbs_g = 50;
    d.nutrients.sugar_g = 55;
    d.barcode = '4006381333932';
    d.servings = [{ label: '', grams: null }];
    expect(validateCustomFood(d, isValidGtin)).toEqual([
      'name',
      'energy',
      'macros',
      'subtotal',
      'barcode',
      'serving_label',
      'serving_grams',
    ]);
  });

  it('allows zero-energy foods without macros', () => {
    const d = emptyCustomFoodDraft();
    d.name_de = 'Mineralwasser';
    d.nutrients.kcal = 0;
    expect(validateCustomFood(d, isValidGtin)).toEqual([]);
  });

  it('derives kJ from kcal and builds record fields', () => {
    const d = valid();
    d.brand = ' Oma ';
    d.servings = [{ label: ' 1 Glas ', grams: 200 }];
    expect(customFoodNutrients(d).kj).toBeCloseTo(80 * 4.184, 6);
    const fields = customFoodFields(d, '4006381333931');
    expect(fields).toMatchObject({
      source: 'user',
      name_de: 'Apfelmus',
      brand: 'Oma',
      barcode: '4006381333931',
      base_unit: 'g',
      servings: [{ label: '1 Glas', grams: 200 }],
      verified: false,
    });
    expect(fields.nutrients_per_100.fibre_g).toBe(0);
    // nothing ticked = unknown, never a conflict
    expect(fields.allergens).toBeNull();
    expect(fields.diet_flags).toBeNull();
  });

  it('stores the allergens and diet flags the user ticked (NUT-7)', () => {
    const d = valid();
    d.allergens = ['milch', 'gluten', 'unbekannt'];
    d.diet_flags = ['bio', 'vegetarisch'];
    const fields = customFoodFields(d);
    expect(fields.allergens).toEqual(['gluten', 'milch']);
    expect(fields.diet_flags).toEqual(['vegetarisch', 'bio']);
  });

  it('prefills from an AI label result', () => {
    const draft = customFoodDraftFromLabel(
      {
        name_de: 'Proteinriegel',
        brand: 'Fit',
        base_unit: 'g',
        nutrients_per_100: { ...emptyNutrients(), kj: 1674, protein_g: 30, carbs_g: 40, fat_g: 15 },
        servings: [{ label: '1 Riegel', grams: 45 }],
      },
      { barcode: '4006381333931' },
    );
    expect(draft.name_de).toBe('Proteinriegel');
    expect(draft.barcode).toBe('4006381333931');
    expect(draft.nutrients.kcal).toBeCloseTo(400, 0);
    expect(draft.servings).toEqual([{ label: '1 Riegel', grams: 45 }]);
    expect(draft.allergens).toEqual([]);
    expect(draft.diet_flags).toEqual([]);
    const flagged = customFoodDraftFromLabel({
      base_unit: 'g',
      nutrients_per_100: { ...emptyNutrients(), kcal: 535 },
      allergens: ['soja', 'milch', 'x'],
      diet_flags: ['bio'],
    });
    expect(flagged.allergens).toEqual(['soja', 'milch']);
    expect(flagged.diet_flags).toEqual(['bio']);
    const unknown = customFoodDraftFromLabel({
      base_unit: 'ml',
      nutrients_per_100: emptyNutrients(),
    });
    expect(unknown.name_de).toBe('');
    expect(unknown.base_unit).toBe('ml');
    expect(unknown.nutrients.kcal).toBeNull();
  });

  it('round-trips an existing food into a draft', () => {
    const fields = customFoodFields({
      ...valid(),
      allergens: ['eier'],
      diet_flags: ['vegetarisch'],
    });
    const draft = customFoodDraftFromFood({
      id: 'f',
      owner: 'u',
      modified_at: 1,
      deleted: false,
      ...fields,
    });
    expect(draft.name_de).toBe('Apfelmus');
    expect(draft.nutrients.kcal).toBe(80);
    expect(draft.allergens).toEqual(['eier']);
    expect(draft.diet_flags).toEqual(['vegetarisch']);
  });
});
