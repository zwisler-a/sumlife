import { describe, expect, it } from 'vitest';
import { ageFromBirthYear } from './dates';
import {
  ACTIVITY_FACTORS,
  ACTIVITY_LEVELS,
  DEFAULT_FIBRE_G,
  GOALS,
  KCAL_PER_KG_BODY_WEIGHT,
  SEXES,
  birthYearFromAge,
  bmrMifflinStJeor,
  calorieTarget,
  clampPace,
  computeTargets,
  defaultMacros,
  goalAdjustment,
  goalUsesPace,
  macroGramsToPercent,
  macroKcal,
  macroPercentToGrams,
  minimumKcal,
  percentTotal,
  proteinPerKg,
  targetForDate,
  totalEnergyExpenditure,
  validateBodyData,
  type CalorieInput,
} from './targets';

const base: CalorieInput = {
  sex: 'male',
  age: 30,
  heightCm: 180,
  weightKg: 80,
  activity: 'moderate',
  goal: 'maintain',
  paceKgWeek: 0.5,
};

describe('bmrMifflinStJeor', () => {
  it('uses +5 for men', () => {
    // 10*80 + 6.25*180 - 5*30 + 5 = 800 + 1125 - 150 + 5
    expect(bmrMifflinStJeor({ sex: 'male', age: 30, heightCm: 180, weightKg: 80 })).toBe(1780);
  });
  it('uses -161 for women', () => {
    // 10*60 + 6.25*165 - 5*25 - 161 = 600 + 1031.25 - 125 - 161
    expect(bmrMifflinStJeor({ sex: 'female', age: 25, heightCm: 165, weightKg: 60 })).toBe(1345.25);
  });
  it('uses the mean constant (-78) for diverse', () => {
    const male = bmrMifflinStJeor({ sex: 'male', age: 40, heightCm: 170, weightKg: 70 });
    const female = bmrMifflinStJeor({ sex: 'female', age: 40, heightCm: 170, weightKg: 70 });
    const diverse = bmrMifflinStJeor({ sex: 'diverse', age: 40, heightCm: 170, weightKg: 70 });
    expect(diverse).toBe((male + female) / 2);
    expect(male - diverse).toBe(83);
  });
  it('scales linearly with weight, height and age', () => {
    const b = bmrMifflinStJeor(base);
    expect(bmrMifflinStJeor({ ...base, weightKg: 81 }) - b).toBe(10);
    expect(bmrMifflinStJeor({ ...base, heightCm: 184 }) - b).toBe(25);
    expect(bmrMifflinStJeor({ ...base, age: 31 }) - b).toBe(-5);
  });
});

describe('activity factors', () => {
  it('match the spec values', () => {
    expect(ACTIVITY_FACTORS).toEqual({
      sedentary: 1.2,
      light: 1.375,
      moderate: 1.55,
      active: 1.725,
      very_active: 1.9,
    });
    expect(ACTIVITY_LEVELS).toEqual(Object.keys(ACTIVITY_FACTORS));
  });
  it.each(ACTIVITY_LEVELS)('TDEE = BMR × factor (%s)', (level) => {
    expect(totalEnergyExpenditure(2000, level)).toBeCloseTo(2000 * ACTIVITY_FACTORS[level], 10);
  });
});

describe('goal adjustment', () => {
  it('uses 7700 kcal per kg spread over a week', () => {
    expect(KCAL_PER_KG_BODY_WEIGHT).toBe(7700);
    expect(goalAdjustment('lose', 0.5)).toBeCloseTo(-550, 10);
    expect(goalAdjustment('gain', 0.25)).toBeCloseTo(275, 10);
    expect(goalAdjustment('lose', 1)).toBeCloseTo(-1100, 10);
  });
  it('is zero for maintain and balanced', () => {
    expect(goalAdjustment('maintain', 1)).toBe(0);
    expect(goalAdjustment('balanced', 1)).toBe(0);
  });
  it('clamps the pace to 0.25–1 kg/week', () => {
    expect(clampPace(0.1)).toBe(0.25);
    expect(clampPace(2)).toBe(1);
    expect(clampPace(0.75)).toBe(0.75);
    expect(clampPace(Number.NaN)).toBe(0.5);
    expect(goalAdjustment('lose', 3)).toBeCloseTo(-1100, 10);
    expect(goalAdjustment('gain', 0)).toBeCloseTo(275, 10);
  });
  it('only lose and gain use a pace', () => {
    expect(GOALS.filter(goalUsesPace)).toEqual(['lose', 'gain']);
  });
});

describe('safety floor', () => {
  it('is 1200 kcal for women and 1500 kcal for men and diverse', () => {
    expect(minimumKcal('female')).toBe(1200);
    expect(minimumKcal('male')).toBe(1500);
    expect(minimumKcal('diverse')).toBe(1500);
  });
  it('raises a too-low target for a small woman losing fast', () => {
    const r = calorieTarget({
      sex: 'female',
      age: 60,
      heightCm: 150,
      weightKg: 48,
      activity: 'sedentary',
      goal: 'lose',
      paceKgWeek: 1,
    });
    expect(r.unclamped).toBeLessThan(1200);
    expect(r.kcal).toBe(1200);
    expect(r.floored).toBe(true);
  });
  it('raises a too-low target for diverse to 1500', () => {
    const r = calorieTarget({
      sex: 'diverse',
      age: 70,
      heightCm: 155,
      weightKg: 50,
      activity: 'sedentary',
      goal: 'lose',
      paceKgWeek: 1,
    });
    expect(r.kcal).toBe(1500);
    expect(r.floored).toBe(true);
  });
  it.each(SEXES)('never returns less than the floor (%s)', (sex) => {
    for (const activity of ACTIVITY_LEVELS) {
      for (const goal of GOALS) {
        const r = calorieTarget({ ...base, sex, activity, goal, weightKg: 40, heightCm: 140 });
        expect(r.kcal).toBeGreaterThanOrEqual(minimumKcal(sex));
      }
    }
  });
});

describe('calorieTarget', () => {
  it('computes maintain for a reference man', () => {
    const r = calorieTarget(base);
    expect(r.bmr).toBe(1780);
    expect(r.tdee).toBeCloseTo(2759, 6);
    expect(r.adjustment).toBe(0);
    expect(r.kcal).toBe(2760);
    expect(r.floored).toBe(false);
  });
  it('subtracts the pace deficit for lose', () => {
    // 2759 - 550 = 2209 → 2210
    expect(calorieTarget({ ...base, goal: 'lose', paceKgWeek: 0.5 }).kcal).toBe(2210);
  });
  it('adds the surplus for gain', () => {
    // 2759 + 275 = 3034 → 3030
    expect(calorieTarget({ ...base, goal: 'gain', paceKgWeek: 0.25 }).kcal).toBe(3030);
  });
  it('rounds to 10 kcal', () => {
    for (const weightKg of [55, 61.3, 72.8, 99.9]) {
      expect(calorieTarget({ ...base, weightKg }).kcal % 10).toBe(0);
    }
  });
  it('computes a reference woman (light activity, lose 0.5)', () => {
    // BMR 1345.25 × 1.375 = 1849.72 − 550 = 1299.72 → 1300
    const r = calorieTarget({
      sex: 'female',
      age: 25,
      heightCm: 165,
      weightKg: 60,
      activity: 'light',
      goal: 'lose',
      paceKgWeek: 0.5,
    });
    expect(r.kcal).toBe(1300);
    expect(r.floored).toBe(false);
  });
});

describe('default macros', () => {
  it('uses 1.8 g/kg protein for lose and gain, 1.6 otherwise', () => {
    expect(proteinPerKg('lose')).toBe(1.8);
    expect(proteinPerKg('gain')).toBe(1.8);
    expect(proteinPerKg('maintain')).toBe(1.6);
    expect(proteinPerKg('balanced')).toBe(1.6);
  });
  it('computes protein, fat 30 % and carbs as the rest', () => {
    const m = defaultMacros(2000, 70, 'maintain');
    // protein 112 g (448 kcal), fat 66.67 g (600 kcal), carbs (2000-448-600)/4 = 238
    expect(m).toEqual({ protein_g: 112, fat_g: 67, carbs_g: 238 });
  });
  it('uses 1.8 g/kg for lose', () => {
    const m = defaultMacros(1800, 80, 'lose');
    // protein 144 g (576), fat 60 g (540), carbs (1800-576-540)/4 = 171
    expect(m).toEqual({ protein_g: 144, fat_g: 60, carbs_g: 171 });
  });
  it('never returns negative carbs', () => {
    const m = defaultMacros(1200, 200, 'lose');
    expect(m.carbs_g).toBe(0);
    expect(m.protein_g).toBe(360);
  });
  it('adds up to the kcal target within rounding', () => {
    for (const kcal of [1200, 1650, 2210, 3030]) {
      for (const goal of GOALS) {
        const m = defaultMacros(kcal, 75, goal);
        expect(Math.abs(macroKcal(m) - kcal)).toBeLessThanOrEqual(10);
      }
    }
  });
});

describe('grams ↔ percent', () => {
  it('computes kcal from grams (4/4/9)', () => {
    expect(macroKcal({ protein_g: 100, carbs_g: 200, fat_g: 50 })).toBe(400 + 800 + 450);
  });
  it('converts grams to percent of the kcal target', () => {
    expect(macroGramsToPercent({ protein_g: 150, carbs_g: 200, fat_g: 66.67 }, 2000)).toEqual({
      protein_pct: 30,
      carbs_pct: 40,
      fat_pct: 30,
    });
  });
  it('converts percent to grams', () => {
    expect(macroPercentToGrams({ protein_pct: 30, carbs_pct: 40, fat_pct: 30 }, 2000)).toEqual({
      protein_g: 150,
      carbs_g: 200,
      fat_g: 67,
    });
  });
  it('round-trips within one percent', () => {
    const pct = { protein_pct: 25, carbs_pct: 45, fat_pct: 30 };
    for (const kcal of [1200, 1830, 2500, 3400]) {
      const back = macroGramsToPercent(macroPercentToGrams(pct, kcal), kcal);
      expect(Math.abs(back.protein_pct - 25)).toBeLessThanOrEqual(1);
      expect(Math.abs(back.carbs_pct - 45)).toBeLessThanOrEqual(1);
      expect(Math.abs(back.fat_pct - 30)).toBeLessThanOrEqual(1);
    }
  });
  it('handles kcal = 0 and negative percents', () => {
    expect(macroGramsToPercent({ protein_g: 10, carbs_g: 10, fat_g: 10 }, 0)).toEqual({
      protein_pct: 0,
      carbs_pct: 0,
      fat_pct: 0,
    });
    expect(macroPercentToGrams({ protein_pct: -5, carbs_pct: 50, fat_pct: 50 }, 0)).toEqual({
      protein_g: 0,
      carbs_g: 0,
      fat_g: 0,
    });
    expect(
      macroPercentToGrams({ protein_pct: -5, carbs_pct: 50, fat_pct: 50 }, 1000).protein_g,
    ).toBe(0);
  });
  it('sums percentages', () => {
    expect(percentTotal({ protein_pct: 30, carbs_pct: 40, fat_pct: 30 })).toBe(100);
    expect(percentTotal({ protein_pct: 30, carbs_pct: 40, fat_pct: 20 })).toBe(90);
  });
});

describe('computeTargets', () => {
  it('combines kcal, default macros and fibre', () => {
    const r = computeTargets({ ...base, goal: 'lose', paceKgWeek: 0.5 });
    expect(r.kcal).toBe(2210);
    expect(r).toMatchObject(defaultMacros(2210, 80, 'lose'));
    expect(r.fibre_g).toBe(DEFAULT_FIBRE_G);
    expect(r.breakdown.kcal).toBe(r.kcal);
  });
  it('bases macros on the floored kcal', () => {
    const input: CalorieInput = {
      sex: 'female',
      age: 60,
      heightCm: 150,
      weightKg: 48,
      activity: 'sedentary',
      goal: 'lose',
      paceKgWeek: 1,
    };
    const r = computeTargets(input);
    expect(r.kcal).toBe(1200);
    expect(r.fat_g).toBe(40);
  });
});

describe('birthYearFromAge', () => {
  it.each(['2026-01-15', '2026-06-30', '2026-07-01', '2026-12-06'])(
    'is the inverse of ageFromBirthYear on %s',
    (date) => {
      for (const age of [14, 30, 67]) {
        expect(ageFromBirthYear(birthYearFromAge(age, date), date)).toBe(age);
      }
    },
  );
});

describe('validateBodyData', () => {
  it('accepts plausible values', () => {
    expect(validateBodyData({ age: 30, heightCm: 180, weightKg: 80 })).toEqual({});
  });
  it('flags out-of-range values', () => {
    expect(validateBodyData({ age: 5, heightCm: 300, weightKg: Number.NaN })).toEqual({
      age: 'range',
      heightCm: 'range',
      weightKg: 'range',
    });
  });
});

describe('targetForDate', () => {
  const t = (valid_from: string, modified_at: number, extra: object = {}) => ({
    valid_from,
    modified_at,
    deleted: false,
    day_type: 'all',
    ...extra,
  });
  it('picks the latest version valid on the date', () => {
    const list = [t('2026-01-01', 1), t('2026-03-01', 2), t('2026-06-01', 3)];
    expect(targetForDate(list, '2026-04-15')).toBe(list[1]);
    expect(targetForDate(list, '2026-06-01')).toBe(list[2]);
    expect(targetForDate(list, '2025-12-31')).toBeUndefined();
  });
  it('breaks same-day ties by modified_at and skips deleted/other day types', () => {
    const list = [
      t('2026-03-01', 5),
      t('2026-03-01', 9),
      t('2026-03-01', 20, { deleted: true }),
      t('2026-03-01', 30, { day_type: 'training' }),
    ];
    expect(targetForDate(list, '2026-03-02')).toBe(list[1]);
    expect(targetForDate(list, '2026-03-02', 'training')).toBe(list[3]);
  });
});
