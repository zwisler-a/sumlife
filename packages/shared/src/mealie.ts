/**
 * Mealie recipes (ADR-0088): contracts of the read-only Mealie routes under /api/sumlife/mealie.
 * Recipes live in the owner's Mealie; Sumlife lists them, shows one with per-serving nutrients
 * (from Mealie or estimated by the AI) and logs portions locally with `portionEntry`.
 */
import { z } from 'zod';
import { API_PREFIX } from './api';
import { nutrientSetSchema } from './schemas';
import { portionEntry, type LogEntryDraft, type LogTarget } from './templates';

export type MealieImageSize = 'tiny' | 'min' | 'original';

/** Paths relative to API_PREFIX. */
export const mealiePaths = {
  config: '/mealie/config',
  recipes: '/mealie/recipes',
  recipe: (slug: string) => `/mealie/recipes/${encodeURIComponent(slug)}`,
  image: (id: string, size: MealieImageSize = 'min') =>
    `/mealie/images/${encodeURIComponent(id)}?size=${size}`,
} as const;

/** Absolute path (with API_PREFIX) of a recipe image proxied by Sumlife. */
export function mealieImageUrl(id: string, size: MealieImageSize = 'min'): string {
  return `${API_PREFIX}${mealiePaths.image(id, size)}`;
}

export const MEALIE_MAX_QUERY_LENGTH = 100;
export const MEALIE_MAX_SERVINGS = 100;

export const mealieConfigSchema = z.object({ enabled: z.boolean() });
export type MealieConfig = z.infer<typeof mealieConfigSchema>;

export const mealieRecipeSummarySchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  /** Mealie has an image for it (load through `mealieImageUrl`). */
  image: z.boolean(),
  servings: z.number().positive(),
  yield_text: z.string(),
  total_time: z.string(),
  updated_at: z.string(),
});
export type MealieRecipeSummary = z.infer<typeof mealieRecipeSummarySchema>;

export const mealieRecipeListSchema = z.object({
  page: z.number().int().positive(),
  per_page: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  total_pages: z.number().int().nonnegative(),
  items: z.array(mealieRecipeSummarySchema),
});
export type MealieRecipeList = z.infer<typeof mealieRecipeListSchema>;

/** mealie: from Mealie's nutrition block; estimate: AI estimate of the ingredient list. */
export const mealieNutritionSourceSchema = z.enum(['mealie', 'estimate']);
export type MealieNutritionSource = z.infer<typeof mealieNutritionSourceSchema>;

export const mealieRecipeSchema = mealieRecipeSummarySchema.extend({
  /** How the servings were determined: Mealie's number, its yield text, the default 1 or the user. */
  servings_source: z.enum(['mealie', 'yield', 'default', 'user']),
  /** Servings according to Mealie (before a user override). */
  mealie_servings: z.number().positive(),
  ingredients: z.array(z.string()),
  nutrition_source: mealieNutritionSourceSchema.nullable(),
  nutrients_total: nutrientSetSchema.nullable(),
  nutrients_per_serving: nutrientSetSchema.nullable(),
  estimate: z
    .object({
      cached: z.boolean(),
      notes: z.string(),
      items: z.array(z.object({ name: z.string(), grams: z.number() })),
    })
    .nullable(),
  /** German message when no nutrients could be determined. */
  estimate_error: z.string().nullable(),
  /** "In Mealie öffnen" link ('' when MEALIE_PUBLIC_URL is not set). */
  mealie_url: z.string(),
});
export type MealieRecipe = z.infer<typeof mealieRecipeSchema>;

/** The diary entry for `portions` servings of a Mealie recipe (input method "recipe"). */
export function mealieRecipeEntry(
  recipe: Pick<MealieRecipe, 'name' | 'nutrients_per_serving'>,
  portions: number,
  target: LogTarget,
): LogEntryDraft {
  if (!recipe.nutrients_per_serving) throw new Error('recipe without nutrients');
  return portionEntry(
    { name: recipe.name, nutrients_per_serving: recipe.nutrients_per_serving },
    portions,
    target,
  );
}
