import { describe, expect, it } from 'vitest';
import {
  aiFoodFields,
  aiFoodKey,
  buildAiEntry,
  downscaleSize,
  isLowConfidence,
  reviewItemNutrients,
  reviewItemsFromResult,
  reviewTotals,
  validateReviewItems,
  type AiReviewItem,
} from './ai';
import { emptyNutrients } from './nutrition';
import type { AiMealResult } from './api';
import { foodSchema } from './schemas';
import { logEntrySchema } from './schemas';

const per100 = (kcal: number, protein = 0) => ({ ...emptyNutrients(), kcal, protein_g: protein });

const result: AiMealResult = {
  items: [
    { name_de: 'Roggenbrot', grams: 90.4, confidence: 'high', nutrients_per_100: per100(259, 8.5) },
    {
      name_de: 'Butter',
      grams: 10,
      confidence: 'low',
      nutrients_per_100: per100(741),
      matched_food_id: 'abcdefghijklmno',
    },
  ],
  notes: 'Buttermenge geschätzt.',
};

describe('AI review list', () => {
  it('builds rows from a meal result with rounded grams, kJ and the match', () => {
    const rows = reviewItemsFromResult(result);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      key: 'ai-0',
      name: 'Roggenbrot',
      grams: 90,
      confidence: 'high',
    });
    expect(rows[0]!.nutrients_per_100.kj).toBeCloseTo(259 * 4.184, 0);
    expect(rows[0]!.matched_food_id).toBeUndefined();
    expect(rows[1]!.matched_food_id).toBe('abcdefghijklmno');
    expect(rows.map(isLowConfidence)).toEqual([false, true]);
  });

  it('computes per-row nutrients and totals', () => {
    const rows = reviewItemsFromResult(result);
    expect(reviewItemNutrients(rows[0]!).kcal).toBe(233); // 259 × 0.9
    expect(reviewItemNutrients({ ...rows[0]!, grams: null }).kcal).toBe(0);
    const totals = reviewTotals(rows);
    expect(totals.kcal).toBe(Math.round(233.1 + 74.1));
    expect(totals.protein_g).toBeCloseTo(7.7, 1);
  });

  it('validates names, amounts and an empty list', () => {
    const rows = reviewItemsFromResult(result);
    expect(validateReviewItems(rows)).toEqual([]);
    expect(validateReviewItems([])).toEqual([{ key: null, issue: 'empty' }]);
    const bad: AiReviewItem[] = [
      { ...rows[0]!, name: '  ' },
      { ...rows[1]!, grams: 0 },
      { ...rows[1]!, key: 'x', grams: null },
    ];
    expect(validateReviewItems(bad)).toEqual([
      { key: 'ai-0', issue: 'name' },
      { key: 'ai-1', issue: 'grams' },
      { key: 'x', issue: 'grams' },
    ]);
  });
});

describe('downscaleSize', () => {
  it('limits the longest edge to 1600 px and keeps the aspect ratio', () => {
    expect(downscaleSize(4032, 3024)).toEqual({ width: 1600, height: 1200 });
    expect(downscaleSize(3000, 4000)).toEqual({ width: 1200, height: 1600 });
    expect(downscaleSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(downscaleSize(1600, 10)).toEqual({ width: 1600, height: 10 });
    expect(downscaleSize(10000, 1)).toEqual({ width: 1600, height: 1 });
  });
});

describe('confirming rows', () => {
  it('creates a valid AI food and a photo log entry', () => {
    const row = reviewItemsFromResult(result)[0]!;
    const food = aiFoodFields({ ...row, name: ' Roggenbrot ' });
    expect(food).toMatchObject({ source: 'ai', name_de: 'Roggenbrot', base_unit: 'g' });
    expect(() =>
      foodSchema.parse({
        ...food,
        id: 'abcdefghijklmn1',
        owner: 'abcdefghijklmn2',
        modified_at: 1,
        deleted: false,
      }),
    ).not.toThrow();

    const entry = buildAiEntry({ ...row, name: 'Roggenbrot hell' }, 'abcdefghijklmn1', {
      date: '2026-12-06',
      meal: 'breakfast',
      logged_at: 1000,
      input_method: 'photo',
    });
    expect(entry).toMatchObject({
      food: 'abcdefghijklmn1',
      name: 'Roggenbrot hell',
      quantity: 90,
      unit: 'g',
      grams: 90,
      input_method: 'photo',
    });
    expect(entry.nutrients.kcal).toBe(233);
    expect(() =>
      logEntrySchema.parse({
        ...entry,
        id: 'abcdefghijklmn3',
        owner: 'abcdefghijklmn2',
        modified_at: 1,
        deleted: false,
      }),
    ).not.toThrow();
  });

  it('normalises names for reusing AI foods', () => {
    expect(aiFoodKey('  Ei,   gekocht ')).toBe(aiFoodKey('ei, Gekocht'));
    expect(aiFoodKey('Äpfel')).toBe('äpfel');
  });
});
