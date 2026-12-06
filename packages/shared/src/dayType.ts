/**
 * Training and rest days (NUT-9, T16). With `profiles.training_days` on, every date is either a
 * training day or a rest day: a manual override (`profiles.day_type_overrides[date]`) wins,
 * otherwise a day with a workout is a training day and every other day a rest day. The target of
 * that day type applies; without one, the general (`all`) target is used.
 */
import { addDays, toLocalDate } from './dates';
import { targetForDate } from './targets';

export type TrainingDayType = 'training' | 'rest';
export type DayTypeOverrides = Record<string, TrainingDayType>;
export type DayTypeSource = 'override' | 'workout' | 'default';
export type ResolvedDayType = { type: TrainingDayType; source: DayTypeSource };

/** Overrides older than this many days are dropped when the map is written. */
export const DAY_TYPE_OVERRIDE_KEEP_DAYS = 400;

type WorkoutLike = { start: number; deleted?: boolean };

/** Local dates (runtime time zone unless `toDate` is given) that have at least one workout. */
export function workoutDates(
  workouts: readonly WorkoutLike[],
  toDate: (ms: number) => string = (ms) => toLocalDate(ms),
): Set<string> {
  const out = new Set<string>();
  for (const w of workouts) {
    if (w.deleted) continue;
    out.add(toDate(w.start));
  }
  return out;
}

/** Day type of `date`: override → workout that day → rest. */
export function resolveDayType(
  date: string,
  overrides: DayTypeOverrides | null | undefined,
  datesWithWorkout: ReadonlySet<string>,
): ResolvedDayType {
  const manual = overrides?.[date];
  if (manual === 'training' || manual === 'rest') return { type: manual, source: 'override' };
  if (datesWithWorkout.has(date)) return { type: 'training', source: 'workout' };
  return { type: 'rest', source: 'default' };
}

/** The automatic day type (ignoring overrides). */
export function automaticDayType(
  date: string,
  datesWithWorkout: ReadonlySet<string>,
): TrainingDayType {
  return datesWithWorkout.has(date) ? 'training' : 'rest';
}

/**
 * Returns a new override map with `date` set to `value` (null = back to automatic). Setting the
 * automatic value removes the override. Entries older than the keep window are pruned.
 */
export function setDayTypeOverride(
  overrides: DayTypeOverrides | null | undefined,
  date: string,
  value: TrainingDayType | null,
  automatic: TrainingDayType,
  today: string = toLocalDate(),
): DayTypeOverrides {
  const cutoff = addDays(today, -DAY_TYPE_OVERRIDE_KEEP_DAYS);
  const out: DayTypeOverrides = {};
  for (const [d, v] of Object.entries(overrides ?? {})) {
    if (d >= cutoff && d !== date && (v === 'training' || v === 'rest')) out[d] = v;
  }
  if (value && value !== automatic) out[date] = value;
  return out;
}

type TargetLike = { valid_from: string; modified_at: number; deleted: boolean; day_type: string };

/**
 * Target of a date. When training days are enabled and a target of the day's type is valid on
 * that date, it wins; otherwise the general target.
 */
export function targetForDay<T extends TargetLike>(
  targets: readonly T[],
  date: string,
  dayType: TrainingDayType | null,
): T | undefined {
  if (dayType) {
    const specific = targetForDate(targets, date, dayType);
    if (specific) return specific;
  }
  return targetForDate(targets, date);
}

/** Options for computing targets of several days (e.g. a week). */
export type DayTargetContext = {
  enabled: boolean;
  overrides: DayTypeOverrides | null | undefined;
  datesWithWorkout: ReadonlySet<string>;
};

/** Day type of `date` under `ctx`, or null when training days are off. */
export function dayTypeFor(date: string, ctx: DayTargetContext | null | undefined) {
  if (!ctx?.enabled) return null;
  return resolveDayType(date, ctx.overrides, ctx.datesWithWorkout).type;
}
