import {
  ALLERGEN_KEYS,
  DIET_FLAG_KEYS,
  aiLabelResultSchema,
  aiFoodsResultSchema,
} from '@sumlife/shared';
import { describe, expect, it } from 'vitest';
import { gemini } from './gemini-lib';

const nutrients = {
  kcal: 155,
  protein_g: 13,
  carbs_g: 1.1,
  sugar_g: 1.1,
  fat_g: 11,
  sat_fat_g: 3.3,
  fibre_g: 0,
  salt_g: 0.31,
};
const item = (over: Record<string, unknown> = {}) => ({
  name_de: 'Ei, gekocht',
  grams: 58,
  confidence: 'high',
  nutrients_per_100: nutrients,
  ...over,
});

describe('normalizeNutrients', () => {
  it('derives kJ from kcal and rounds', () => {
    const r = gemini.normalizeNutrients({ ...nutrients, kcal: 155.4, protein_g: 13.04 });
    expect(r).toEqual({
      ok: true,
      value: { ...nutrients, kcal: 155, kj: 650, protein_g: 13 },
    });
  });

  it('derives kcal from kJ when only kJ is given (labels)', () => {
    const r = gemini.normalizeNutrients({ ...nutrients, kcal: undefined, kj: 2238 });
    expect(r.ok && r.value.kcal).toBe(535);
    expect(r.ok && r.value.kj).toBe(2238);
  });

  it('computes energy from macros when both energy values are missing', () => {
    const r = gemini.normalizeNutrients({ ...nutrients, kcal: 0 });
    // 13*4 + 1.1*4 + 11*9 = 155.4
    expect(r.ok && r.value.kcal).toBe(155);
  });

  it('accepts numeric strings with German decimal comma', () => {
    const r = gemini.normalizeNutrients({ ...nutrients, salt_g: '0,31', fat_g: ' 11 ' });
    expect(r.ok && r.value.salt_g).toBe(0.31);
    expect(r.ok && r.value.fat_g).toBe(11);
  });

  it('clamps sugar to carbs and saturates to fat', () => {
    const r = gemini.normalizeNutrients({ ...nutrients, sugar_g: 5, sat_fat_g: 20 });
    expect(r.ok && r.value.sugar_g).toBe(1.1);
    expect(r.ok && r.value.sat_fat_g).toBe(11);
  });

  it('rejects missing, negative, non-numeric and impossible values', () => {
    expect(gemini.normalizeNutrients(undefined).ok).toBe(false);
    expect(gemini.normalizeNutrients([]).ok).toBe(false);
    expect(gemini.normalizeNutrients({ ...nutrients, protein_g: undefined }).ok).toBe(false);
    expect(gemini.normalizeNutrients({ ...nutrients, fat_g: -1 }).ok).toBe(false);
    expect(gemini.normalizeNutrients({ ...nutrients, fat_g: 'viel' }).ok).toBe(false);
    expect(gemini.normalizeNutrients({ ...nutrients, kcal: 2000 }).ok).toBe(false);
    expect(gemini.normalizeNutrients({ ...nutrients, fat_g: 101 }).ok).toBe(false);
    expect(
      gemini.normalizeNutrients({ ...nutrients, protein_g: 60, carbs_g: 60, fat_g: 0 }).ok,
    ).toBe(false);
  });
});

describe('validateFoodsResult', () => {
  it('accepts a valid answer and returns an AiFoodsResult', () => {
    const r = gemini.validateFoodsResult({ items: [item()], notes: '  Menge  geschätzt ' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.notes).toBe('Menge geschätzt');
    expect(r.value.items[0]).toMatchObject({
      name_de: 'Ei, gekocht',
      grams: 58,
      confidence: 'high',
    });
    expect(aiFoodsResultSchema.parse(r.value)).toEqual(r.value);
  });

  it('normalises grams, confidence and names', () => {
    const r = gemini.validateFoodsResult({
      items: [
        item({ grams: '57,6', confidence: 'HIGH', name_de: '  Ei,\n gekocht ' }),
        item({ grams: 0.2, confidence: 'sicher' }),
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.items[0]).toMatchObject({
      grams: 58,
      confidence: 'high',
      name_de: 'Ei, gekocht',
    });
    expect(r.value.items[1]).toMatchObject({ grams: 1, confidence: 'low' });
    expect(r.value.notes).toBeUndefined();
  });

  it('drops single invalid items and reports them', () => {
    const r = gemini.validateFoodsResult({
      items: [item(), item({ grams: -5 }), item({ name_de: '' }), 'Pizza', item({ grams: 99999 })],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.items).toHaveLength(1);
    expect(r.dropped).toHaveLength(4);
  });

  it('allows an empty list (nothing edible recognised)', () => {
    const r = gemini.validateFoodsResult({ items: [], notes: 'Kein Essen erkennbar.' });
    expect(r).toEqual({
      ok: true,
      value: { items: [], notes: 'Kein Essen erkennbar.' },
      dropped: [],
    });
  });

  it('rejects wrong shapes and answers where every item is invalid', () => {
    for (const raw of [
      null,
      [],
      'x',
      {},
      { items: 'Pizza' },
      { items: [{ name_de: 'Pizza', grams: -5 }] },
    ]) {
      const r = gemini.validateFoodsResult(raw);
      expect(r.ok).toBe(false);
    }
  });

  it('caps the number of items', () => {
    const r = gemini.validateFoodsResult({ items: Array.from({ length: 30 }, () => item()) });
    expect(r.ok && r.value.items.length).toBe(20);
  });
});

describe('validateLabelResult', () => {
  const label = {
    name_de: 'Alpenvollmilch Schokolade',
    brand: 'Beispielmarke',
    base_unit: 'g',
    nutrients_per_100: {
      ...nutrients,
      kcal: 535,
      kj: 2238,
      carbs_g: 57,
      sugar_g: 56,
      fat_g: 31,
      sat_fat_g: 19,
      protein_g: 6.3,
      fibre_g: 1.8,
      salt_g: 0.24,
    },
    servings: [{ label: '1 Riegel', grams: 25 }],
  };

  it('accepts a valid label and returns an AiLabelResult', () => {
    const r = gemini.validateLabelResult(label);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.nutrients_per_100.kj).toBe(2238);
    expect(aiLabelResultSchema.parse(r.value)).toEqual(r.value);
  });

  it('normalises base unit, drops empty strings and invalid servings', () => {
    const r = gemini.validateLabelResult({
      ...label,
      name_de: ' ',
      brand: undefined,
      base_unit: 'ML',
      servings: [
        { label: '1 Glas', grams: '200' },
        { label: '', grams: 10 },
        { label: 'x', grams: 0 },
        null,
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.base_unit).toBe('ml');
    expect(r.value.name_de).toBeUndefined();
    expect(r.value.brand).toBeUndefined();
    expect(r.value.servings).toEqual([{ label: '1 Glas', grams: 200 }]);
    const noServings = gemini.validateLabelResult({ ...label, servings: [], base_unit: 'kg' });
    expect(noServings.ok && noServings.value.servings).toBeUndefined();
    expect(noServings.ok && noServings.value.base_unit).toBe('g');
  });

  it('keeps known allergen and diet flag keys from the label (NUT-7)', () => {
    expect(gemini.ALLERGEN_KEYS).toEqual([...ALLERGEN_KEYS]);
    expect(gemini.DIET_FLAG_KEYS).toEqual([...DIET_FLAG_KEYS]);
    const r = gemini.validateLabelResult({
      ...label,
      allergens: ['Soja', 'milch', 'nuts', 7, 'milch'],
      diet_flags: ['vegan', 'keto'],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.allergens).toEqual(['soja', 'milch']);
    expect(r.value.diet_flags).toEqual(['vegan']);
    expect(aiLabelResultSchema.parse(r.value)).toEqual(r.value);
    const none = gemini.validateLabelResult({ ...label, allergens: 'milch', diet_flags: [] });
    expect(none.ok && none.value.allergens).toBeUndefined();
    expect(none.ok && none.value.diet_flags).toBeUndefined();
    const schema = gemini.LABEL_RESPONSE_SCHEMA as { properties: Record<string, unknown> };
    expect(schema.properties.allergens).toBeDefined();
    expect(gemini.buildLabelPrompt()).toContain('allergens');
  });

  it('rejects labels without readable nutrition', () => {
    expect(gemini.validateLabelResult(null).ok).toBe(false);
    expect(gemini.validateLabelResult({ base_unit: 'g' }).ok).toBe(false);
    const zeros = Object.fromEntries(Object.keys(label.nutrients_per_100).map((k) => [k, 0]));
    expect(gemini.validateLabelResult({ ...label, nutrients_per_100: zeros }).ok).toBe(false);
  });
});
