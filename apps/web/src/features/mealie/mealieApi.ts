// Read-only Mealie routes (ADR-0088): config, recipe list/search, recipe detail, images.
import {
  mealieConfigSchema,
  mealieImageUrl,
  mealiePaths,
  mealieRecipeListSchema,
  mealieRecipeSchema,
  type MealieImageSize,
  type MealieRecipe,
  type MealieRecipeList,
} from '@sumlife/shared';
import { sumlifeRequest } from '../../api/sumlife';
import { pb } from '../../api/pocketbase';

/** GET /api/sumlife/mealie/config — whether the server has Mealie set up. */
export async function getMealieConfig(): Promise<boolean> {
  const config = await sumlifeRequest(mealiePaths.config, mealieConfigSchema, {
    method: 'GET',
    requestKey: null,
  });
  return config.enabled;
}

/** GET /api/sumlife/mealie/recipes — search (empty = all), paged, sorted by name. */
export function searchMealieRecipes(
  query: string,
  page = 1,
  perPage = 20,
  signal?: AbortSignal,
): Promise<MealieRecipeList> {
  const params = new URLSearchParams({ page: String(page), per_page: String(perPage) });
  if (query.trim()) params.set('q', query.trim());
  return sumlifeRequest(`${mealiePaths.recipes}?${params.toString()}`, mealieRecipeListSchema, {
    method: 'GET',
    requestKey: null,
    signal,
  });
}

/** Preview uses only Mealie or cached values; estimation requires an explicit request. */
export function getMealieRecipe(
  slug: string,
  { servings, estimate = false }: { servings?: number; estimate?: boolean } = {},
): Promise<MealieRecipe> {
  const params = new URLSearchParams();
  if (servings) params.set('servings', String(servings));
  if (estimate) params.set('estimate', 'true');
  const query = params.toString();
  return sumlifeRequest(
    `${mealiePaths.recipe(slug)}${query ? `?${query}` : ''}`,
    mealieRecipeSchema,
    {
      method: 'GET',
      requestKey: null,
    },
  );
}

/**
 * A recipe image as an object URL. The image route needs the PocketBase auth header, which an
 * <img src> cannot send, so it is fetched here (the browser HTTP cache honours the route's
 * Cache-Control). The caller revokes the URL.
 */
export async function fetchMealieImage(
  id: string,
  size: MealieImageSize,
  signal?: AbortSignal,
): Promise<string> {
  const res = await fetch(pb.buildURL(mealieImageUrl(id, size)), {
    headers: { Authorization: pb.authStore.token },
    signal,
  });
  if (!res.ok) throw new Error(`image ${res.status}`);
  const type = res.headers.get('content-type') ?? '';
  if (!type.startsWith('image/')) throw new Error('not an image');
  return URL.createObjectURL(await res.blob());
}
