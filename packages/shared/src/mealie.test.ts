import { describe, expect, it } from 'vitest';
import {
  mealieImageUrl,
  mealiePaths,
  mealieRecipeEntry,
  mealieRecipeListSchema,
  mealieRecipeSchema,
} from './mealie';
import { emptyNutrients } from './nutrition';
import { logEntrySchema } from './schemas';

const perServing = { ...emptyNutrients(), kcal: 450, kj: 1883, protein_g: 21.5 };

describe('Mealie contracts (ADR-0088)', () => {
  it('builds the route paths', () => {
    expect(mealiePaths.recipe('linsen curry')).toBe('/mealie/recipes/linsen%20curry');
    expect(mealieImageUrl('abc', 'tiny')).toBe('/api/sumlife/mealie/images/abc?size=tiny');
    expect(mealieImageUrl('abc')).toBe('/api/sumlife/mealie/images/abc?size=min');
  });

  it('parses the server responses', () => {
    const summary = {
      id: '69c8f77b-c501-4e4f-9ee2-c01ab249bdee',
      slug: 'linsen-curry',
      name: 'Linsen-Curry',
      description: '',
      image: false,
      servings: 4,
      yield_text: '4 Portionen',
      total_time: '',
      updated_at: '2026-12-19T18:00:00+00:00',
    };
    expect(
      mealieRecipeListSchema.parse({
        page: 1,
        per_page: 20,
        total: 1,
        total_pages: 1,
        items: [summary],
      }).items,
    ).toHaveLength(1);
    const detail = mealieRecipeSchema.parse({
      ...summary,
      servings_source: 'mealie',
      mealie_servings: 4,
      ingredients: ['250 g rote Linsen'],
      nutrition_source: 'mealie',
      nutrients_total: { ...perServing, kcal: 1800 },
      nutrients_per_serving: perServing,
      estimate: null,
      estimate_error: null,
      mealie_url: '',
    });
    expect(detail.nutrition_source).toBe('mealie');
    expect(mealieRecipeSchema.safeParse({ ...detail, nutrition_source: 'raten' }).success).toBe(
      false,
    );
  });

  it('logs portions as one recipe entry', () => {
    const draft = mealieRecipeEntry(
      { name: ' Linsen-Curry ', nutrients_per_serving: perServing },
      2,
      { date: '2026-12-07', logged_at: 1 },
    );
    expect(draft).toMatchObject({
      name: 'Linsen-Curry',
      quantity: 2,
      unit: 'serving',
      food: '',
      input_method: 'recipe',
    });
    expect(draft.nutrients.kcal).toBe(900);
    expect(
      logEntrySchema.parse({
        ...draft,
        id: 'abcdefghijklmno',
        owner: 'useraaaaaaaaaaa',
        modified_at: 1,
        deleted: false,
      }),
    ).toBeTruthy();
    expect(() =>
      mealieRecipeEntry({ name: 'x', nutrients_per_serving: null }, 1, {
        date: '2026-12-07',
        logged_at: 1,
      }),
    ).toThrow();
  });
});
