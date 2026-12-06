/**
 * Micronutrients (NUT-6, T12): fibre, sugar, saturates and salt against simple reference values,
 * plus vitamins/minerals from `NutrientSet.micros` when the food data has them.
 */
import { addDays } from './dates';
import { multiplyNutrients, sumNutrients } from './nutrition';
import type { NutrientSet } from './types';

export type MainMicroKey = 'fibre_g' | 'sugar_g' | 'sat_fat_g' | 'salt_g';

/**
 * Reference values per day: fibre is a minimum (the target's fibre_g, DGE 30 g), the others are
 * upper limits (WHO free sugars < 10 % of 2000 kcal ≈ 50 g, saturates ≈ 10 % energy ≈ 20 g,
 * DGE salt 6 g).
 */
export const MICRO_REFERENCES: Record<MainMicroKey, { value: number; kind: 'min' | 'max' }> = {
  fibre_g: { value: 30, kind: 'min' },
  sugar_g: { value: 50, kind: 'max' },
  sat_fat_g: { value: 20, kind: 'max' },
  salt_g: { value: 6, kind: 'max' },
};

export const MAIN_MICRO_KEYS: readonly MainMicroKey[] = [
  'fibre_g',
  'sugar_g',
  'sat_fat_g',
  'salt_g',
];

export type MainMicroRow = {
  key: MainMicroKey;
  value: number;
  reference: number;
  kind: 'min' | 'max';
  /** value / reference (not clamped). */
  ratio: number;
  /** min: reference reached; max: still within the limit. */
  ok: boolean;
};

/** The four main micronutrients of a nutrient total. `fibreTarget` overrides the 30 g default. */
export function mainMicros(totals: NutrientSet, fibreTarget?: number): MainMicroRow[] {
  return MAIN_MICRO_KEYS.map((key) => {
    const ref = MICRO_REFERENCES[key];
    const reference = key === 'fibre_g' && fibreTarget && fibreTarget > 0 ? fibreTarget : ref.value;
    const value = totals[key];
    const ratio = value / reference;
    return {
      key,
      value,
      reference,
      kind: ref.kind,
      ratio,
      ok: ref.kind === 'min' ? value >= reference : value <= reference,
    };
  });
}

/** Display order for known vitamins/minerals; unknown keys follow alphabetically. */
export const MICRO_ORDER = [
  'vitamin_a_ug',
  'vitamin_c_mg',
  'vitamin_d_ug',
  'vitamin_e_mg',
  'vitamin_k_ug',
  'vitamin_b12_ug',
  'folate_ug',
  'calcium_mg',
  'iron_mg',
  'magnesium_mg',
  'potassium_mg',
  'zinc_mg',
  'cholesterol_mg',
] as const;

export type MicroUnit = 'g' | 'mg' | 'µg';

export type MicroRow = { key: string; name: string; value: number; unit: MicroUnit };

/** Splits `vitamin_c_mg` into name `vitamin_c` and unit `mg` (µg for `_ug`). */
export function parseMicroKey(key: string): { name: string; unit: MicroUnit } | null {
  const m = /^(.+)_(g|mg|ug)$/.exec(key);
  if (!m) return null;
  return { name: m[1]!, unit: m[2] === 'ug' ? 'µg' : (m[2] as MicroUnit) };
}

/** Vitamins/minerals with a positive amount, in display order. */
export function microRows(micros: Record<string, number> | undefined | null): MicroRow[] {
  if (!micros) return [];
  const order = MICRO_ORDER as readonly string[];
  return Object.entries(micros)
    .filter(([, v]) => Number.isFinite(v) && v > 0)
    .flatMap(([key, value]) => {
      const parsed = parseMicroKey(key);
      return parsed ? [{ key, value, ...parsed }] : [];
    })
    .sort((a, b) => {
      const ia = order.indexOf(a.key);
      const ib = order.indexOf(b.key);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      return a.key.localeCompare(b.key);
    });
}

export type WeeklyMicros = {
  /** Days of the week with at least one entry. */
  loggedDays: number;
  /** Daily average over logged days; null when nothing was logged. */
  average: NutrientSet | null;
};

/** Daily average nutrients (incl. micros) over the logged days of the week starting `weekStart`. */
export function weeklyMicros(
  entries: readonly { date: string; nutrients: NutrientSet; deleted?: boolean }[],
  weekStart: string,
): WeeklyMicros {
  const end = addDays(weekStart, 6);
  const inWeek = entries.filter((e) => !e.deleted && e.date >= weekStart && e.date <= end);
  const days = new Set(inWeek.map((e) => e.date)).size;
  if (days === 0) return { loggedDays: 0, average: null };
  const total = sumNutrients(inWeek.map((e) => e.nutrients));
  return { loggedDays: days, average: multiplyNutrients(total, 1 / days) };
}
