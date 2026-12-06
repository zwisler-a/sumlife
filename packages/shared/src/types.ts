/**
 * Core contract types (docs/architecture.md → "Shared types").
 * Record types for every collection are inferred from the zod schemas in schemas.ts.
 */

export type NutrientSet = {
  kcal: number;
  kj: number;
  protein_g: number;
  carbs_g: number;
  sugar_g: number;
  fat_g: number;
  sat_fat_g: number;
  fibre_g: number;
  salt_g: number;
  micros?: Record<string, number>; // e.g. { vitamin_c_mg: 12 }
};

export type Meal = 'breakfast' | 'lunch' | 'dinner' | 'snacks';
export type Unit = 'g' | 'ml' | 'piece' | 'serving';
export type InputMethod =
  | 'search'
  | 'barcode'
  | 'photo'
  | 'text'
  | 'voice'
  | 'quick_add'
  | 'copy'
  | 'recipe'
  | 'template';
export type FoodSource = 'off' | 'usda' | 'user' | 'ai';
export type Serving = { label: string; grams: number };
export type SyncFields = { id: string; owner: string; modified_at: number; deleted: boolean };

/** Calendar date in the user's local time zone, `YYYY-MM-DD`. */
export type LocalDate = string;

export const MEALS: readonly Meal[] = ['breakfast', 'lunch', 'dinner', 'snacks'] as const;
export const UNITS: readonly Unit[] = ['g', 'ml', 'piece', 'serving'] as const;
export const INPUT_METHODS: readonly InputMethod[] = [
  'search',
  'barcode',
  'photo',
  'text',
  'voice',
  'quick_add',
  'copy',
  'recipe',
  'template',
] as const;
export const FOOD_SOURCES: readonly FoodSource[] = ['off', 'usda', 'user', 'ai'] as const;

/** PocketBase collections that are synced to Dexie (sync protocol, T03). */
export const SYNCED_COLLECTIONS = [
  'profiles',
  'targets',
  'foods',
  'recipes',
  'meal_templates',
  'log_entries',
  'weight_entries',
  'water_entries',
  'reminders',
  'activity_days',
  'workouts',
] as const;
export type SyncedCollection = (typeof SYNCED_COLLECTIONS)[number];

/** Every collection created by the T01 migrations (besides the built-in superusers). */
export const ALL_COLLECTIONS = [
  'users',
  'households',
  ...SYNCED_COLLECTIONS,
  'push_subscriptions',
  'invites',
  'share_links',
] as const;
export type CollectionName = (typeof ALL_COLLECTIONS)[number];
