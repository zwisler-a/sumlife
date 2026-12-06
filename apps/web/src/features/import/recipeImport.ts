// Recipe import from a URL (DB-6, T16): ingredient rows of an imported draft, food matching via
// the food search, and the recipe items the user confirmed.
import {
  ingredientGrams,
  parseIngredientLine,
  recipeItemFromFood,
  type FoodRecord,
  type ParsedIngredient,
  type RecipeItem,
} from '@sumlife/shared';
import { searchFoods } from '../../api/sumlife';
import { mergeFoodResults } from '../recipes/FoodPicker';

/** Candidates offered per ingredient. */
export const CANDIDATE_LIMIT = 5;

export type IngredientRow = {
  key: string;
  parsed: ParsedIngredient;
  /** undefined while searching. */
  candidates: FoodRecord[] | undefined;
  /** Chosen food id; '' = not taken over. */
  foodId: string;
  grams: number | null;
  /** True once the user typed grams (a food change no longer recomputes them). */
  gramsEdited: boolean;
};

export function initialRows(lines: readonly string[]): IngredientRow[] {
  return lines.map((text, i) => ({
    key: `${i}`,
    parsed: parseIngredientLine(text),
    candidates: undefined,
    foodId: '',
    grams: null,
    gramsEdited: false,
  }));
}

/** Applies search results to a row: the best match is preselected (the user confirms it). */
export function withCandidates(row: IngredientRow, candidates: FoodRecord[]): IngredientRow {
  const first = candidates[0];
  return {
    ...row,
    candidates,
    foodId: row.foodId || first?.id || '',
    grams: row.gramsEdited ? row.grams : ingredientGrams(row.parsed, first ?? null),
  };
}

/** Selects another food (or '' to skip); grams follow unless the user edited them. */
export function selectFood(row: IngredientRow, food: FoodRecord | null): IngredientRow {
  const candidates = row.candidates ?? [];
  const list =
    food && !candidates.some((c) => c.id === food.id) ? [food, ...candidates] : candidates;
  return {
    ...row,
    candidates: list,
    foodId: food?.id ?? '',
    grams: row.gramsEdited ? row.grams : ingredientGrams(row.parsed, food),
  };
}

export function selectedFood(row: IngredientRow): FoodRecord | undefined {
  return row.foodId ? row.candidates?.find((c) => c.id === row.foodId) : undefined;
}

/** Rows with a food and grams > 0 become recipe items. */
export function confirmedItems(rows: readonly IngredientRow[]): RecipeItem[] {
  const items: RecipeItem[] = [];
  for (const row of rows) {
    const food = selectedFood(row);
    if (food && row.grams !== null && row.grams > 0)
      items.push(recipeItemFromFood(food, row.grams));
  }
  return items;
}

/** Search candidates for one ingredient: own foods (local) first, then server results. */
export async function findCandidates(
  parsed: ParsedIngredient,
  localFoods: readonly FoodRecord[],
  userId: string,
  search: (q: string, limit: number) => Promise<FoodRecord[]> = (q, limit) => searchFoods(q, limit),
): Promise<FoodRecord[]> {
  const query = parsed.name.trim().slice(0, 100);
  if (!query) return [];
  let server: FoodRecord[] = [];
  let available = true;
  try {
    server = await search(query, CANDIDATE_LIMIT);
  } catch {
    available = false;
  }
  return mergeFoodResults(query, localFoods, server, userId, available, CANDIDATE_LIMIT);
}
