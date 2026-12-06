/**
 * Weight trend and weekly insights (NUT-4, NUT-5, task T09). Pure, i18n-free logic: the UI
 * turns the returned numbers and focus kinds into German text.
 *
 * Decisions (ADR "Weight trend and weekly summary rules"):
 * - Trend = time-aware exponential smoothing (Hacker's Diet style): a daily factor of
 *   `DEFAULT_TREND_ALPHA` (0.1), applied as `1 - (1 - α)^Δdays` so irregular gaps weigh correctly.
 * - Weekly averages count only days with at least one log entry (unlogged days are unknown,
 *   not zero).
 * - Streak = consecutive logged days ending on the reference day; a reference day without
 *   entries yet does not break the streak (counting starts the day before).
 */
import { addDays, dateRange, startOfWeek, toLocalDate } from './dates';
import { macroEnergySplit, sumNutrients } from './nutrition';
import { targetForDay, type TrainingDayType } from './dayType';
import { adjustTargetForActivity } from './activity';
import type { NutrientSet } from './types';

const DAY_MS = 86_400_000;

/** Daily smoothing factor of the weight trend (Hacker's Diet uses 0.1). */
export const DEFAULT_TREND_ALPHA = 0.1;

export type WeightPoint = { measured_at: number; weight_kg: number };
export type TrendPoint = WeightPoint & { trend_kg: number };

/** Sorts weight measurements by time (oldest first), dropping deleted/invalid ones. */
export function sortWeights<T extends WeightPoint & { deleted?: boolean }>(
  entries: readonly T[],
): T[] {
  return entries
    .filter((e) => !e.deleted && Number.isFinite(e.weight_kg) && e.weight_kg > 0)
    .slice()
    .sort((a, b) => a.measured_at - b.measured_at);
}

/**
 * Exponentially smoothed trend for weight measurements. The first trend value equals the first
 * weight; each further value moves towards the new weight by `1 - (1 - alpha)^Δdays`, where
 * Δdays is the (fractional) time since the previous measurement, so two weigh-ins on the same
 * day barely move the trend and long gaps move it more. Input order does not matter; output is
 * sorted by time.
 */
export function smoothWeights<T extends WeightPoint & { deleted?: boolean }>(
  entries: readonly T[],
  alpha: number = DEFAULT_TREND_ALPHA,
): (T & { trend_kg: number })[] {
  if (!(alpha > 0 && alpha <= 1)) throw new RangeError(`alpha must be in (0, 1]: ${alpha}`);
  const sorted = sortWeights(entries);
  const out: (T & { trend_kg: number })[] = [];
  let prev: (T & { trend_kg: number }) | undefined;
  for (const e of sorted) {
    let trend: number;
    if (!prev) {
      trend = e.weight_kg;
    } else {
      const days = Math.max(0, (e.measured_at - prev.measured_at) / DAY_MS);
      const factor = 1 - Math.pow(1 - alpha, days);
      trend = prev.trend_kg + factor * (e.weight_kg - prev.trend_kg);
    }
    prev = { ...e, trend_kg: trend };
    out.push(prev);
  }
  return out;
}

/** Trend value of the last point measured on or before the end of `date` (local), if any. */
export function trendOnDate(points: readonly TrendPoint[], date: string): TrendPoint | undefined {
  let found: TrendPoint | undefined;
  for (const p of points) {
    if (toLocalDate(p.measured_at) <= date) found = p;
    else break;
  }
  return found;
}

/**
 * Change of the weight trend over the week starting `weekStart` (Monday): trend at the last
 * measurement of the week minus the trend at the last measurement before the week (or, without
 * an earlier measurement, the first one in the week). null without at least two points to compare.
 */
export function weeklyTrendDelta(
  points: readonly TrendPoint[],
  weekStart: string,
): { start_kg: number; end_kg: number; delta_kg: number } | null {
  const weekEnd = addDays(weekStart, 6);
  const end = trendOnDate(points, weekEnd);
  if (!end || toLocalDate(end.measured_at) < weekStart) return null;
  const before = trendOnDate(points, addDays(weekStart, -1));
  const start = before ?? points.find((p) => toLocalDate(p.measured_at) >= weekStart);
  if (!start || start === end) return null;
  return {
    start_kg: start.trend_kg,
    end_kg: end.trend_kg,
    delta_kg: end.trend_kg - start.trend_kg,
  };
}

/**
 * Consecutive logged days ending on `onDate`. If `onDate` has no entry yet (day still running),
 * the streak is counted up to the day before.
 */
export function loggingStreak(loggedDates: Iterable<string>, onDate: string): number {
  const set = loggedDates instanceof Set ? (loggedDates as Set<string>) : new Set(loggedDates);
  let day = set.has(onDate) ? onDate : addDays(onDate, -1);
  let streak = 0;
  while (set.has(day)) {
    streak += 1;
    day = addDays(day, -1);
  }
  return streak;
}

/** Minimal log entry shape needed for insights (matches `LogEntryRecord`). */
export type InsightLogEntry = {
  date: string;
  name: string;
  food?: string;
  recipe?: string;
  nutrients: NutrientSet;
  deleted?: boolean;
};

/** Minimal target shape (matches `TargetRecord`). */
export type InsightTarget = {
  valid_from: string;
  modified_at: number;
  deleted: boolean;
  day_type: string;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
};

export type DaySummary = {
  date: string;
  logged: boolean;
  entries: number;
  nutrients: NutrientSet;
  target?: Pick<InsightTarget, 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g' | 'fibre_g'>;
};

export type TopFood = { key: string; name: string; count: number; kcal: number };

export type FocusKind =
  'no_data' | 'log_more' | 'protein_low' | 'kcal_over' | 'kcal_under' | 'fibre_low' | 'on_track';

/** Rule-based suggestion: `count` days out of `total` matched the rule. */
export type Focus = { kind: FocusKind; count: number; total: number };

export type WeeklySummary = {
  weekStart: string;
  weekEnd: string;
  days: DaySummary[];
  /** Days of the week that are not in the future (relative to `today`). */
  elapsedDays: number;
  loggedDays: number;
  /** Average intake over logged days; null without logged days. */
  avgKcal: number | null;
  /** Average target over logged days (or all elapsed days without logs); null without targets. */
  avgTargetKcal: number | null;
  /** Average macros (g) over logged days. */
  avgMacros: { protein_g: number; carbs_g: number; fat_g: number; fibre_g: number } | null;
  /** Energy share (%) of protein/carbs/fat over the whole week's intake. */
  macroSplit: { protein: number; carbs: number; fat: number } | null;
  /** Energy share (%) of the targets (average target), for comparison. */
  targetMacroSplit: { protein: number; carbs: number; fat: number } | null;
  /** Logging streak as of the reference day (`today` in the current week, else Sunday). */
  streak: number;
  topFoods: TopFood[];
  weightDelta: { start_kg: number; end_kg: number; delta_kg: number } | null;
  focus: Focus;
};

/** Thresholds of the focus rules (fractions of the day's target). */
export const FOCUS_RULES = {
  proteinLow: 0.9,
  kcalOver: 1.1,
  kcalUnder: 0.75,
  fibreLow: 0.8,
  /** Minimum days a nutrient rule must match (and at least half of the logged days). */
  minDays: 3,
  /** Missed (unlogged, elapsed) days that trigger "log more". */
  missedDays: 3,
} as const;

function foodKey(e: InsightLogEntry): string {
  if (e.food) return `food:${e.food}`;
  if (e.recipe) return `recipe:${e.recipe}`;
  return `name:${e.name.trim().toLocaleLowerCase('de-DE')}`;
}

/** Top foods by number of log entries (ties: more kcal, then name). */
export function topFoods(entries: readonly InsightLogEntry[], limit = 5): TopFood[] {
  const map = new Map<string, TopFood>();
  for (const e of entries) {
    if (e.deleted) continue;
    const key = foodKey(e);
    const item = map.get(key) ?? { key, name: e.name, count: 0, kcal: 0 };
    item.count += 1;
    item.kcal += e.nutrients.kcal;
    map.set(key, item);
  }
  return [...map.values()]
    .sort((a, b) => b.count - a.count || b.kcal - a.kcal || a.name.localeCompare(b.name, 'de'))
    .slice(0, limit);
}

/** Picks the single suggested focus for a week (see `FOCUS_RULES`). */
export function weeklyFocus(days: readonly DaySummary[], elapsedDays: number): Focus {
  const logged = days.filter((d) => d.logged);
  if (logged.length === 0) return { kind: 'no_data', count: 0, total: elapsedDays };
  const missed = elapsedDays - logged.length;
  if (missed >= FOCUS_RULES.missedDays) {
    return { kind: 'log_more', count: logged.length, total: elapsedDays };
  }
  const withTarget = logged.filter((d) => d.target && d.target.kcal > 0);
  const total = withTarget.length;
  const needed = Math.max(FOCUS_RULES.minDays, Math.ceil(total / 2));
  const count = (pred: (d: DaySummary) => boolean) => withTarget.filter(pred).length;
  // priority order breaks ties between rules with the same number of days
  const candidates: Focus[] = [
    {
      kind: 'protein_low',
      count: count(
        (d) =>
          d.target!.protein_g > 0 &&
          d.nutrients.protein_g < d.target!.protein_g * FOCUS_RULES.proteinLow,
      ),
      total,
    },
    {
      kind: 'kcal_over',
      count: count((d) => d.nutrients.kcal > d.target!.kcal * FOCUS_RULES.kcalOver),
      total,
    },
    {
      kind: 'kcal_under',
      count: count((d) => d.nutrients.kcal < d.target!.kcal * FOCUS_RULES.kcalUnder),
      total,
    },
    {
      kind: 'fibre_low',
      count: count(
        (d) =>
          d.target!.fibre_g > 0 && d.nutrients.fibre_g < d.target!.fibre_g * FOCUS_RULES.fibreLow,
      ),
      total,
    },
  ];
  let best: Focus | undefined;
  for (const c of candidates) {
    if (c.count >= needed && (!best || c.count > best.count)) best = c;
  }
  return best ?? { kind: 'on_track', count: logged.length, total: elapsedDays };
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

/**
 * Weekly summary (Mon–Sun) of the week containing `date`.
 *
 * @param entries log entries (any range; only the week's are used for intake/top foods)
 * @param loggedDates all dates with at least one entry (for the streak; defaults to `entries`)
 * @param weights weight measurements (for the trend delta)
 * @param today the current local date (future days are not "elapsed")
 */
export function weeklySummary(input: {
  date: string;
  entries: readonly InsightLogEntry[];
  targets: readonly InsightTarget[];
  weights?: readonly (WeightPoint & { deleted?: boolean })[];
  loggedDates?: Iterable<string>;
  today?: string;
  /** T16 (NUT-9): day type per date when training/rest-day targets are on. */
  dayType?: (date: string) => TrainingDayType | null;
  /**
   * INT-4: extra kcal for the date's target from activity (see `activityBonusKcal`), so
   * Fortschritt compares against the same target as Heute. Macro targets stay unchanged.
   */
  activityBonus?: (date: string) => number;
}): WeeklySummary {
  const today = input.today ?? toLocalDate();
  const weekStart = startOfWeek(input.date);
  const weekEnd = addDays(weekStart, 6);
  const dates = dateRange(weekStart, weekEnd);
  const live = input.entries.filter((e) => !e.deleted);
  const inWeek = live.filter((e) => e.date >= weekStart && e.date <= weekEnd);

  const days: DaySummary[] = dates.map((date) => {
    const dayEntries = inWeek.filter((e) => e.date === date);
    const target = adjustTargetForActivity(
      targetForDay(input.targets, date, input.dayType?.(date) ?? null),
      input.activityBonus?.(date) ?? 0,
    );
    return {
      date,
      logged: dayEntries.length > 0,
      entries: dayEntries.length,
      nutrients: sumNutrients(dayEntries.map((e) => e.nutrients)),
      target: target
        ? {
            kcal: target.kcal,
            protein_g: target.protein_g,
            carbs_g: target.carbs_g,
            fat_g: target.fat_g,
            fibre_g: target.fibre_g,
          }
        : undefined,
    };
  });

  const elapsedDays = days.filter((d) => d.date <= today).length;
  const logged = days.filter((d) => d.logged);
  const avgKcal = mean(logged.map((d) => d.nutrients.kcal));
  const targetDays = (logged.length > 0 ? logged : days.filter((d) => d.date <= today)).filter(
    (d) => d.target,
  );
  const avgTarget = targetDays.length
    ? {
        kcal: mean(targetDays.map((d) => d.target!.kcal))!,
        protein_g: mean(targetDays.map((d) => d.target!.protein_g))!,
        carbs_g: mean(targetDays.map((d) => d.target!.carbs_g))!,
        fat_g: mean(targetDays.map((d) => d.target!.fat_g))!,
      }
    : null;

  const weekTotal = sumNutrients(logged.map((d) => d.nutrients));
  const avgMacros =
    logged.length > 0
      ? {
          protein_g: weekTotal.protein_g / logged.length,
          carbs_g: weekTotal.carbs_g / logged.length,
          fat_g: weekTotal.fat_g / logged.length,
          fibre_g: weekTotal.fibre_g / logged.length,
        }
      : null;
  const split = macroEnergySplit(weekTotal);
  const hasMacros = split.protein + split.carbs + split.fat > 0;

  const loggedDates = new Set(input.loggedDates ?? live.map((e) => e.date));
  const reference = today < weekEnd ? today : weekEnd;
  const streak = reference < weekStart ? 0 : loggingStreak(loggedDates, reference);

  const weightDelta = input.weights
    ? weeklyTrendDelta(smoothWeights(input.weights), weekStart)
    : null;

  return {
    weekStart,
    weekEnd,
    days,
    elapsedDays,
    loggedDays: logged.length,
    avgKcal,
    avgTargetKcal: avgTarget ? avgTarget.kcal : null,
    avgMacros,
    macroSplit: hasMacros ? split : null,
    targetMacroSplit: avgTarget ? macroEnergySplit(avgTarget) : null,
    streak,
    topFoods: topFoods(inWeek),
    weightDelta,
    focus: weeklyFocus(days, elapsedDays),
  };
}
