import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_ADJUST_OPTIONS,
  activityAdjustedTarget,
  activityBonusKcal,
  activityByDate,
  activityForRange,
  adjustTargetForActivity,
  dayBounds,
  normalizeActivityAdjust,
  workoutMinutes,
  workoutsByDate,
} from './activity';
import { daySummary } from './logging';
import { activityAdjustSchema } from './schemas';

const target = { kcal: 2000, protein_g: 120, carbs_g: 230, fat_g: 67 };
const day = (date: string, active_kcal: number, extra: Record<string, unknown> = {}) => ({
  date,
  active_kcal,
  total_kcal: 2400,
  steps: 8000,
  source: 'health_connect',
  ...extra,
});
const at = (date: string, time: string) => new Date(`${date}T${time}`).getTime();

describe('activity adjust setting (INT-4)', () => {
  it('options match the profile schema enum', () => {
    expect([...ACTIVITY_ADJUST_OPTIONS]).toEqual(activityAdjustSchema.options);
  });

  it('normalizes unset and unknown values to off', () => {
    expect(normalizeActivityAdjust('')).toBe('off');
    expect(normalizeActivityAdjust(undefined)).toBe('off');
    expect(normalizeActivityAdjust(null)).toBe('off');
    expect(normalizeActivityAdjust('bogus')).toBe('off');
    expect(normalizeActivityAdjust('half')).toBe('half');
    expect(normalizeActivityAdjust('full')).toBe('full');
  });
});

describe('activityBonusKcal', () => {
  it('adds nothing when off', () => {
    expect(activityBonusKcal(640, 'off')).toBe(0);
    expect(activityBonusKcal(640, '')).toBe(0);
  });

  it('adds half the active kcal at 50 %, rounded', () => {
    expect(activityBonusKcal(640, 'half')).toBe(320);
    expect(activityBonusKcal(641, 'half')).toBe(321); // 320.5 → 321
    expect(activityBonusKcal(432.4, 'half')).toBe(216);
  });

  it('adds all active kcal at 100 %, rounded', () => {
    expect(activityBonusKcal(640, 'full')).toBe(640);
    expect(activityBonusKcal(432.4, 'full')).toBe(432);
  });

  it('is 0 for missing, zero, negative or non-finite activity', () => {
    for (const v of [undefined, null, 0, -50, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(activityBonusKcal(v, 'full')).toBe(0);
    }
  });
});

describe('adjustTargetForActivity', () => {
  it('raises only kcal and keeps macros and other fields', () => {
    const t = { ...target, fibre_g: 30, id: 'x' };
    expect(adjustTargetForActivity(t, 320)).toEqual({ ...t, kcal: 2320 });
    expect(t.kcal).toBe(2000); // not mutated
  });

  it('returns the same target for a zero bonus and undefined without target', () => {
    expect(adjustTargetForActivity(target, 0)).toBe(target);
    expect(adjustTargetForActivity(undefined, 300)).toBeUndefined();
  });
});

describe('activityAdjustedTarget → remaining kcal for each setting', () => {
  const entries = [
    {
      nutrients: {
        kcal: 1500,
        kj: 0,
        protein_g: 0,
        carbs_g: 0,
        fat_g: 0,
        sugar_g: 0,
        sat_fat_g: 0,
        fibre_g: 0,
        salt_g: 0,
      },
    },
  ];
  const cases = [
    ['off', 0, 500],
    ['half', 320, 820],
    ['full', 640, 1140],
  ] as const;
  for (const [adjust, bonus, remaining] of cases) {
    it(`${adjust}: bonus ${bonus}, remaining ${remaining}`, () => {
      const res = activityAdjustedTarget(target, day('2026-11-02', 640), adjust);
      expect(res.bonus).toBe(bonus);
      expect(res.target?.kcal).toBe(2000 + bonus);
      expect(daySummary(entries, res.target).kcal.remaining).toBe(remaining);
    });
  }

  it('no activity day → unchanged target', () => {
    expect(activityAdjustedTarget(target, undefined, 'full')).toEqual({ target, bonus: 0 });
  });

  it('no base target → no bonus', () => {
    expect(activityAdjustedTarget(undefined, day('2026-11-02', 640), 'full')).toEqual({
      target: undefined,
      bonus: 0,
    });
  });
});

describe('activityByDate', () => {
  it('skips deleted records and prefers the configured source, then the newest', () => {
    const map = activityByDate(
      [
        day('2026-11-02', 100, { source: 'manual', modified_at: 5 }),
        day('2026-11-02', 200, { source: 'health_connect', modified_at: 1 }),
        day('2026-11-03', 300, { modified_at: 1 }),
        day('2026-11-03', 400, { modified_at: 2 }),
        day('2026-11-04', 500, { deleted: true }),
      ],
      'health_connect',
    );
    expect(map.get('2026-11-02')?.active_kcal).toBe(200);
    expect(map.get('2026-11-03')?.active_kcal).toBe(400);
    expect(map.has('2026-11-04')).toBe(false);
  });

  it('without a preferred source the newest record wins', () => {
    const map = activityByDate([
      day('2026-11-02', 100, { source: 'manual', modified_at: 5 }),
      day('2026-11-02', 200, { modified_at: 1 }),
    ]);
    expect(map.get('2026-11-02')?.active_kcal).toBe(100);
  });
});

describe('workouts', () => {
  const run = {
    start: at('2026-11-02', '18:00:00'),
    end: at('2026-11-02', '18:45:00'),
    type: 'running',
    kcal: 450,
    distance_m: 7000,
  };
  const early = {
    ...run,
    start: at('2026-11-02', '07:00:00'),
    end: at('2026-11-02', '07:30:00'),
    type: 'yoga',
    kcal: 90,
  };
  const next = { ...run, start: at('2026-11-03', '00:10:00'), end: at('2026-11-03', '01:00:00') };

  it('groups by local start date, sorted, without deleted ones', () => {
    const map = workoutsByDate([run, next, early, { ...run, deleted: true }]);
    expect(map.get('2026-11-02')?.map((w) => w.type)).toEqual(['yoga', 'running']);
    expect(map.get('2026-11-03')).toHaveLength(1);
  });

  it('duration in minutes', () => {
    expect(workoutMinutes(run)).toBe(45);
    expect(workoutMinutes({ start: 10, end: 5 })).toBe(0);
  });

  it('dayBounds covers exactly the local day', () => {
    const b = dayBounds('2026-11-02');
    expect(run.start >= b.from && run.start < b.to).toBe(true);
    expect(next.start >= b.to).toBe(true);
    expect(b.from).toBe(at('2026-11-02', '00:00:00'));
  });

  it('activityForRange fills every date', () => {
    const rows = activityForRange({
      from: '2026-11-01',
      to: '2026-11-03',
      days: [day('2026-11-02', 640)],
      workouts: [run, early, next],
    });
    expect(
      rows.map((r) => [r.date, r.hasData, r.active_kcal, r.steps, r.workouts, r.workout_kcal]),
    ).toEqual([
      ['2026-11-01', false, 0, 0, 0, 0],
      ['2026-11-02', true, 640, 8000, 2, 540],
      ['2026-11-03', true, 0, 0, 1, 450],
    ]);
  });
});
