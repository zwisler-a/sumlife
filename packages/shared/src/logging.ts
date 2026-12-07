/**
 * Pure logging logic for the Heute view and the add sheet (T07): building log entries from a
 * food + quantity, quick-add, chronological day list and totals, remaining-vs-target, recent/frequent foods,
 * copying entries to another date, and date/time helpers for `logged_at`.
 */
import type { InputMethod, NutrientSet, Serving, Unit } from './types';
import {
  completeEnergy,
  emptyNutrients,
  multiplyNutrients,
  roundNutrients,
  scaleNutrients,
  sumNutrients,
} from './nutrition';
import { availableUnits, findPieceServing, toBaseAmount } from './units';
import type { LogEntryDraft } from './recipes';

/** Minimal log entry shape used by the aggregation helpers. */
export type LoggedEntry = LogEntryDraft & {
  id: string;
  deleted?: boolean;
  /** Breaks ties between entries logged in the same minute (newer edit wins). */
  modified_at?: number;
};

/** The parts of a food needed to log it. */
export type LoggableFood = {
  id: string;
  name_de: string;
  brand?: string;
  base_unit: 'g' | 'ml';
  nutrients_per_100: NutrientSet;
  servings?: readonly Serving[] | null;
  /** T12: allergen/diet flags when known (catalog or custom food). */
  allergens?: readonly string[] | null;
  diet_flags?: readonly string[] | null;
};

export type QuantityChoice = {
  quantity: number;
  unit: Unit;
  /** Which serving to use for unit "serving" (default: the first one). */
  servingLabel?: string;
};

/** Display name for a logged food: "Name (Marke)" when a brand exists. */
export function foodDisplayName(food: Pick<LoggableFood, 'name_de' | 'brand'>): string {
  const brand = food.brand?.trim();
  return brand ? `${food.name_de} (${brand})` : food.name_de;
}

/** Grams (base amount) and nutrients for a quantity of a food. Throws for impossible units. */
export function nutrientsForQuantity(
  food: LoggableFood,
  choice: QuantityChoice,
): { grams: number; nutrients: NutrientSet } {
  const grams = toBaseAmount(
    choice.quantity,
    choice.unit,
    { base_unit: food.base_unit, servings: food.servings },
    choice.servingLabel,
  );
  const nutrients = roundNutrients(scaleNutrients(completeEnergy(food.nutrients_per_100), grams));
  return { grams: Math.round(grams * 10) / 10, nutrients };
}

/** Builds the log entry for a food + quantity. */
export function buildFoodEntry(
  food: LoggableFood,
  choice: QuantityChoice,
  context: { date: string; logged_at: number; input_method: InputMethod },
): LogEntryDraft {
  const { grams, nutrients } = nutrientsForQuantity(food, choice);
  return {
    ...context,
    food: food.id,
    recipe: '',
    name: foodDisplayName(food),
    quantity: choice.quantity,
    unit: choice.unit,
    grams,
    nutrients,
  };
}

export type QuickAddInput = {
  kcal: number;
  protein_g?: number | null;
  carbs_g?: number | null;
  fat_g?: number | null;
};

/** Builds a quick-add entry (LOG-7): calories/macros without a food. */
export function buildQuickAddEntry(
  input: QuickAddInput,
  context: { date: string; logged_at: number; name: string },
): LogEntryDraft {
  const nutrients = roundNutrients(
    completeEnergy({
      ...emptyNutrients(),
      kcal: Math.max(0, input.kcal),
      protein_g: Math.max(0, input.protein_g ?? 0),
      carbs_g: Math.max(0, input.carbs_g ?? 0),
      fat_g: Math.max(0, input.fat_g ?? 0),
    }),
  );
  return {
    date: context.date,
    logged_at: context.logged_at,
    food: '',
    recipe: '',
    name: context.name,
    quantity: 1,
    unit: 'serving',
    grams: 0,
    nutrients,
    input_method: 'quick_add',
  };
}

/** Default quantity for a food never logged before: 1 piece, else 1 serving, else 100 g/ml. */
export function defaultQuantity(
  food: Pick<LoggableFood, 'base_unit' | 'servings'>,
): QuantityChoice {
  if (findPieceServing(food.servings)) return { quantity: 1, unit: 'piece' };
  const first = food.servings?.[0];
  if (first) return { quantity: 1, unit: 'serving', servingLabel: first.label };
  return { quantity: 100, unit: food.base_unit };
}

/**
 * The quantity to pre-fill: the last logged quantity of this food when its unit still works,
 * otherwise the default.
 */
export function prefillQuantity(
  food: Pick<LoggableFood, 'base_unit' | 'servings'>,
  last: Pick<LoggedEntry, 'quantity' | 'unit' | 'grams'> | undefined,
): QuantityChoice {
  if (last && last.quantity > 0) {
    const units = availableUnits({ base_unit: food.base_unit, servings: food.servings });
    if (units.includes(last.unit)) {
      if (last.unit !== 'serving') return { quantity: last.quantity, unit: last.unit };
      const perUnit = last.grams / last.quantity;
      const serving = food.servings?.find((s) => Math.abs(s.grams - perUnit) < 0.05);
      if (serving) return { quantity: last.quantity, unit: 'serving', servingLabel: serving.label };
    }
  }
  return defaultQuantity(food);
}

/**
 * A food-like view of an existing entry, so it can be edited when the original food is not
 * available locally (or for entries that never had one): nutrients per 100 derived from the
 * logged amount, and the logged piece/serving size kept as a serving.
 */
export function foodFromEntry(
  entry: Pick<LoggedEntry, 'food' | 'name' | 'quantity' | 'unit' | 'grams' | 'nutrients'>,
  pieceLabel = '1 Stück',
  servingLabel = '1 Portion',
): LoggableFood | null {
  if (entry.grams <= 0) return null;
  const per100: NutrientSet = multiplyNutrients(entry.nutrients, 100 / entry.grams);
  const servings: Serving[] = [];
  if ((entry.unit === 'piece' || entry.unit === 'serving') && entry.quantity > 0) {
    servings.push({
      label: entry.unit === 'piece' ? pieceLabel : servingLabel,
      grams: entry.grams / entry.quantity,
    });
  }
  return {
    id: entry.food,
    name_de: entry.name,
    base_unit: entry.unit === 'ml' ? 'ml' : 'g',
    nutrients_per_100: per100,
    servings,
  };
}

// ---------------------------------------------------------------- aggregation

function active<T extends { deleted?: boolean }>(entries: readonly T[]): T[] {
  return entries.filter((e) => !e.deleted);
}

/** Total nutrients of entries (soft-deleted entries ignored). */
export function totalNutrients(entries: readonly Pick<LoggedEntry, 'nutrients' | 'deleted'>[]) {
  return sumNutrients(active(entries).map((e) => e.nutrients));
}

/**
 * The day's entries as one chronological list (LOG-4): soft-deleted entries dropped, sorted by
 * `logged_at`, ties broken by `modified_at` (older edit first) so the order is stable.
 */
export function chronologicalEntries<
  T extends Pick<LoggedEntry, 'logged_at' | 'deleted'> & { modified_at?: number },
>(entries: readonly T[]): T[] {
  return active(entries).sort(
    (a, b) => a.logged_at - b.logged_at || (a.modified_at ?? 0) - (b.modified_at ?? 0),
  );
}

/**
 * Input methods that log several entries in one action (AI review, Vorlage, copy). Their entries
 * share `logged_at` and form one group on Heute (ADR-0075). Single-item methods never group.
 */
export const GROUPED_INPUT_METHODS: readonly InputMethod[] = [
  'photo',
  'text',
  'voice',
  'template',
  'copy',
];

export type EntryGroup<T> = {
  /** Stable key: the first entry's id. */
  key: string;
  logged_at: number;
  input_method: InputMethod;
  entries: T[];
  totals: NutrientSet;
};

/**
 * The day's entries as groups, in time order: entries from one logging action (same `logged_at`
 * and the same multi-item input method) form one group, every other entry its own group.
 */
export function groupEntries<
  T extends Pick<LoggedEntry, 'logged_at' | 'deleted' | 'input_method' | 'nutrients'> & {
    id: string;
    modified_at?: number;
  },
>(entries: readonly T[]): EntryGroup<T>[] {
  const groups: EntryGroup<T>[] = [];
  const open = new Map<string, EntryGroup<T>>();
  for (const entry of chronologicalEntries(entries)) {
    const groupable = GROUPED_INPUT_METHODS.includes(entry.input_method);
    const id = `${entry.logged_at}|${entry.input_method}`;
    const existing = groupable ? open.get(id) : undefined;
    if (existing) {
      existing.entries.push(entry);
      continue;
    }
    const group: EntryGroup<T> = {
      key: entry.id,
      logged_at: entry.logged_at,
      input_method: entry.input_method,
      entries: [entry],
      totals: entry.nutrients,
    };
    groups.push(group);
    if (groupable) open.set(id, group);
  }
  for (const g of groups) if (g.entries.length > 1) g.totals = totalNutrients(g.entries);
  return groups;
}

export type DayTarget = {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
};

export type MacroProgress = {
  eaten: number;
  target: number;
  /** target − eaten; negative when over the target. */
  remaining: number;
  /** eaten / target, 0 when there is no target (not clamped). */
  ratio: number;
};

export type DayProgress = {
  totals: NutrientSet;
  kcal: MacroProgress;
  protein_g: MacroProgress;
  carbs_g: MacroProgress;
  fat_g: MacroProgress;
};

function progress(eaten: number, target: number): MacroProgress {
  return { eaten, target, remaining: target - eaten, ratio: target > 0 ? eaten / target : 0 };
}

/** Day totals compared with the target valid on that day (NUT-3). */
export function daySummary(
  entries: readonly Pick<LoggedEntry, 'nutrients' | 'deleted'>[],
  target: DayTarget | undefined,
): DayProgress {
  const totals = totalNutrients(entries);
  return {
    totals,
    kcal: progress(totals.kcal, target?.kcal ?? 0),
    protein_g: progress(totals.protein_g, target?.protein_g ?? 0),
    carbs_g: progress(totals.carbs_g, target?.carbs_g ?? 0),
    fat_g: progress(totals.fat_g, target?.fat_g ?? 0),
  };
}

// ---------------------------------------------------------------- recent & frequent

/** Identity of "the same food" across entries: food id, recipe id, or the name. */
export function entryFoodKey(entry: Pick<LoggedEntry, 'food' | 'recipe' | 'name'>): string {
  if (entry.food) return `food:${entry.food}`;
  if (entry.recipe) return `recipe:${entry.recipe}`;
  return `name:${entry.name.trim().toLowerCase()}`;
}

export type RecentFood<T> = {
  key: string;
  /** The most recent entry of this food (carries the last quantity). */
  last: T;
  count: number;
};

function newer(a: LoggedEntry, b: LoggedEntry): boolean {
  if (a.logged_at !== b.logged_at) return a.logged_at > b.logged_at;
  return (a.modified_at ?? 0) > (b.modified_at ?? 0);
}

function collect<T extends LoggedEntry>(entries: readonly T[]): RecentFood<T>[] {
  const byKey = new Map<string, RecentFood<T>>();
  for (const entry of active(entries)) {
    if (entry.input_method === 'quick_add') continue;
    const key = entryFoodKey(entry);
    const item = byKey.get(key);
    if (!item) byKey.set(key, { key, last: entry, count: 1 });
    else {
      item.count += 1;
      if (newer(entry, item.last)) item.last = entry;
    }
  }
  return [...byKey.values()];
}

/** Distinct foods, most recently logged first (LOG-5 "Zuletzt"). Quick-adds are skipped. */
export function recentFoods<T extends LoggedEntry>(entries: readonly T[], limit = 10) {
  return collect(entries)
    .sort((a, b) => b.last.logged_at - a.last.logged_at)
    .slice(0, limit);
}

/** Distinct foods logged at least twice, most often first (LOG-5 "Häufig"). */
export function frequentFoods<T extends LoggedEntry>(entries: readonly T[], limit = 10) {
  return collect(entries)
    .filter((f) => f.count >= 2)
    .sort((a, b) => b.count - a.count || b.last.logged_at - a.last.logged_at)
    .slice(0, limit);
}

/** A copy of an earlier entry for re-logging it with the same quantity (one tap). */
export function relogEntry(
  last: LogEntryDraft,
  context: { date: string; logged_at: number },
): LogEntryDraft {
  return {
    ...context,
    food: last.food,
    recipe: last.recipe,
    name: last.name,
    quantity: last.quantity,
    unit: last.unit,
    grams: last.grams,
    nutrients: last.nutrients,
    input_method: last.input_method,
  };
}

// ---------------------------------------------------------------- dates, times, copy

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** Local time of day "HH:MM" of an instant. */
export function timeOfDay(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Epoch ms of a local date at a local "HH:MM" time. */
export function combineDateTime(date: string, time: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  return new Date(y, m - 1, d, hh, mm).getTime();
}

/** The same local time of day as `ms`, moved to `date`. */
export function moveToDate(ms: number, date: string): number {
  return combineDateTime(date, timeOfDay(ms));
}

/**
 * Copies of entries for another date (LOG-6): selected entries or a whole day, each at the same
 * time of day, marked as `copy`. Soft-deleted entries are skipped.
 */
export function copyEntries(entries: readonly LoggedEntry[], toDate: string): LogEntryDraft[] {
  return active(entries)
    .slice()
    .sort((a, b) => a.logged_at - b.logged_at)
    .map((e) => ({
      date: toDate,
      logged_at: moveToDate(e.logged_at, toDate),
      food: e.food,
      recipe: e.recipe,
      name: e.name,
      quantity: e.quantity,
      unit: e.unit,
      grams: e.grams,
      nutrients: e.nutrients,
      input_method: 'copy',
    }));
}
