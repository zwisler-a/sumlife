/**
 * Quantity ↔ grams conversion. Metric by default (LOG-3).
 * `grams` always means the amount in the food's base unit (g or ml) used for nutrient scaling.
 */
import type { Serving, Unit } from './types';

export type QuantityContext = {
  /** The food's base unit; nutrients are per 100 of this. */
  base_unit: 'g' | 'ml';
  servings?: readonly Serving[] | null;
  /** Density in g/ml, used when logging ml for a food stored per 100 g (and vice versa). Default 1. */
  density_g_per_ml?: number;
};

export class UnitConversionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnitConversionError';
  }
}

/** Labels PocketBase-side data uses for a "piece" serving (case-insensitive, German). */
const PIECE_LABELS = ['stück', 'stk', 'stk.', 'piece'];

/** Finds the serving used for unit "piece": first serving whose label starts with "1 Stück" etc. */
export function findPieceServing(servings: readonly Serving[] | null | undefined): Serving | null {
  if (!servings) return null;
  for (const s of servings) {
    const label = s.label.trim().toLowerCase().replace(/^1\s+/, '');
    if (
      PIECE_LABELS.some(
        (p) => label === p || label.startsWith(`${p} `) || label.startsWith(`${p}(`),
      )
    ) {
      return s;
    }
  }
  return null;
}

/**
 * Converts a quantity in `unit` into the food's base amount (g or ml).
 * - g/ml: direct (converted via density when it differs from base unit)
 * - piece: uses the "Stück" serving
 * - serving: uses `servingLabel` or the first serving
 */
export function toBaseAmount(
  quantity: number,
  unit: Unit,
  ctx: QuantityContext,
  servingLabel?: string,
): number {
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new UnitConversionError(`invalid quantity: ${quantity}`);
  }
  const density = ctx.density_g_per_ml ?? 1;
  switch (unit) {
    case 'g':
      return ctx.base_unit === 'g' ? quantity : quantity / density;
    case 'ml':
      return ctx.base_unit === 'ml' ? quantity : quantity * density;
    case 'piece': {
      const piece = findPieceServing(ctx.servings);
      if (!piece) throw new UnitConversionError('food has no piece serving');
      return quantity * piece.grams;
    }
    case 'serving': {
      const servings = ctx.servings ?? [];
      const serving = servingLabel ? servings.find((s) => s.label === servingLabel) : servings[0];
      if (!serving) throw new UnitConversionError('food has no matching serving');
      return quantity * serving.grams;
    }
  }
}

/** Units that can be offered for a food (g/ml always; piece/serving only when servings exist). */
export function availableUnits(ctx: QuantityContext): Unit[] {
  const units: Unit[] = ctx.base_unit === 'ml' ? ['ml', 'g'] : ['g', 'ml'];
  if (findPieceServing(ctx.servings)) units.push('piece');
  if (ctx.servings && ctx.servings.length > 0) units.push('serving');
  return units;
}

/** Parses a German-formatted decimal ("1,5", "1.234,5", "2") into a number, or null. */
export function parseDecimalDe(input: string): number | null {
  const trimmed = input.trim().replace(/\s/g, '');
  if (trimmed === '') return null;
  let normalised = trimmed;
  if (trimmed.includes(',')) {
    normalised = trimmed.replace(/\./g, '').replace(',', '.');
  }
  if (!/^-?\d+(\.\d+)?$/.test(normalised)) return null;
  const value = Number(normalised);
  return Number.isFinite(value) ? value : null;
}
