/**
 * Vorlagen (saved food sets, collection `meal_templates`) and custom foods (T08, DB-3/DB-5).
 * Pure logic: building records and log entries from them. No I/O.
 */
import {
  completeEnergy,
  emptyNutrients,
  multiplyNutrients,
  sumNutrients,
  NUTRIENT_KEYS,
} from './nutrition';
import type { AiLabelResult } from './api';
import { normalizeFoodFlags, type FlaggedFood } from './flags';
import type { FoodRecord, LogEntryRecord, MealTemplateItem, MealTemplateRecord } from './schemas';
import type { InputMethod, NutrientSet, Serving } from './types';

/** Fields of a log entry that the caller supplies (everything except sync/system fields). */
export type LogEntryDraft = Omit<
  LogEntryRecord,
  'id' | 'owner' | 'modified_at' | 'deleted' | 'created' | 'updated'
>;

export type LogTarget = { date: string; logged_at: number };

// ------------------------------------------------------------------------------ portions

/** Something eaten by the serving: a name and its nutrients (and weight) per serving. */
export type PortionSource = {
  name: string;
  nutrients_per_serving: NutrientSet;
  /** Weight of one serving in g/ml; 0 or missing = unknown. */
  grams_per_serving?: number;
};

/**
 * Log entry for `portions` servings of a dish with known per-serving nutrients (unit "serving",
 * nutrients snapshotted on the entry). Not tied to a collection: Sumlife's own recipes were
 * removed (ADR-0086); a dish from an external recipe source (Mealie) can be logged with it.
 */
export function portionEntry(
  source: PortionSource,
  portions: number,
  target: LogTarget,
  input_method: InputMethod = 'recipe',
): LogEntryDraft {
  if (!Number.isFinite(portions) || portions <= 0) {
    throw new RangeError(`invalid portions: ${portions}`);
  }
  const grams = source.grams_per_serving;
  return {
    date: target.date,
    logged_at: target.logged_at,
    food: '',
    name: source.name.trim(),
    quantity: portions,
    unit: 'serving',
    grams: grams && grams > 0 ? grams * portions : 0,
    nutrients: multiplyNutrients(source.nutrients_per_serving, portions),
    input_method,
  };
}

// --------------------------------------------------------------------------- Vorlagen (templates)

/** Template items from logged entries (a snapshot of what was eaten). */
export function templateItemsFromEntries(
  entries: readonly Pick<
    LogEntryRecord,
    'food' | 'name' | 'quantity' | 'unit' | 'grams' | 'nutrients'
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

/** Log entries for logging a Vorlage (input method "template"), one per item. */
export function entriesFromTemplate(
  template: Pick<MealTemplateRecord, 'items'>,
  target: LogTarget,
): LogEntryDraft[] {
  return template.items.map((item) => ({
    date: target.date,
    logged_at: target.logged_at,
    food: item.food_id,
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
