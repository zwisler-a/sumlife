/**
 * Pure logic for AI logging (T11, LOG-9/LOG-10): the review list built from an `AiMealResult`,
 * its totals and validation, image downscale dimensions, and turning confirmed items into
 * foods (source "ai") and log entries.
 */
import type { AiItem, AiMealResult } from './api';
import { AI_IMAGE_MAX_EDGE_PX } from './api';
import { completeEnergy, roundNutrients, scaleNutrients, sumNutrients } from './nutrition';
import type { LogEntryDraft } from './recipes';
import type { InputMethod, Meal, NutrientSet } from './types';

export type AiConfidence = AiItem['confidence'];

/** One editable row of the AI review list. */
export type AiReviewItem = {
  /** Stable key for React lists (not persisted). */
  key: string;
  name: string;
  /** Eaten amount in g (ml for drinks). null while the field is empty. */
  grams: number | null;
  /** Confidence reported by the AI; null for items the user added by hand. */
  confidence: AiConfidence | null;
  nutrients_per_100: NutrientSet;
  /** Catalog/own food the server matched (or the user picked). */
  matched_food_id?: string;
  base_unit: 'g' | 'ml';
};

/** Review rows for an AI meal result, in the order the AI returned them. */
export function reviewItemsFromResult(result: AiMealResult, keyPrefix = 'ai'): AiReviewItem[] {
  return result.items.map((item, i) => ({
    key: `${keyPrefix}-${i}`,
    name: item.name_de,
    grams: Math.round(item.grams),
    confidence: item.confidence,
    nutrients_per_100: completeEnergy(item.nutrients_per_100),
    ...(item.matched_food_id ? { matched_food_id: item.matched_food_id } : {}),
    base_unit: 'g',
  }));
}

/** Low-confidence items are highlighted in the review list so the user checks them first. */
export function isLowConfidence(item: Pick<AiReviewItem, 'confidence'>): boolean {
  return item.confidence === 'low';
}

/** Nutrients of one review row for its current amount (zero while the amount is empty). */
export function reviewItemNutrients(item: Pick<AiReviewItem, 'grams' | 'nutrients_per_100'>) {
  return roundNutrients(scaleNutrients(completeEnergy(item.nutrients_per_100), item.grams ?? 0));
}

/** Sum over all rows. */
export function reviewTotals(items: readonly AiReviewItem[]): NutrientSet {
  return roundNutrients(sumNutrients(items.map(reviewItemNutrients)));
}

export type AiReviewIssue = 'empty' | 'name' | 'grams';

/** Problems that block confirming: no rows, an empty name, or an amount ≤ 0. */
export function validateReviewItems(
  items: readonly AiReviewItem[],
): { key: string | null; issue: AiReviewIssue }[] {
  if (items.length === 0) return [{ key: null, issue: 'empty' }];
  const issues: { key: string | null; issue: AiReviewIssue }[] = [];
  for (const item of items) {
    if (item.name.trim() === '') issues.push({ key: item.key, issue: 'name' });
    if (item.grams === null || !(item.grams > 0) || item.grams > 5000) {
      issues.push({ key: item.key, issue: 'grams' });
    }
  }
  return issues;
}

/**
 * Size to downscale an image to so its longest edge is at most `maxEdge` (never upscales).
 * The server rejects bigger images (T05); see `AI_IMAGE_MAX_EDGE_PX`.
 */
export function downscaleSize(
  width: number,
  height: number,
  maxEdge = AI_IMAGE_MAX_EDGE_PX,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxEdge || longest <= 0) return { width, height };
  const factor = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * factor)),
    height: Math.max(1, Math.round(height * factor)),
  };
}

/** Normalised name used to reuse an earlier AI food with the same name. */
export function aiFoodKey(name: string): string {
  return name.trim().toLocaleLowerCase('de-DE').replace(/\s+/g, ' ');
}

/** Fields of a food record (source "ai", owned by the user) for an unmatched review row. */
export function aiFoodFields(item: Pick<AiReviewItem, 'name' | 'nutrients_per_100' | 'base_unit'>) {
  return {
    source: 'ai' as const,
    source_id: '',
    barcode: '',
    name_de: item.name.trim(),
    brand: '',
    base_unit: item.base_unit,
    nutrients_per_100: roundNutrients(completeEnergy(item.nutrients_per_100)),
    servings: [],
    allergens: null,
    diet_flags: null,
    image_url: '',
    verified: false,
    // the server builds the normalised search text (T04 hook)
    search_text: '',
  };
}

/**
 * Log entry for a confirmed review row. `foodId` is the matched catalog food or the AI food
 * created for it; the entry keeps the (possibly edited) name and the AI's nutrients.
 */
export function buildAiEntry(
  item: AiReviewItem,
  foodId: string,
  context: { date: string; meal: Meal; logged_at: number; input_method: InputMethod },
): LogEntryDraft {
  const grams = Math.round((item.grams ?? 0) * 10) / 10;
  return {
    date: context.date,
    meal: context.meal,
    logged_at: context.logged_at,
    food: foodId,
    recipe: '',
    name: item.name.trim(),
    quantity: grams,
    unit: item.base_unit,
    grams,
    nutrients: reviewItemNutrients(item),
    input_method: context.input_method,
  };
}
