// Data actions for recipes and Vorlagen (templates, T08). All writes go through the local repositories
// (Dexie first, synced by the engine). Exported so other features (T07 Heute, add sheet) can reuse
// them without the UI.
import {
  combineDateTime,
  entriesFromTemplate,
  recipePerServing,
  recipePortionEntry,
  templateItemsFromEntries,
  toLocalDate,
  type LogEntryRecord,
  type LogTarget,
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

/**
 * Saves selected diary entries as a Vorlage (DB-5, ADR-0070): a named set of foods, picked on
 * Heute via "Als Vorlage speichern". Items keep the entries' chronological order.
 */
export async function saveTemplate(
  repo: RepoFactory,
  input: { name: string; entries: readonly LogEntryRecord[] },
): Promise<MealTemplateRecord> {
  const ordered = [...input.entries].sort((a, b) => a.logged_at - b.logged_at);
  const items = templateItemsFromEntries(ordered);
  if (items.length === 0) throw new Error('a template needs at least one entry');
  return repo('meal_templates').put({ name: input.name.trim(), items });
}

/** Logs every item of a Vorlage at the chosen date and time; returns the created entries (for undo). */
export async function logTemplate(
  repo: RepoFactory,
  template: Pick<MealTemplateRecord, 'items'>,
  target: LogTarget,
): Promise<LogEntryRecord[]> {
  const logs = repo('log_entries');
  const created: LogEntryRecord[] = [];
  for (const draft of entriesFromTemplate(template, target)) created.push(await logs.put(draft));
  return created;
}

/** Log target for a local date and "HH:MM" time (defaults: today, now). */
export function logTarget(date: string = toLocalDate(), time?: string): LogTarget {
  if (!time) return { date, logged_at: Date.now() };
  return { date, logged_at: combineDateTime(date, time) };
}

/** Undo for a one-tap log: soft-deletes the given entries. */
export async function undoEntries(
  repo: RepoFactory,
  entries: readonly Pick<LogEntryRecord, 'id'>[],
): Promise<void> {
  for (const e of entries) await repo('log_entries').softDelete(e.id);
}

/** Sort helper: case-insensitive German name order. */
export function byName<T extends { name: string }>(a: T, b: T): number {
  return a.name.localeCompare(b.name, 'de');
}
