import { describe, expect, it } from 'vitest';
import { emptyNutrients } from './nutrition';
import {
  customFoodDraftFromFood,
  customFoodDraftFromLabel,
  customFoodFields,
  customFoodNutrients,
  emptyCustomFoodDraft,
  entriesFromTemplate,
  portionEntry,
  templateItemsFromEntries,
  templateTotals,
  validateCustomFood,
  type CustomFoodDraft,
} from './templates';
import { isValidGtin } from './gtin';
import type { NutrientSet } from './types';

const n = (kcal: number, protein = 0, carbs = 0, fat = 0): NutrientSet => ({
  ...emptyNutrients(),
  kcal,
  kj: kcal * 4.184,
  protein_g: protein,
  carbs_g: carbs,
  fat_g: fat,
});

describe('portions', () => {
  const target = { date: '2026-12-06', logged_at: 1_000 };
  const dish = {
    name: ' Linsen-Curry ',
    nutrients_per_serving: n(420, 20),
    grams_per_serving: 300,
  };

  it('logs servings of a dish with per-serving nutrients', () => {
    const entry = portionEntry(dish, 1.5, target);
    expect(entry).toMatchObject({
      date: '2026-12-06',
      logged_at: 1_000,
      food: '',
      name: 'Linsen-Curry',
      quantity: 1.5,
      unit: 'serving',
      grams: 450,
      input_method: 'recipe',
    });
    expect(entry.nutrients.kcal).toBeCloseTo(630, 6);
    expect(entry.nutrients.protein_g).toBeCloseTo(30, 6);
    expect(entry).not.toHaveProperty('recipe');
  });

  it('handles an unknown serving weight, another input method and invalid amounts', () => {
    const { grams_per_serving: _omit, ...noWeight } = dish;
    expect(portionEntry(noWeight, 2, target, 'text')).toMatchObject({
      grams: 0,
      input_method: 'text',
    });
    expect(() => portionEntry(dish, 0, target)).toThrow(RangeError);
    expect(() => portionEntry(dish, Number.NaN, target)).toThrow(RangeError);
  });
});

describe('templates (Vorlagen)', () => {
  const entries = [
    {
      food: 'apfel',
      name: 'Apfel',
      quantity: 1,
      unit: 'piece' as const,
      grams: 180,
      nutrients: n(93.6),
    },
    {
      // e.g. an entry once logged from a recipe: no food link, nutrients stored on the entry
      food: '',
      name: 'Porridge',
      quantity: 1,
      unit: 'serving' as const,
      grams: 260,
      nutrients: n(309.9),
    },
    {
      food: '',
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
