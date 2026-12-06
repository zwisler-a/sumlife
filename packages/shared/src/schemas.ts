/**
 * zod schemas for every PocketBase collection (docs/architecture.md → "PocketBase collections").
 * Field names match the collections exactly so records can move between Dexie, PocketBase and
 * the UI without mapping.
 *
 * Conventions (ADR-0014):
 * - calendar dates (`date`, `valid_from`, `from_date`, …) are text `YYYY-MM-DD`
 * - instants in synced collections (`logged_at`, `measured_at`, `start`, `end`) are epoch ms numbers
 * - instants in server-only collections (`expires_at`) are PocketBase datetime strings
 */
import { z } from 'zod';
import type { NutrientSet, Serving } from './types';

export const recordIdSchema = z.string().regex(/^[a-z0-9]{15}$/, 'invalid record id');
export const localDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
export const localTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:MM');
/** Relation field value: empty string when not set (PocketBase convention). */
export const optionalRelationSchema = z.union([recordIdSchema, z.literal('')]);

const nonNegative = z.number().finite().nonnegative();

export const nutrientSetSchema = z.object({
  kcal: nonNegative,
  kj: nonNegative,
  protein_g: nonNegative,
  carbs_g: nonNegative,
  sugar_g: nonNegative,
  fat_g: nonNegative,
  sat_fat_g: nonNegative,
  fibre_g: nonNegative,
  salt_g: nonNegative,
  micros: z.record(z.string(), nonNegative).optional(),
}) satisfies z.ZodType<NutrientSet>;

export const servingSchema = z.object({
  label: z.string().min(1),
  grams: z.number().finite().positive(),
}) satisfies z.ZodType<Serving>;

export const mealSchema = z.enum(['breakfast', 'lunch', 'dinner', 'snacks']);
export const unitSchema = z.enum(['g', 'ml', 'piece', 'serving']);
export const baseUnitSchema = z.enum(['g', 'ml']);
export const inputMethodSchema = z.enum([
  'search',
  'barcode',
  'photo',
  'text',
  'voice',
  'quick_add',
  'copy',
  'recipe',
  'template',
]);
export const foodSourceSchema = z.enum(['off', 'usda', 'user', 'ai']);

/** System fields PocketBase adds to every record. */
const systemFields = {
  id: recordIdSchema,
  created: z.string().optional(),
  updated: z.string().optional(),
};

/** Sync fields shared by all synced user collections. */
export const syncFieldsSchema = z.object({
  ...systemFields,
  owner: recordIdSchema,
  modified_at: z.number().int().nonnegative(),
  deleted: z.boolean(),
});
const syncFields = syncFieldsSchema.shape;

// ---------------------------------------------------------------- users & households

export const roleSchema = z.enum(['admin', 'member']);

export const userSchema = z.object({
  ...systemFields,
  email: z.string().email().optional(),
  name: z.string(),
  role: roleSchema,
  household: optionalRelationSchema,
  verified: z.boolean().optional(),
});

export const householdSchema = z.object({
  ...systemFields,
  name: z.string(),
});

// ---------------------------------------------------------------- synced collections

export const sexSchema = z.enum(['female', 'male', 'diverse']);
export const activityLevelSchema = z.enum([
  'sedentary',
  'light',
  'moderate',
  'active',
  'very_active',
]);
export const goalSchema = z.enum(['lose', 'maintain', 'gain', 'balanced']);
export const activityAdjustSchema = z.enum(['off', 'half', 'full']);
export const macroModeSchema = z.enum(['grams', 'percent']);
export const dataSourcePreferenceSchema = z.enum(['manual', 'health_connect']);

export const profileSourcesSchema = z.object({
  weight: dataSourcePreferenceSchema.optional(),
  activity: dataSourcePreferenceSchema.optional(),
  /** T14: Health Connect app (package name) weight is read from; '' / missing = every app. */
  weight_app: z.string().optional(),
  /** T14: Health Connect app activity (steps, calories, workouts) is read from. */
  activity_app: z.string().optional(),
});

export const profileSchema = z.object({
  ...syncFields,
  /** 0 = not set (PocketBase number fields are never null). */
  birth_year: z.number().int().nonnegative().max(2100),
  sex: sexSchema.or(z.literal('')),
  height_cm: z.number().nonnegative(),
  activity: activityLevelSchema.or(z.literal('')),
  goal: goalSchema.or(z.literal('')),
  pace_kg_week: z.number().nonnegative(),
  show_calories: z.boolean(),
  no_numbers: z.boolean(),
  activity_adjust: activityAdjustSchema.or(z.literal('')),
  macro_mode: macroModeSchema.or(z.literal('')),
  sources: profileSourcesSchema.nullable(),
  onboarded: z.boolean(),
  /** T02: optional target weight in kg; 0 = not set. Defaults to 0 for older records. */
  target_weight_kg: z.number().nonnegative().default(0),
  /** T12: daily water goal in ml; 0 = default (2 l). Defaults to 0 for older records. */
  water_goal_ml: z.number().nonnegative().default(0),
  /** T12: diet preferences and avoided allergens (see flags.ts); null = none. */
  diet_prefs: z.array(z.string()).nullable().default(null),
  /** T16: separate targets for training and rest days (NUT-9). Defaults to off. */
  training_days: z.boolean().default(false),
  /** T16: manual day types by local date; null = none (automatic everywhere). */
  day_type_overrides: z
    .record(z.string(), z.enum(['training', 'rest']))
    .nullable()
    .default(null),
});

export const dayTypeSchema = z.enum(['all', 'training', 'rest']);

export const targetSchema = z.object({
  ...syncFields,
  valid_from: localDateSchema,
  kcal: nonNegative,
  protein_g: nonNegative,
  carbs_g: nonNegative,
  fat_g: nonNegative,
  fibre_g: nonNegative,
  day_type: dayTypeSchema,
});

export const foodSchema = z.object({
  ...systemFields,
  /** Empty string = global catalog food. */
  owner: optionalRelationSchema,
  modified_at: z.number().int().nonnegative(),
  deleted: z.boolean(),
  source: foodSourceSchema,
  source_id: z.string(),
  barcode: z.string(),
  name_de: z.string().min(1),
  brand: z.string(),
  base_unit: baseUnitSchema,
  nutrients_per_100: nutrientSetSchema,
  servings: z.array(servingSchema).nullable(),
  allergens: z.array(z.string()).nullable(),
  diet_flags: z.array(z.string()).nullable(),
  image_url: z.string(),
  verified: z.boolean(),
  search_text: z.string(),
});

export const recipeItemSchema = z.object({
  food_id: z.string(),
  name: z.string().min(1),
  grams: z.number().finite().positive(),
  nutrients_per_100: nutrientSetSchema,
  /** NUT-7 snapshot of the ingredient's flags; missing/null = unknown (older recipes). */
  allergens: z.array(z.string()).nullable().optional(),
  diet_flags: z.array(z.string()).nullable().optional(),
});

export const recipeSchema = z.object({
  ...syncFields,
  name: z.string().min(1),
  yield_servings: z.number().positive(),
  items: z.array(recipeItemSchema),
  nutrients_per_serving: nutrientSetSchema.nullable(),
  source_url: z.string(),
});

export const mealTemplateItemSchema = z.object({
  food_id: z.string(),
  name: z.string().min(1),
  quantity: z.number().finite().positive(),
  unit: unitSchema,
  grams: z.number().finite().nonnegative(),
  nutrients: nutrientSetSchema,
});

export const mealTemplateSchema = z.object({
  ...syncFields,
  name: z.string().min(1),
  meal: mealSchema,
  items: z.array(mealTemplateItemSchema),
});

export const logEntrySchema = z.object({
  ...syncFields,
  date: localDateSchema,
  meal: mealSchema,
  logged_at: z.number().int().nonnegative(),
  food: optionalRelationSchema,
  recipe: optionalRelationSchema,
  name: z.string().min(1),
  quantity: z.number().finite().nonnegative(),
  unit: unitSchema,
  grams: z.number().finite().nonnegative(),
  nutrients: nutrientSetSchema,
  input_method: inputMethodSchema,
});

export const weightSourceSchema = z.enum(['manual', 'health_connect', 'csv']);

export const weightEntrySchema = z.object({
  ...syncFields,
  measured_at: z.number().int().nonnegative(),
  weight_kg: z.number().positive(),
  /** 0 = not measured. */
  body_fat_pct: z.number().nonnegative(),
  muscle_mass_kg: z.number().nonnegative(),
  source: weightSourceSchema,
  external_id: z.string(),
});

export const waterEntrySchema = z.object({
  ...syncFields,
  date: localDateSchema,
  ml: z.number().positive(),
});

export const reminderSchema = z.object({
  ...syncFields,
  meal: mealSchema,
  local_time: localTimeSchema,
  enabled: z.boolean(),
});

export const activitySourceSchema = z.enum(['manual', 'health_connect']);

export const activityDaySchema = z.object({
  ...syncFields,
  date: localDateSchema,
  active_kcal: nonNegative,
  total_kcal: nonNegative,
  steps: z.number().int().nonnegative(),
  source: activitySourceSchema,
  external_id: z.string(),
});

export const workoutSchema = z.object({
  ...syncFields,
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  type: z.string(),
  kcal: nonNegative,
  distance_m: nonNegative,
  source: activitySourceSchema,
  external_id: z.string(),
});

// ---------------------------------------------------------------- server-only collections

export const pushKeysSchema = z.object({ p256dh: z.string(), auth: z.string() });

export const pushSubscriptionSchema = z.object({
  ...systemFields,
  owner: recordIdSchema,
  endpoint: z.string().url(),
  keys: pushKeysSchema,
  tz: z.string(),
});

export const inviteSchema = z.object({
  ...systemFields,
  code: z.string().min(1),
  created_by: recordIdSchema,
  expires_at: z.string(),
  used_by: optionalRelationSchema,
});

export const shareLinkSchema = z.object({
  ...systemFields,
  owner: recordIdSchema,
  token: z.string().min(1),
  expires_at: z.string(),
  from_date: localDateSchema,
  to_date: localDateSchema,
});

export type UserRecord = z.infer<typeof userSchema>;
export type HouseholdRecord = z.infer<typeof householdSchema>;
export type ProfileRecord = z.infer<typeof profileSchema>;
export type TargetRecord = z.infer<typeof targetSchema>;
export type FoodRecord = z.infer<typeof foodSchema>;
export type RecipeRecord = z.infer<typeof recipeSchema>;
export type RecipeItem = z.infer<typeof recipeItemSchema>;
export type MealTemplateRecord = z.infer<typeof mealTemplateSchema>;
export type MealTemplateItem = z.infer<typeof mealTemplateItemSchema>;
export type LogEntryRecord = z.infer<typeof logEntrySchema>;
export type WeightEntryRecord = z.infer<typeof weightEntrySchema>;
export type WaterEntryRecord = z.infer<typeof waterEntrySchema>;
export type ReminderRecord = z.infer<typeof reminderSchema>;
export type ActivityDayRecord = z.infer<typeof activityDaySchema>;
export type WorkoutRecord = z.infer<typeof workoutSchema>;
export type PushSubscriptionRecord = z.infer<typeof pushSubscriptionSchema>;
export type InviteRecord = z.infer<typeof inviteSchema>;
export type ShareLinkRecord = z.infer<typeof shareLinkSchema>;

/** Schemas keyed by collection name, e.g. for generic validation in the sync engine. */
export const collectionSchemas = {
  users: userSchema,
  households: householdSchema,
  profiles: profileSchema,
  targets: targetSchema,
  foods: foodSchema,
  recipes: recipeSchema,
  meal_templates: mealTemplateSchema,
  log_entries: logEntrySchema,
  weight_entries: weightEntrySchema,
  water_entries: waterEntrySchema,
  reminders: reminderSchema,
  activity_days: activityDaySchema,
  workouts: workoutSchema,
  push_subscriptions: pushSubscriptionSchema,
  invites: inviteSchema,
  share_links: shareLinkSchema,
} as const;
