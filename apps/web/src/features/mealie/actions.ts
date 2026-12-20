// Logging a Mealie recipe (ADR-0088): one local diary entry per log (offline-first like every
// other entry; synced by the engine). Nutrients come from the server's recipe detail.
import {
  mealieRecipeEntry,
  multiplyNutrients,
  roundNutrients,
  type LogEntryRecord,
  type LogTarget,
  type MealieRecipe,
  type NutrientSet,
} from '@sumlife/shared';
import type { RepoFactory } from '../../data';

/**
 * Per-serving nutrients when the recipe makes `servings` servings. The recipe total does not
 * depend on the servings count, so changing it needs no new request.
 */
export function perServing(
  recipe: Pick<MealieRecipe, 'nutrients_total'>,
  servings: number,
): NutrientSet | null {
  if (!recipe.nutrients_total || !(servings > 0)) return null;
  return roundNutrients(multiplyNutrients(recipe.nutrients_total, 1 / servings));
}

/** Logs `portions` portions of a recipe that makes `servings` servings; returns the entry. */
export async function logMealieRecipe(
  repo: RepoFactory,
  recipe: Pick<MealieRecipe, 'name' | 'nutrients_total'>,
  servings: number,
  portions: number,
  target: LogTarget,
): Promise<LogEntryRecord> {
  const nutrients = perServing(recipe, servings);
  if (!nutrients) throw new Error('recipe without nutrients');
  const draft = mealieRecipeEntry(
    { name: recipe.name, nutrients_per_serving: nutrients },
    portions,
    target,
  );
  // the entry stores rounded values like every other entry
  return repo('log_entries').put({ ...draft, nutrients: roundNutrients(draft.nutrients) });
}
