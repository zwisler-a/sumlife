// Data actions for recipes and saved meals (T08). All writes go through the local repositories
// (Dexie first, synced by the engine). Exported so other features (T07 Heute, add sheet) can reuse
// them without the UI.
import {
  entriesFromTemplate,
  recipePerServing,
  recipePortionEntry,
  templateItemsFromEntries,
  toLocalDate,
  type LogEntryRecord,
  type LogTarget,
  type Meal,
  type MealTemplateRecord,
  type RecipeItem,
  type RecipeRecord,
} from '@sumlife/shared';
import type { RepoFactory } from '../../data';

export type RecipeInput = {
  id?: string;
  name: string;
  yield_servings: number;
  items: RecipeItem[];
  source_url?: string;
};

/** Creates or updates a recipe; stores the per-serving nutrients alongside the ingredients. */
export async function saveRecipe(repo: RepoFactory, input: RecipeInput): Promise<RecipeRecord> {
  const existing = input.id ? await repo('recipes').get(input.id) : undefined;
  return repo('recipes').put({
    ...(input.id ? { id: input.id } : {}),
    name: input.name.trim(),
    yield_servings: input.yield_servings,
    items: input.items,
    nutrients_per_serving: recipePerServing(input.items, input.yield_servings),
    source_url: input.source_url ?? existing?.source_url ?? '',
  });
}

/** Logs `portions` servings of a recipe into the diary. */
export function logRecipePortion(
  repo: RepoFactory,
  recipe: RecipeRecord,
  portions: number,
  target: LogTarget,
): Promise<LogEntryRecord> {
  return repo('log_entries').put(recipePortionEntry(recipe, portions, target));
}

/** Diary entries of one meal on one date, in logging order. */
export async function entriesOfMeal(
  repo: RepoFactory,
  date: string,
  meal: Meal,
): Promise<LogEntryRecord[]> {
  const entries = await repo('log_entries').byIndex('[date+meal]', [date, meal]);
  return entries.sort((a, b) => a.logged_at - b.logged_at);
}

/** Saves the current entries of a meal as a template ("save current meal from Heute"). */
export async function saveMealTemplate(
  repo: RepoFactory,
  input: { name: string; meal: Meal; entries: readonly LogEntryRecord[] },
): Promise<MealTemplateRecord> {
  const items = templateItemsFromEntries(input.entries);
  if (items.length === 0) throw new Error('meal template needs at least one entry');
  return repo('meal_templates').put({ name: input.name.trim(), meal: input.meal, items });
}

/** Logs every item of a saved meal ("one tap"); returns the created entries (for undo). */
export async function logMealTemplate(
  repo: RepoFactory,
  template: Pick<MealTemplateRecord, 'items'>,
  target: LogTarget,
): Promise<LogEntryRecord[]> {
  const logs = repo('log_entries');
  const created: LogEntryRecord[] = [];
  for (const draft of entriesFromTemplate(template, target)) created.push(await logs.put(draft));
  return created;
}

/** Log target "now": today's local date, the given meal and the current time. */
export function nowTarget(meal: Meal, now: Date = new Date()): LogTarget {
  return { date: toLocalDate(now), meal, logged_at: now.getTime() };
}

/** Undo for a one-tap log: soft-deletes the given entries. */
export async function undoEntries(
  repo: RepoFactory,
  entries: readonly Pick<LogEntryRecord, 'id'>[],
): Promise<void> {
  for (const e of entries) await repo('log_entries').softDelete(e.id);
}

/** Meal that fits a time of day (default for "Eintragen" dialogs). */
export function mealForTime(date: Date = new Date()): Meal {
  const minutes = date.getHours() * 60 + date.getMinutes();
  if (minutes < 10 * 60 + 30) return 'breakfast';
  if (minutes < 14 * 60 + 30) return 'lunch';
  if (minutes < 17 * 60 + 30) return 'snacks';
  return 'dinner';
}

/** Sort helper: case-insensitive German name order. */
export function byName<T extends { name: string }>(a: T, b: T): number {
  return a.name.localeCompare(b.name, 'de');
}
