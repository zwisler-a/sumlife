/**
 * Activity integration (T15, INT-3/INT-4): per-day activity (steps, active kcal, workouts) and
 * the calorie target adjusted by active calories burned (`profiles.activity_adjust`).
 */
import { addDays, dateRange, parseLocalDate, toLocalDate } from './dates';

export type ActivityAdjust = 'off' | 'half' | 'full';

export const ACTIVITY_ADJUST_OPTIONS: readonly ActivityAdjust[] = ['off', 'half', 'full'];

/** Share of active kcal added to the day's calorie target. */
export const ACTIVITY_ADJUST_FACTORS: Readonly<Record<ActivityAdjust, number>> = {
  off: 0,
  half: 0.5,
  full: 1,
};

/** Unknown / unset values ('' for older profiles) mean "aus". */
export function normalizeActivityAdjust(value: string | null | undefined): ActivityAdjust {
  return value === 'half' || value === 'full' ? value : 'off';
}

/** Extra kcal for the day's target: active kcal × factor, rounded to whole kcal, never negative. */
export function activityBonusKcal(
  activeKcal: number | null | undefined,
  adjust: string | null | undefined,
): number {
  const kcal = typeof activeKcal === 'number' && Number.isFinite(activeKcal) ? activeKcal : 0;
  if (kcal <= 0) return 0;
  return Math.round(kcal * ACTIVITY_ADJUST_FACTORS[normalizeActivityAdjust(adjust)]);
}

/**
 * The target with the activity bonus added to kcal. Macro targets stay unchanged (ADR: the
 * extra energy is free to spend). No target → no target (nothing to adjust).
 */
export function adjustTargetForActivity<T extends { kcal: number }>(
  target: T | undefined,
  bonusKcal: number,
): T | undefined {
  if (!target || bonusKcal <= 0) return target;
  return { ...target, kcal: target.kcal + bonusKcal };
}

/** Minimal activity day shape (matches `activity_days`). */
export type ActivityDayLike = {
  date: string;
  active_kcal: number;
  total_kcal: number;
  steps: number;
  source: string;
  deleted?: boolean;
  modified_at?: number;
};

/** Minimal workout shape (matches `workouts`). */
export type WorkoutLike = {
  start: number;
  end: number;
  type: string;
  kcal: number;
  distance_m: number;
  deleted?: boolean;
};

/**
 * One activity record per date. Several can exist (manual + Health Connect): the one from the
 * preferred source (`profiles.sources.activity`, INT-5) wins, otherwise the newest.
 */
export function activityByDate<T extends ActivityDayLike>(
  days: readonly T[],
  preferredSource?: string,
): Map<string, T> {
  const out = new Map<string, T>();
  for (const day of days) {
    if (day.deleted) continue;
    const current = out.get(day.date);
    if (!current || betterDay(day, current, preferredSource)) out.set(day.date, day);
  }
  return out;
}

function betterDay(a: ActivityDayLike, b: ActivityDayLike, preferred?: string): boolean {
  if (preferred) {
    const ap = a.source === preferred;
    const bp = b.source === preferred;
    if (ap !== bp) return ap;
  }
  return (a.modified_at ?? 0) > (b.modified_at ?? 0);
}

/** Start/end (ms, local time) of a day — the range of workout starts that belong to it. */
export function dayBounds(date: string): { from: number; to: number } {
  return { from: parseLocalDate(date).getTime(), to: parseLocalDate(addDays(date, 1)).getTime() };
}

/** Non-deleted workouts grouped by the local date they started on, each list sorted by start. */
export function workoutsByDate<T extends WorkoutLike>(workouts: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const w of [...workouts].sort((a, b) => a.start - b.start)) {
    if (w.deleted) continue;
    const date = toLocalDate(w.start);
    const list = out.get(date);
    if (list) list.push(w);
    else out.set(date, [w]);
  }
  return out;
}

/** Workout duration in whole minutes (0 for invalid ranges). */
export function workoutMinutes(w: Pick<WorkoutLike, 'start' | 'end'>): number {
  return w.end > w.start ? Math.round((w.end - w.start) / 60_000) : 0;
}

export type DayActivity = {
  date: string;
  steps: number;
  active_kcal: number;
  total_kcal: number;
  workouts: number;
  /** Sum of workout kcal (informational; active kcal already contains it). */
  workout_kcal: number;
  /** Whether any activity data exists for the day. */
  hasData: boolean;
};

/** Activity for each date of `from`..`to` (inclusive), for the Fortschritt view. */
export function activityForRange(input: {
  from: string;
  to: string;
  days: readonly ActivityDayLike[];
  workouts: readonly WorkoutLike[];
  preferredSource?: string;
}): DayActivity[] {
  const byDate = activityByDate(input.days, input.preferredSource);
  const byWorkout = workoutsByDate(input.workouts);
  return dateRange(input.from, input.to).map((date) => {
    const day = byDate.get(date);
    const ws = byWorkout.get(date) ?? [];
    return {
      date,
      steps: day?.steps ?? 0,
      active_kcal: day?.active_kcal ?? 0,
      total_kcal: day?.total_kcal ?? 0,
      workouts: ws.length,
      workout_kcal: ws.reduce((sum, w) => sum + w.kcal, 0),
      hasData: day !== undefined || ws.length > 0,
    };
  });
}

/**
 * The day's target adjusted by its activity (Heute view): `bonus` is the kcal added, `target`
 * the adjusted target (undefined without a base target; bonus is then 0).
 */
export function activityAdjustedTarget<T extends { kcal: number }>(
  base: T | undefined,
  day: Pick<ActivityDayLike, 'active_kcal'> | undefined,
  adjust: string | null | undefined,
): { target: T | undefined; bonus: number } {
  const bonus = base ? activityBonusKcal(day?.active_kcal, adjust) : 0;
  return { target: adjustTargetForActivity(base, bonus), bonus };
}
