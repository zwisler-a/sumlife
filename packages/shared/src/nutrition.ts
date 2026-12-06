/**
 * Nutrient math. All nutrition is stored per 100 g/ml (`nutrients_per_100`);
 * log entries keep a snapshot scaled to the logged amount.
 */
import type { NutrientSet } from './types';

/** 1 kcal = 4.184 kJ (EU Reg. 1169/2011 uses 4.184). */
export const KJ_PER_KCAL = 4.184;

export const NUTRIENT_KEYS = [
  'kcal',
  'kj',
  'protein_g',
  'carbs_g',
  'sugar_g',
  'fat_g',
  'sat_fat_g',
  'fibre_g',
  'salt_g',
] as const satisfies readonly (keyof NutrientSet)[];
export type NutrientKey = (typeof NUTRIENT_KEYS)[number];

export function kcalToKj(kcal: number): number {
  return kcal * KJ_PER_KCAL;
}

export function kjToKcal(kj: number): number {
  return kj / KJ_PER_KCAL;
}

export function emptyNutrients(): NutrientSet {
  return {
    kcal: 0,
    kj: 0,
    protein_g: 0,
    carbs_g: 0,
    sugar_g: 0,
    fat_g: 0,
    sat_fat_g: 0,
    fibre_g: 0,
    salt_g: 0,
  };
}

/**
 * Fills in whichever of kcal/kJ is missing (0) from the other. Data sources often provide only one.
 */
export function completeEnergy(n: NutrientSet): NutrientSet {
  if (n.kcal > 0 && n.kj <= 0) return { ...n, kj: kcalToKj(n.kcal) };
  if (n.kj > 0 && n.kcal <= 0) return { ...n, kcal: kjToKcal(n.kj) };
  return n;
}

function mapNutrients(n: NutrientSet, fn: (value: number) => number): NutrientSet {
  const out: NutrientSet = { ...emptyNutrients() };
  for (const key of NUTRIENT_KEYS) out[key] = fn(n[key]);
  if (n.micros) {
    out.micros = Object.fromEntries(Object.entries(n.micros).map(([k, v]) => [k, fn(v)]));
  }
  return out;
}

/** Multiplies every nutrient (including micros) by `factor`. */
export function multiplyNutrients(n: NutrientSet, factor: number): NutrientSet {
  if (!Number.isFinite(factor) || factor < 0) throw new RangeError(`invalid factor: ${factor}`);
  return mapNutrients(n, (v) => v * factor);
}

/** Scales nutrients given per 100 g/ml to `amount` g/ml. */
export function scaleNutrients(per100: NutrientSet, amount: number): NutrientSet {
  if (!Number.isFinite(amount) || amount < 0) throw new RangeError(`invalid amount: ${amount}`);
  return multiplyNutrients(per100, amount / 100);
}

/** Sums nutrient sets. Micros are summed per key (keys missing in a set count as 0). */
export function sumNutrients(sets: readonly NutrientSet[]): NutrientSet {
  const total = emptyNutrients();
  let micros: Record<string, number> | undefined;
  for (const n of sets) {
    for (const key of NUTRIENT_KEYS) total[key] += n[key];
    if (n.micros) {
      micros ??= {};
      for (const [k, v] of Object.entries(n.micros)) micros[k] = (micros[k] ?? 0) + v;
    }
  }
  if (micros) total.micros = micros;
  return total;
}

export type IngredientAmount = { grams: number; nutrients_per_100: NutrientSet };

/** Total nutrients of a list of ingredients (each given per 100 g plus grams used). */
export function totalOfIngredients(items: readonly IngredientAmount[]): NutrientSet {
  return sumNutrients(items.map((i) => scaleNutrients(i.nutrients_per_100, i.grams)));
}

/** Nutrients per serving for a recipe with `yieldServings` servings. */
export function nutrientsPerServing(
  items: readonly IngredientAmount[],
  yieldServings: number,
): NutrientSet {
  if (!Number.isFinite(yieldServings) || yieldServings <= 0) {
    throw new RangeError(`invalid yield: ${yieldServings}`);
  }
  return multiplyNutrients(totalOfIngredients(items), 1 / yieldServings);
}

/** Nutrients per 100 g of a finished recipe (useful to treat a recipe like a food). */
export function nutrientsPer100OfIngredients(items: readonly IngredientAmount[]): NutrientSet {
  const grams = items.reduce((sum, i) => sum + i.grams, 0);
  if (grams <= 0) return emptyNutrients();
  return multiplyNutrients(totalOfIngredients(items), 100 / grams);
}

/** Rounds for display/storage: energy to integers, grams to 1 decimal, salt to 2 decimals. */
export function roundNutrients(n: NutrientSet): NutrientSet {
  const r = (v: number, digits: number) => {
    const f = 10 ** digits;
    return Math.round(v * f) / f;
  };
  const out: NutrientSet = {
    kcal: r(n.kcal, 0),
    kj: r(n.kj, 0),
    protein_g: r(n.protein_g, 1),
    carbs_g: r(n.carbs_g, 1),
    sugar_g: r(n.sugar_g, 1),
    fat_g: r(n.fat_g, 1),
    sat_fat_g: r(n.sat_fat_g, 1),
    fibre_g: r(n.fibre_g, 1),
    salt_g: r(n.salt_g, 2),
  };
  if (n.micros) {
    out.micros = Object.fromEntries(Object.entries(n.micros).map(([k, v]) => [k, r(v, 2)]));
  }
  return out;
}

/** Energy share of each macro in percent of total macro energy (4/4/9 kcal per g). */
export function macroEnergySplit(n: Pick<NutrientSet, 'protein_g' | 'carbs_g' | 'fat_g'>): {
  protein: number;
  carbs: number;
  fat: number;
} {
  const p = n.protein_g * 4;
  const c = n.carbs_g * 4;
  const f = n.fat_g * 9;
  const total = p + c + f;
  if (total <= 0) return { protein: 0, carbs: 0, fat: 0 };
  return { protein: (p / total) * 100, carbs: (c / total) * 100, fat: (f / total) * 100 };
}
