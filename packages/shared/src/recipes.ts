/**
 * Recipes, saved meals (meal templates) and custom foods (T08, DB-3/DB-4/DB-5).
 * Pure logic: building records and log entries from them. No I/O.
 */
import {
  completeEnergy,
  emptyNutrients,
  multiplyNutrients,
  nutrientsPerServing,
  scaleNutrients,
  sumNutrients,
  totalOfIngredients,
  NUTRIENT_KEYS,
} from './nutrition';
import type { AiLabelResult } from './api';
import { normalizeFoodFlags, type FlaggedFood } from './flags';
import type {
  FoodRecord,
  LogEntryRecord,
  MealTemplateItem,
  MealTemplateRecord,
  RecipeItem,
  RecipeRecord,
} from './schemas';
import type { Meal, NutrientSet, Serving } from './types';

/** Fields of a log entry that the caller supplies (everything except sync/system fields). */
export type LogEntryDraft = Omit<
  LogEntryRecord,
  'id' | 'owner' | 'modified_at' | 'deleted' | 'created' | 'updated'
>;

export type LogTarget = { date: string; meal: Meal; logged_at: number };

// ------------------------------------------------------------------------------- recipes

/** Total weight (g/ml) of all ingredients. */
export function recipeTotalGrams(items: readonly Pick<RecipeItem, 'grams'>[]): number {
  return items.reduce((sum, i) => sum + i.grams, 0);
}

/** Nutrients of the whole recipe. */
export function recipeTotals(items: readonly RecipeItem[]): NutrientSet {
  return totalOfIngredients(items);
}

/** Nutrients per serving (empty set for a recipe without ingredients). */
export function recipePerServing(items: readonly RecipeItem[], yieldServings: number): NutrientSet {
  if (items.length === 0) return emptyNutrients();
  return nutrientsPerServing(items, yieldServings);
}

/** Validation errors of a recipe draft, as German-independent codes. */
export type RecipeIssue = 'name' | 'yield' | 'items' | 'grams';

export function validateRecipe(draft: {
  name: string;
  yield_servings: number | null;
  items: readonly { grams: number | null }[];
}): RecipeIssue[] {
  const issues: RecipeIssue[] = [];
  if (draft.name.trim() === '') issues.push('name');
  if (draft.yield_servings === null || !(draft.yield_servings > 0)) issues.push('yield');
  if (draft.items.length === 0) issues.push('items');
  if (draft.items.some((i) => i.grams === null || !(i.grams > 0))) issues.push('grams');
  return issues;
}

/** An ingredient snapshot from a food (nutrients are copied so the recipe stays stable). */
export function recipeItemFromFood(
  food: Pick<FoodRecord, 'id' | 'name_de' | 'brand' | 'nutrients_per_100'> & FlaggedFood,
  grams: number,
): RecipeItem {
  const name = food.brand ? `${food.name_de} (${food.brand})` : food.name_de;
  const item: RecipeItem = {
    food_id: food.id,
    name,
    grams,
    nutrients_per_100: food.nutrients_per_100,
  };
  // allergen/diet flags are snapshotted too (NUT-7); left out when unknown
  if (food.allergens) item.allergens = [...food.allergens];
  if (food.diet_flags) item.diet_flags = [...food.diet_flags];
  return item;
}

/** Log entry for `portions` servings of a recipe (input method "recipe"). */
export function recipePortionEntry(
  recipe: Pick<RecipeRecord, 'id' | 'name' | 'yield_servings' | 'items' | 'nutrients_per_serving'>,
  portions: number,
  target: LogTarget,
): LogEntryDraft {
  if (!Number.isFinite(portions) || portions <= 0) {
    throw new RangeError(`invalid portions: ${portions}`);
  }
  const perServing =
    recipe.items.length > 0
      ? recipePerServing(recipe.items, recipe.yield_servings)
      : (recipe.nutrients_per_serving ?? emptyNutrients());
  const gramsPerServing = recipeTotalGrams(recipe.items) / recipe.yield_servings;
  return {
    date: target.date,
    meal: target.meal,
    logged_at: target.logged_at,
    food: '',
    recipe: recipe.id,
    name: recipe.name,
    quantity: portions,
    unit: 'serving',
    grams: gramsPerServing * portions,
    nutrients: multiplyNutrients(perServing, portions),
    input_method: 'recipe',
  };
}

// --------------------------------------------------------------------------- meal templates

/** Template items from logged entries (a snapshot of what was eaten). */
export function templateItemsFromEntries(
  entries: readonly Pick<
    LogEntryRecord,
    'food' | 'recipe' | 'name' | 'quantity' | 'unit' | 'grams' | 'nutrients'
  >[],
): MealTemplateItem[] {
  return entries
    .filter((e) => e.quantity > 0)
    .map((e) => ({
      food_id: e.food,
      name: e.name,
      quantity: e.quantity,
      unit: e.unit,
      grams: e.grams,
      nutrients: e.nutrients,
    }));
}

/** Nutrients of all template items together. */
export function templateTotals(items: readonly Pick<MealTemplateItem, 'nutrients'>[]): NutrientSet {
  return sumNutrients(items.map((i) => i.nutrients));
}

/** Log entries for logging a saved meal (input method "template"), one per item. */
export function entriesFromTemplate(
  template: Pick<MealTemplateRecord, 'items'>,
  target: LogTarget,
): LogEntryDraft[] {
  return template.items.map((item) => ({
    date: target.date,
    meal: target.meal,
    logged_at: target.logged_at,
    food: item.food_id,
    recipe: '',
    name: item.name,
    quantity: item.quantity,
    unit: item.unit,
    grams: item.grams,
    nutrients: item.nutrients,
    input_method: 'template',
  }));
}

// ----------------------------------------------------------------------------- custom foods

/** Editable state of the custom food form (per 100 g/ml; null = empty field). */
export type CustomFoodDraft = {
  name_de: string;
  brand: string;
  barcode: string;
  base_unit: 'g' | 'ml';
  nutrients: Record<(typeof NUTRIENT_KEYS)[number], number | null>;
  servings: { label: string; grams: number | null }[];
  /** NUT-7: allergen keys (flags.ts) the user ticked; empty = unknown. */
  allergens: string[];
  /** NUT-7: diet flag keys (vegan, vegetarisch, glutenfrei, laktosefrei, bio); empty = unknown. */
  diet_flags: string[];
};

export function emptyCustomFoodDraft(): CustomFoodDraft {
  return {
    name_de: '',
    brand: '',
    barcode: '',
    base_unit: 'g',
    nutrients: {
      kcal: null,
      kj: null,
      protein_g: null,
      carbs_g: null,
      sugar_g: null,
      fat_g: null,
      sat_fat_g: null,
      fibre_g: null,
      salt_g: null,
    },
    servings: [],
    allergens: [],
    diet_flags: [],
  };
}

function nutrientsToDraft(n: NutrientSet): CustomFoodDraft['nutrients'] {
  const out = emptyCustomFoodDraft().nutrients;
  for (const key of NUTRIENT_KEYS) out[key] = n[key];
  return out;
}

/**
 * Prefill from a nutrition label read by Gemini (`/ai/label`, T11 opens the form with it).
 * Values the label did not contain stay empty only for energy when both kcal and kJ are 0.
 */
export function customFoodDraftFromLabel(
  label: AiLabelResult,
  extra: { barcode?: string } = {},
): CustomFoodDraft {
  const n = completeEnergy(label.nutrients_per_100);
  const nutrients = nutrientsToDraft(n);
  if (n.kcal <= 0 && n.kj <= 0) {
    nutrients.kcal = null;
    nutrients.kj = null;
  }
  return {
    name_de: label.name_de ?? '',
    brand: label.brand ?? '',
    barcode: extra.barcode ?? '',
    base_unit: label.base_unit,
    nutrients,
    servings: (label.servings ?? []).map((s) => ({ label: s.label, grams: s.grams })),
    ...draftFlags(label),
  };
}

function draftFlags(food: FlaggedFood): Pick<CustomFoodDraft, 'allergens' | 'diet_flags'> {
  const flags = normalizeFoodFlags(food);
  return { allergens: flags.allergens ?? [], diet_flags: flags.diet_flags ?? [] };
}

/** Draft for editing an existing custom food. */
export function customFoodDraftFromFood(food: FoodRecord): CustomFoodDraft {
  return {
    name_de: food.name_de,
    brand: food.brand,
    barcode: food.barcode,
    base_unit: food.base_unit,
    nutrients: nutrientsToDraft(food.nutrients_per_100),
    servings: (food.servings ?? []).map((s) => ({ label: s.label, grams: s.grams })),
    ...draftFlags(food),
  };
}

export type CustomFoodIssue =
  'name' | 'energy' | 'macros' | 'subtotal' | 'barcode' | 'serving_label' | 'serving_grams';

/** Plausibility checks for the form (per 100 g/ml). */
export function validateCustomFood(
  draft: CustomFoodDraft,
  isValidBarcode: (code: string) => boolean,
): CustomFoodIssue[] {
  const issues: CustomFoodIssue[] = [];
  const n = draft.nutrients;
  if (draft.name_de.trim() === '') issues.push('name');
  if ((n.kcal ?? 0) <= 0 && (n.kj ?? 0) <= 0) {
    // zero-energy foods (water, tea) are allowed only when all macros are zero too
    const anyMacro = (['protein_g', 'carbs_g', 'fat_g'] as const).some((k) => (n[k] ?? 0) > 0);
    if (anyMacro || (n.kcal === null && n.kj === null)) issues.push('energy');
  }
  const macros = (n.protein_g ?? 0) + (n.carbs_g ?? 0) + (n.fat_g ?? 0) + (n.fibre_g ?? 0);
  if (macros + (n.salt_g ?? 0) > 100) issues.push('macros');
  if ((n.sugar_g ?? 0) > (n.carbs_g ?? 0) || (n.sat_fat_g ?? 0) > (n.fat_g ?? 0)) {
    issues.push('subtotal');
  }
  const code = draft.barcode.trim();
  if (code !== '' && !isValidBarcode(code)) issues.push('barcode');
  if (draft.servings.some((s) => s.label.trim() === '')) issues.push('serving_label');
  if (draft.servings.some((s) => s.grams === null || !(s.grams > 0))) issues.push('serving_grams');
  return issues;
}

/** Nutrients per 100 from the draft (empty fields = 0, missing kcal/kJ derived). */
export function customFoodNutrients(draft: CustomFoodDraft): NutrientSet {
  const n = emptyNutrients();
  for (const key of NUTRIENT_KEYS) n[key] = draft.nutrients[key] ?? 0;
  return completeEnergy(n);
}

/** Food record fields for a custom food (source "user"); the caller adds id/sync fields. */
export function customFoodFields(draft: CustomFoodDraft, normalizedBarcode = draft.barcode.trim()) {
  const servings: Serving[] = draft.servings.map((s) => ({
    label: s.label.trim(),
    grams: s.grams ?? 0,
  }));
  return {
    source: 'user' as const,
    source_id: '',
    barcode: normalizedBarcode,
    name_de: draft.name_de.trim(),
    brand: draft.brand.trim(),
    base_unit: draft.base_unit,
    nutrients_per_100: customFoodNutrients(draft),
    servings,
    // NUT-7: the user's own flags; nothing ticked stays null (unknown, never a conflict)
    ...normalizeFoodFlags(draft),
    image_url: '',
    verified: false,
    // the server builds the normalised search text (T04 hook)
    search_text: '',
  };
}

/** Nutrients for `grams` of a food, kept here so recipe/template code needs one import. */
export function nutrientsForGrams(per100: NutrientSet, grams: number): NutrientSet {
  return scaleNutrients(per100, grams);
}
