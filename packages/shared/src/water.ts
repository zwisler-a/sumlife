/**
 * Water intake (LOG-11, T12): daily goal and progress from `water_entries`.
 */

/** Default daily goal when the profile has none (`water_goal_ml = 0`). */
export const DEFAULT_WATER_GOAL_ML = 2000;
/** One-tap amounts on the Heute view. */
export const WATER_QUICK_AMOUNTS_ML = [250, 500] as const;
/** Bounds for a single custom amount and for the daily goal. */
export const WATER_AMOUNT_MIN_ML = 10;
export const WATER_AMOUNT_MAX_ML = 5000;
export const WATER_GOAL_MIN_ML = 250;
export const WATER_GOAL_MAX_ML = 10000;

/** The effective daily goal in ml (0, missing or invalid → default 2 l). */
export function waterGoalMl(profile: { water_goal_ml?: number } | null | undefined): number {
  const goal = profile?.water_goal_ml ?? 0;
  return Number.isFinite(goal) && goal > 0 ? goal : DEFAULT_WATER_GOAL_ML;
}

/** Sum of ml over non-deleted entries. */
export function waterTotalMl(entries: readonly { ml: number; deleted?: boolean }[]): number {
  return entries.reduce((sum, e) => (e.deleted ? sum : sum + e.ml), 0);
}

export type WaterProgress = {
  totalMl: number;
  goalMl: number;
  /** total / goal, not clamped (≥ 1 = reached). */
  ratio: number;
  remainingMl: number;
  reached: boolean;
};

export function waterProgress(
  entries: readonly { ml: number; deleted?: boolean }[],
  goalMl: number,
): WaterProgress {
  const totalMl = waterTotalMl(entries);
  const goal = goalMl > 0 ? goalMl : DEFAULT_WATER_GOAL_ML;
  return {
    totalMl,
    goalMl: goal,
    ratio: totalMl / goal,
    remainingMl: Math.max(0, goal - totalMl),
    reached: totalMl >= goal,
  };
}

/** Whether a custom amount (ml) may be logged. */
export function isValidWaterAmount(ml: number): boolean {
  return Number.isFinite(ml) && ml >= WATER_AMOUNT_MIN_ML && ml <= WATER_AMOUNT_MAX_ML;
}

/** Whether a daily goal (ml) may be stored. */
export function isValidWaterGoal(ml: number): boolean {
  return Number.isFinite(ml) && ml >= WATER_GOAL_MIN_ML && ml <= WATER_GOAL_MAX_ML;
}
