// Activity data (T15): activity_days + workouts from Dexie, target adjusted by active kcal.
import { useMemo } from 'react';
import {
  activityAdjustedTarget,
  activityByDate,
  activityForRange,
  dayBounds,
  normalizeActivityAdjust,
  parseLocalDate,
  addDays,
  WORKOUT_TYPES,
  type ActivityAdjust,
  type ActivityDayRecord,
  type DayActivity,
  type WorkoutRecord,
  type WorkoutType,
} from '@sumlife/shared';
import { useLiveRecords } from '../../data';
import { useProfile } from '../profile/useProfile';

export type DayActivityData = {
  /** The day's activity record (preferred source wins), undefined when there is none. */
  day: ActivityDayRecord | undefined;
  /** Workouts started on the day, sorted by start. */
  workouts: WorkoutRecord[];
};

/** The profile's activity source preference (INT-5), used to pick between duplicate days. */
function usePreferredSource(): string | undefined {
  const profile = useProfile();
  return profile?.sources?.activity;
}

/** The profile's `activity_adjust` (unset → off). */
export function useActivityAdjust(): ActivityAdjust {
  const profile = useProfile();
  return normalizeActivityAdjust(profile?.activity_adjust);
}

/** Activity of one day (live). undefined while loading. */
export function useDayActivity(date: string): DayActivityData | undefined {
  const preferred = usePreferredSource();
  const days = useLiveRecords('activity_days', (r) => r.byIndex('date', date), [date]);
  const workouts = useLiveRecords(
    'workouts',
    (r) => {
      const { from, to } = dayBounds(date);
      return r.query(null, { where: (t) => t.where('start').between(from, to, true, false) });
    },
    [date],
  );
  return useMemo(() => {
    if (!days || !workouts) return undefined;
    return {
      day: activityByDate(days, preferred).get(date),
      workouts: [...workouts].sort((a, b) => a.start - b.start),
    };
  }, [days, workouts, preferred, date]);
}

/**
 * The day's target adjusted by active kcal per `profiles.activity_adjust` (INT-4).
 * `bonus` is the kcal added (0 when off, without activity or without a target).
 */
export function useActivityAdjustedTarget<T extends { kcal: number }>(
  date: string,
  base: T | undefined,
): { target: T | undefined; bonus: number; adjust: ActivityAdjust; activity?: DayActivityData } {
  const adjust = useActivityAdjust();
  const activity = useDayActivity(date);
  return useMemo(
    () => ({ ...activityAdjustedTarget(base, activity?.day, adjust), adjust, activity }),
    [base, activity, adjust],
  );
}

/** Activity per day for `from`..`to` (live), for Fortschritt. undefined while loading. */
export function useActivityRange(from: string, to: string): DayActivity[] | undefined {
  const preferred = usePreferredSource();
  const days = useLiveRecords(
    'activity_days',
    (r) => r.query(null, { where: (t) => t.where('date').between(from, to, true, true) }),
    [from, to],
  );
  const workouts = useLiveRecords(
    'workouts',
    (r) => {
      const start = parseLocalDate(from).getTime();
      const end = parseLocalDate(addDays(to, 1)).getTime();
      return r.query(null, { where: (t) => t.where('start').between(start, end, true, false) });
    },
    [from, to],
  );
  return useMemo(() => {
    if (!days || !workouts) return undefined;
    return activityForRange({ from, to, days, workouts, preferredSource: preferred });
  }, [days, workouts, from, to, preferred]);
}

/** Known workout key, anything else → 'other'. */
export function workoutTypeKey(type: string): WorkoutType {
  return (WORKOUT_TYPES as readonly string[]).includes(type) ? (type as WorkoutType) : 'other';
}
