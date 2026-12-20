// Custom foods (T08, DB-3): data actions and the prefill API used by other features.
import {
  customFoodDraftFromLabel,
  customFoodFields,
  normalizeBarcode,
  type AiLabelResult,
  type CustomFoodDraft,
  type FoodRecord,
} from '@sumlife/shared';
import type { RepoFactory, Repository } from '../../data';

/** Route of the custom food form (new). Edit: `customFoodEditPath(id)`. */
export const CUSTOM_FOOD_NEW_PATH = '/lebensmittel/neu';
export const customFoodEditPath = (id: string) => `/lebensmittel/${id}`;
/** List of own foods in Einstellungen (ADR-0089); the form returns here by default. */
export const OWN_FOODS_PATH = '/einstellungen/lebensmittel';

/** Navigation state understood by the custom food page. */
export type CustomFoodLocationState = {
  /** Form prefill, e.g. from a nutrition label read by Gemini. */
  prefill?: CustomFoodDraft;
  /** True when the values come from a label photo (shows a "please check" hint). */
  fromLabel?: boolean;
  /** Where to go after saving/cancelling (default: Vorlagen → Lebensmittel). */
  returnTo?: string;
};

/**
 * Prefill API: where to navigate to open the custom food form, optionally prefilled from an
 * `AiLabelResult` (T11) or an unknown barcode (T07).
 *
 * ```ts
 * const { pathname, state } = customFoodFormLocation({ label, barcode, returnTo: '/' });
 * navigate(pathname, { state });
 * ```
 * After saving, the page navigates to `returnTo` with `{ createdFoodId }` in the location state.
 */
export function customFoodFormLocation(
  options: { label?: AiLabelResult; barcode?: string; returnTo?: string } = {},
): { pathname: string; state: CustomFoodLocationState } {
  const state: CustomFoodLocationState = {};
  if (options.label) {
    state.prefill = customFoodDraftFromLabel(options.label, { barcode: options.barcode });
    state.fromLabel = true;
  } else if (options.barcode) {
    state.prefill = { ...customFoodDraftFromLabel(emptyLabel()), barcode: options.barcode };
  }
  if (options.returnTo) state.returnTo = options.returnTo;
  return { pathname: CUSTOM_FOOD_NEW_PATH, state };
}

function emptyLabel(): AiLabelResult {
  return {
    base_unit: 'g',
    nutrients_per_100: {
      kcal: 0,
      kj: 0,
      protein_g: 0,
      carbs_g: 0,
      sugar_g: 0,
      fat_g: 0,
      sat_fat_g: 0,
      fibre_g: 0,
      salt_g: 0,
    },
  };
}

/** Barcode check used by the form: empty or a valid retail code. */
export function isValidBarcodeInput(code: string): boolean {
  return normalizeBarcode(code) !== null;
}

/** Creates (no id) or updates a custom food owned by the user. */
export async function saveCustomFood(
  repo: RepoFactory,
  draft: CustomFoodDraft,
  id?: string,
): Promise<FoodRecord> {
  const raw = draft.barcode.trim();
  const barcode = raw === '' ? '' : (normalizeBarcode(raw)?.code ?? raw);
  const fields = customFoodFields(draft, barcode);
  const existing = id ? await repo('foods').get(id) : undefined;
  return repo('foods').put({
    ...(id ? { id } : {}),
    ...fields,
    // allergens/diet flags come from the form (prefilled from the food); keep the image
    image_url: existing?.image_url ?? fields.image_url,
  });
}

/** The user's own custom foods (local), newest first. */
export async function ownFoods(repo: Repository<'foods'>, userId: string): Promise<FoodRecord[]> {
  const foods = await repo.byIndex('owner', userId);
  return foods.sort((a, b) => b.modified_at - a.modified_at);
}
