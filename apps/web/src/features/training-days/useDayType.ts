// Training and rest days (NUT-9, T16): day type per date from the profile (switch + manual
// overrides) and the synced workouts (a workout that day → training day).
import { useCallback, useMemo } from 'react';
import {
  automaticDayType,
  resolveDayType,
  setDayTypeOverride,
  workoutDates,
  type DayTargetContext,
  type ResolvedDayType,
  type TrainingDayType,
} from '@sumlife/shared';
import { useLiveRecords } from '../../data';
import { useProfile, useUpdateProfile } from '../profile/useProfile';

/** Local dates with a workout (live). undefined while loading. */
export function useWorkoutDates(): Set<string> | undefined {
  const workouts = useLiveRecords('workouts', (r) => r.query(), []);
  return useMemo(() => (workouts ? workoutDates(workouts) : undefined), [workouts]);
}

/**
 * Everything needed to pick the target of any date. undefined while loading; `enabled: false`
 * when training/rest days are off or no profile exists.
 */
export function useDayTargetContext(): DayTargetContext | undefined {
  const profile = useProfile();
  const dates = useWorkoutDates();
  return useMemo(() => {
    if (profile === undefined || dates === undefined) return undefined;
    return {
      enabled: !!profile?.training_days,
      overrides: profile?.day_type_overrides ?? null,
      datesWithWorkout: dates,
    };
  }, [profile, dates]);
}

export type DayTypeState = {
  enabled: boolean;
  resolved: ResolvedDayType;
  automatic: TrainingDayType;
};

/** Day type of `date` (undefined while loading). */
export function useDayType(date: string): DayTypeState | undefined {
  const ctx = useDayTargetContext();
  return useMemo(() => {
    if (!ctx) return undefined;
    return {
      enabled: ctx.enabled,
      resolved: resolveDayType(date, ctx.overrides, ctx.datesWithWorkout),
      automatic: automaticDayType(date, ctx.datesWithWorkout),
    };
  }, [ctx, date]);
}

/** Sets (or with null clears) the manual day type of a date. */
export function useSetDayType() {
  const profile = useProfile();
  const update = useUpdateProfile();
  return useCallback(
    (date: string, value: TrainingDayType | null, automatic: TrainingDayType) =>
      update({
        day_type_overrides: setDayTypeOverride(profile?.day_type_overrides, date, value, automatic),
      }),
    [profile, update],
  );
}
