import { describe, expect, it } from 'vitest';
import {
  completeEnergy,
  emptyNutrients,
  kcalToKj,
  kjToKcal,
  macroEnergySplit,
  multiplyNutrients,
  nutrientsPer100OfIngredients,
  nutrientsPerServing,
  roundNutrients,
  scaleNutrients,
  sumNutrients,
  totalOfIngredients,
} from './nutrition';
import type { NutrientSet } from './types';

const apple: NutrientSet = {
  kcal: 52,
  kj: 218,
  protein_g: 0.3,
  carbs_g: 14,
  sugar_g: 10,
  fat_g: 0.2,
  sat_fat_g: 0,
  fibre_g: 2.4,
  salt_g: 0,
  micros: { vitamin_c_mg: 4.6 },
};
const oats: NutrientSet = {
  kcal: 372,
  kj: 1557,
  protein_g: 13.5,
  carbs_g: 58.7,
  sugar_g: 0.7,
  fat_g: 7,
  sat_fat_g: 1.3,
  fibre_g: 10,
  salt_g: 0.02,
};

describe('energy conversion', () => {
  it('converts kcal to kJ with 4.184', () => {
    expect(kcalToKj(100)).toBeCloseTo(418.4);
    expect(kcalToKj(0)).toBe(0);
  });
  it('converts kJ to kcal and round-trips', () => {
    expect(kjToKcal(418.4)).toBeCloseTo(100);
    expect(kjToKcal(kcalToKj(123.45))).toBeCloseTo(123.45);
  });
  it('completes a missing energy value', () => {
    expect(completeEnergy({ ...emptyNutrients(), kcal: 100 }).kj).toBeCloseTo(418.4);
    expect(completeEnergy({ ...emptyNutrients(), kj: 418.4 }).kcal).toBeCloseTo(100);
    const both = { ...emptyNutrients(), kcal: 100, kj: 400 };
    expect(completeEnergy(both)).toBe(both);
  });
});

describe('scaleNutrients', () => {
  it('scales per-100 values to an amount', () => {
    const n = scaleNutrients(apple, 150);
    expect(n.kcal).toBeCloseTo(78);
    expect(n.carbs_g).toBeCloseTo(21);
    expect(n.micros?.vitamin_c_mg).toBeCloseTo(6.9);
  });
  it('returns zeros for 0 g and does not mutate input', () => {
    const n = scaleNutrients(apple, 0);
    expect(n.kcal).toBe(0);
    expect(apple.kcal).toBe(52);
  });
  it('rejects negative or non-finite amounts', () => {
    expect(() => scaleNutrients(apple, -1)).toThrow(RangeError);
    expect(() => scaleNutrients(apple, Number.NaN)).toThrow(RangeError);
    expect(() => multiplyNutrients(apple, Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe('sumNutrients', () => {
  it('sums all keys and merges micros', () => {
    const total = sumNutrients([apple, oats, { ...emptyNutrients(), micros: { iron_mg: 1 } }]);
    expect(total.kcal).toBe(424);
    expect(total.protein_g).toBeCloseTo(13.8);
    expect(total.micros).toEqual({ vitamin_c_mg: 4.6, iron_mg: 1 });
  });
  it('returns empty set (no micros) for empty input', () => {
    expect(sumNutrients([])).toEqual(emptyNutrients());
  });
});

describe('recipes', () => {
  const items = [
    { grams: 200, nutrients_per_100: apple },
    { grams: 50, nutrients_per_100: oats },
  ];
  it('totals ingredients', () => {
    expect(totalOfIngredients(items).kcal).toBeCloseTo(104 + 186);
  });
  it('computes per serving', () => {
    const per = nutrientsPerServing(items, 2);
    expect(per.kcal).toBeCloseTo(145);
    expect(per.fibre_g).toBeCloseTo((4.8 + 5) / 2);
  });
  it('rejects invalid yields', () => {
    expect(() => nutrientsPerServing(items, 0)).toThrow(RangeError);
  });
  it('computes per 100 g of the finished dish', () => {
    expect(nutrientsPer100OfIngredients(items).kcal).toBeCloseTo(290 / 2.5);
    expect(nutrientsPer100OfIngredients([])).toEqual(emptyNutrients());
  });
});

describe('roundNutrients', () => {
  it('rounds energy to integers, grams to 1 and salt to 2 decimals', () => {
    const r = roundNutrients({ ...oats, kcal: 371.6, protein_g: 13.46, salt_g: 0.026 });
    expect(r.kcal).toBe(372);
    expect(r.protein_g).toBe(13.5);
    expect(r.salt_g).toBe(0.03);
  });
});

describe('macroEnergySplit', () => {
  it('splits macro energy 4/4/9', () => {
    const s = macroEnergySplit({ protein_g: 25, carbs_g: 50, fat_g: 100 / 9 });
    expect(s.protein).toBeCloseTo(25);
    expect(s.carbs).toBeCloseTo(50);
    expect(s.fat).toBeCloseTo(25);
  });
  it('returns zeros when empty', () => {
    expect(macroEnergySplit({ protein_g: 0, carbs_g: 0, fat_g: 0 })).toEqual({
      protein: 0,
      carbs: 0,
      fat: 0,
    });
  });
});
