/**
 * Daily calorie and macro targets (NUT-1, NUT-2).
 *
 * - BMR: Mifflin-St Jeor. `diverse` uses the mean of the male and female constants (ADR, T02).
 * - TDEE: BMR × activity factor (1.2 / 1.375 / 1.55 / 1.725 / 1.9).
 * - Goal adjustment from pace: 7700 kcal per kg body weight, spread over 7 days.
 * - Safety floor: at least 1200 kcal (female) / 1500 kcal (male, diverse).
 * - Default macros: protein 1.8 g/kg (lose, gain) or 1.6 g/kg (maintain, balanced),
 *   fat 30 % of kcal, carbohydrates the rest. Fibre 30 g (DGE recommendation).
 */

export type Sex = 'female' | 'male' | 'diverse';
export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active' | 'very_active';
export type Goal = 'lose' | 'maintain' | 'gain' | 'balanced';

export const ACTIVITY_FACTORS: Readonly<Record<ActivityLevel, number>> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
};

export const ACTIVITY_LEVELS: readonly ActivityLevel[] = [
  'sedentary',
  'light',
  'moderate',
  'active',
  'very_active',
];
export const GOALS: readonly Goal[] = ['lose', 'maintain', 'gain', 'balanced'];
export const SEXES: readonly Sex[] = ['female', 'male', 'diverse'];

/** Energy stored in one kg of body weight (rule of thumb). */
export const KCAL_PER_KG_BODY_WEIGHT = 7700;
/** Allowed pace range for lose/gain goals (spec: 0.25–1 kg per week). */
export const PACE_MIN_KG_WEEK = 0.25;
export const PACE_MAX_KG_WEEK = 1;
export const DEFAULT_PACE_KG_WEEK = 0.5;

export const KCAL_PER_G_PROTEIN = 4;
export const KCAL_PER_G_CARBS = 4;
export const KCAL_PER_G_FAT = 9;

export const DEFAULT_FAT_SHARE = 0.3;
export const DEFAULT_FIBRE_G = 30;

/**
 * Allowed daily target values (targets screen, chat proposals, MCP set_targets; the server
 * keeps a copy in pb_hooks/lib/chat.js).
 */
export const TARGET_LIMITS = {
  kcal: { min: 800, max: 6000 },
  protein_g: { min: 0, max: 1000 },
  carbs_g: { min: 0, max: 1000 },
  fat_g: { min: 0, max: 1000 },
  fibre_g: { min: 0, max: 200 },
} as const;

/** Plausible input ranges (validated in the UI and by `validateBodyData`). */
export const BODY_LIMITS = {
  age: { min: 14, max: 110 },
  heightCm: { min: 100, max: 250 },
  weightKg: { min: 30, max: 350 },
} as const;

const SEX_CONSTANT: Readonly<Record<Sex, number>> = {
  male: 5,
  female: -161,
  diverse: (5 + -161) / 2,
};

export type BodyData = {
  sex: Sex;
  /** Age in full years. */
  age: number;
  heightCm: number;
  weightKg: number;
};

/** Basal metabolic rate (kcal/day), Mifflin-St Jeor. */
export function bmrMifflinStJeor({ sex, age, heightCm, weightKg }: BodyData): number {
  return 10 * weightKg + 6.25 * heightCm - 5 * age + SEX_CONSTANT[sex];
}

/** Total daily energy expenditure: BMR × activity factor. */
export function totalEnergyExpenditure(bmr: number, activity: ActivityLevel): number {
  return bmr * ACTIVITY_FACTORS[activity];
}

/** Clamps a pace (kg/week) into the allowed range. */
export function clampPace(paceKgWeek: number): number {
  if (!Number.isFinite(paceKgWeek)) return DEFAULT_PACE_KG_WEEK;
  return Math.min(PACE_MAX_KG_WEEK, Math.max(PACE_MIN_KG_WEEK, paceKgWeek));
}

/** Whether the goal uses a pace (lose/gain). */
export function goalUsesPace(goal: Goal): boolean {
  return goal === 'lose' || goal === 'gain';
}

/**
 * Daily kcal adjustment for the goal: negative for lose, positive for gain, 0 otherwise.
 * The pace is clamped to 0.25–1 kg/week.
 */
export function goalAdjustment(goal: Goal, paceKgWeek: number): number {
  if (!goalUsesPace(goal)) return 0;
  const daily = (clampPace(paceKgWeek) * KCAL_PER_KG_BODY_WEIGHT) / 7;
  return goal === 'lose' ? -daily : daily;
}

/** Minimum daily kcal target (safety floor). */
export function minimumKcal(sex: Sex): number {
  return sex === 'female' ? 1200 : 1500;
}

export type CalorieInput = BodyData & {
  activity: ActivityLevel;
  goal: Goal;
  /** kg/week, used for lose/gain only. */
  paceKgWeek: number;
};

export type CalorieBreakdown = {
  bmr: number;
  tdee: number;
  adjustment: number;
  /** Target before the safety floor (rounded to 10 kcal). */
  unclamped: number;
  /** Final daily target in kcal (rounded to 10 kcal, never below the floor). */
  kcal: number;
  /** True when the safety floor raised the target. */
  floored: boolean;
};

function roundTo(value: number, step: number): number {
  return Math.round(value / step) * step;
}

/** Daily calorie target with all intermediate values. */
export function calorieTarget(input: CalorieInput): CalorieBreakdown {
  const bmr = bmrMifflinStJeor(input);
  const tdee = totalEnergyExpenditure(bmr, input.activity);
  const adjustment = goalAdjustment(input.goal, input.paceKgWeek);
  const unclamped = roundTo(tdee + adjustment, 10);
  const floor = minimumKcal(input.sex);
  const kcal = Math.max(unclamped, floor);
  return { bmr, tdee, adjustment, unclamped, kcal, floored: unclamped < floor };
}

export type MacroGrams = { protein_g: number; carbs_g: number; fat_g: number };
export type MacroPercent = { protein_pct: number; carbs_pct: number; fat_pct: number };

/** Protein per kg body weight for the goal. */
export function proteinPerKg(goal: Goal): number {
  return goalUsesPace(goal) ? 1.8 : 1.6;
}

/**
 * Default macros for a kcal target: protein by body weight, fat 30 % of kcal, carbs the rest
 * (never negative). Values are whole grams.
 */
export function defaultMacros(kcal: number, weightKg: number, goal: Goal): MacroGrams {
  const protein = weightKg * proteinPerKg(goal);
  const fat = (kcal * DEFAULT_FAT_SHARE) / KCAL_PER_G_FAT;
  const carbs = Math.max(
    0,
    (kcal - protein * KCAL_PER_G_PROTEIN - fat * KCAL_PER_G_FAT) / KCAL_PER_G_CARBS,
  );
  return { protein_g: Math.round(protein), carbs_g: Math.round(carbs), fat_g: Math.round(fat) };
}

/** kcal provided by the macros. */
export function macroKcal({ protein_g, carbs_g, fat_g }: MacroGrams): number {
  return protein_g * KCAL_PER_G_PROTEIN + carbs_g * KCAL_PER_G_CARBS + fat_g * KCAL_PER_G_FAT;
}

/**
 * Converts grams to percent of the kcal target (whole percent). With kcal ≤ 0 all shares are 0.
 */
export function macroGramsToPercent(grams: MacroGrams, kcal: number): MacroPercent {
  if (!(kcal > 0)) return { protein_pct: 0, carbs_pct: 0, fat_pct: 0 };
  const pct = (g: number, factor: number) => Math.round(((g * factor) / kcal) * 100);
  return {
    protein_pct: pct(grams.protein_g, KCAL_PER_G_PROTEIN),
    carbs_pct: pct(grams.carbs_g, KCAL_PER_G_CARBS),
    fat_pct: pct(grams.fat_g, KCAL_PER_G_FAT),
  };
}

/** Converts percent of the kcal target to whole grams. */
export function macroPercentToGrams(percent: MacroPercent, kcal: number): MacroGrams {
  const safeKcal = kcal > 0 ? kcal : 0;
  const grams = (p: number, factor: number) =>
    Math.round((safeKcal * Math.max(0, p)) / 100 / factor);
  return {
    protein_g: grams(percent.protein_pct, KCAL_PER_G_PROTEIN),
    carbs_g: grams(percent.carbs_pct, KCAL_PER_G_CARBS),
    fat_g: grams(percent.fat_pct, KCAL_PER_G_FAT),
  };
}

/** Sum of the macro percentages (should be 100). */
export function percentTotal({ protein_pct, carbs_pct, fat_pct }: MacroPercent): number {
  return protein_pct + carbs_pct + fat_pct;
}

export type TargetValues = MacroGrams & { kcal: number; fibre_g: number };

export type ComputedTargets = TargetValues & { breakdown: CalorieBreakdown };

/** Full default targets (kcal + macros + fibre) for the onboarding review. */
export function computeTargets(input: CalorieInput): ComputedTargets {
  const breakdown = calorieTarget(input);
  return {
    kcal: breakdown.kcal,
    ...defaultMacros(breakdown.kcal, input.weightKg, input.goal),
    fibre_g: DEFAULT_FIBRE_G,
    breakdown,
  };
}

/** Age in full years for a birth year, consistent with `ageFromBirthYear` (birthday 1 July). */
export function birthYearFromAge(age: number, onDate: string): number {
  const [y, m] = onDate.split('-').map(Number) as [number, number];
  return y - age - (m < 7 ? 1 : 0);
}

export type BodyDataErrors = Partial<Record<'age' | 'heightCm' | 'weightKg', 'range'>>;

/** Range check for body data; returns the fields that are out of range. */
export function validateBodyData(
  data: Pick<BodyData, 'age' | 'heightCm' | 'weightKg'>,
): BodyDataErrors {
  const errors: BodyDataErrors = {};
  const check = (key: keyof BodyDataErrors, value: number, min: number, max: number) => {
    if (!Number.isFinite(value) || value < min || value > max) errors[key] = 'range';
  };
  check('age', data.age, BODY_LIMITS.age.min, BODY_LIMITS.age.max);
  check('heightCm', data.heightCm, BODY_LIMITS.heightCm.min, BODY_LIMITS.heightCm.max);
  check('weightKg', data.weightKg, BODY_LIMITS.weightKg.min, BODY_LIMITS.weightKg.max);
  return errors;
}

/**
 * Picks the target valid on `date` from versioned targets: the latest `valid_from ≤ date`
 * (ties broken by the newest `modified_at`), ignoring deleted records and other day types.
 */
export function targetForDate<
  T extends { valid_from: string; modified_at: number; deleted: boolean; day_type: string },
>(targets: readonly T[], date: string, dayType: string = 'all'): T | undefined {
  let best: T | undefined;
  for (const t of targets) {
    if (t.deleted || t.day_type !== dayType || t.valid_from > date) continue;
    if (
      !best ||
      t.valid_from > best.valid_from ||
      (t.valid_from === best.valid_from && t.modified_at > best.modified_at)
    ) {
      best = t;
    }
  }
  return best;
}
