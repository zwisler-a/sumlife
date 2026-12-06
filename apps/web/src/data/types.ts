import {
  activityDaySchema,
  foodSchema,
  logEntrySchema,
  mealTemplateSchema,
  profileSchema,
  recipeSchema,
  reminderSchema,
  targetSchema,
  waterEntrySchema,
  weightEntrySchema,
  workoutSchema,
  type ActivityDayRecord,
  type FoodRecord,
  type LogEntryRecord,
  type MealTemplateRecord,
  type ProfileRecord,
  type RecipeRecord,
  type ReminderRecord,
  type SyncedCollection,
  type TargetRecord,
  type WaterEntryRecord,
  type WeightEntryRecord,
  type WorkoutRecord,
} from '@sumlife/shared';

export { SYNCED_COLLECTIONS, type SyncedCollection } from '@sumlife/shared';

/** Server record type per synced collection. */
export type SyncedRecordMap = {
  profiles: ProfileRecord;
  targets: TargetRecord;
  foods: FoodRecord;
  recipes: RecipeRecord;
  meal_templates: MealTemplateRecord;
  log_entries: LogEntryRecord;
  weight_entries: WeightEntryRecord;
  water_entries: WaterEntryRecord;
  reminders: ReminderRecord;
  activity_days: ActivityDayRecord;
  workouts: WorkoutRecord;
};

export type SyncedRecord<C extends SyncedCollection> = SyncedRecordMap[C];

/** Local-only bookkeeping fields stored next to the record fields in Dexie. */
export type LocalFields = {
  /** 1 = has local changes not yet pushed. Indexed. */
  dirty: 0 | 1;
  /** 1 = the server is known to have this record (push uses update instead of create). */
  on_server: 0 | 1;
};

export type LocalRecord<C extends SyncedCollection> = SyncedRecord<C> & LocalFields;

/** Fields the repository fills in on every write. */
type ManagedField = 'owner' | 'modified_at' | 'deleted' | 'created' | 'updated';

/** Input for `repo(c).put()`: the record without managed fields; `id` optional for new records. */
export type RecordInput<C extends SyncedCollection> = Omit<SyncedRecord<C>, ManagedField | 'id'> & {
  id?: string;
};

/** zod schema per collection (writes are validated before they reach Dexie). */
export const RECORD_SCHEMAS = {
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
} as const satisfies Record<SyncedCollection, unknown>;
