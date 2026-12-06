import { describe, expect, it } from 'vitest';
import { emptyNutrients } from './nutrition';
import {
  DEFAULT_TREND_ALPHA,
  loggingStreak,
  smoothWeights,
  topFoods,
  trendOnDate,
  weeklyFocus,
  weeklySummary,
  weeklyTrendDelta,
  type DaySummary,
  type InsightLogEntry,
  type InsightTarget,
} from './trends';
import type { NutrientSet } from './types';

/** Local timestamp (runtime time zone) for a calendar date + hour. */
function at(date: string, hour = 7): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, hour).getTime();
}

function n(partial: Partial<NutrientSet>): NutrientSet {
  return { ...emptyNutrients(), ...partial };
}

function entry(
  date: string,
  name: string,
  nutrients: Partial<NutrientSet>,
  food = '',
): InsightLogEntry {
  return { date, name, food, recipe: '', nutrients: n(nutrients) };
}

const target: InsightTarget = {
  valid_from: '2026-01-01',
  modified_at: 1,
  deleted: false,
  day_type: 'all',
  kcal: 2000,
  protein_g: 120,
  carbs_g: 230,
  fat_g: 67,
  fibre_g: 30,
};

describe('smoothWeights', () => {
  it('starts at the first weight and moves 10 % per day towards new weights', () => {
    const points = smoothWeights([
      { measured_at: at('2026-11-01'), weight_kg: 80 },
      { measured_at: at('2026-11-02'), weight_kg: 79 },
      { measured_at: at('2026-11-03'), weight_kg: 81 },
    ]);
    expect(points.map((p) => p.trend_kg)).toEqual([
      80,
      expect.closeTo(79.9, 10),
      expect.closeTo(79.9 + 0.1 * (81 - 79.9), 10),
    ]);
  });

  it('accounts for gaps: two days without weighing equal two daily steps', () => {
    const [, gap] = smoothWeights([
      { measured_at: at('2026-11-01'), weight_kg: 80 },
      { measured_at: at('2026-11-03'), weight_kg: 78 },
    ]);
    const factor = 1 - (1 - DEFAULT_TREND_ALPHA) ** 2;
    expect(gap!.trend_kg).toBeCloseTo(80 + factor * (78 - 80), 10);
  });

  it('sorts input, ignores deleted entries and keeps the record fields', () => {
    const points = smoothWeights([
      { measured_at: at('2026-11-03'), weight_kg: 70, id: 'c' },
      { measured_at: at('2026-11-01'), weight_kg: 72, id: 'a' },
      { measured_at: at('2026-11-02'), weight_kg: 1000, id: 'x', deleted: true },
    ]);
    expect(points.map((p) => p.id)).toEqual(['a', 'c']);
    expect(points[0]!.trend_kg).toBe(72);
  });

  it('damps noise: the trend stays inside the raw range and lags behind', () => {
    const raw = [80, 81, 79, 80.5, 79.5, 80, 81];
    const points = smoothWeights(
      raw.map((w, i) => ({ measured_at: at('2026-11-01') + i * 86_400_000, weight_kg: w })),
    );
    for (const p of points) {
      expect(p.trend_kg).toBeGreaterThanOrEqual(79);
      expect(p.trend_kg).toBeLessThanOrEqual(81);
    }
    const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
    expect(spread(points.map((p) => p.trend_kg))).toBeLessThan(spread(raw) / 4);
  });

  it('returns an empty list without data and rejects invalid alpha', () => {
    expect(smoothWeights([])).toEqual([]);
    expect(() => smoothWeights([], 0)).toThrow(RangeError);
    expect(() => smoothWeights([], 1.5)).toThrow(RangeError);
  });

  it('alpha 1 follows the raw weights exactly', () => {
    const points = smoothWeights(
      [
        { measured_at: at('2026-11-01'), weight_kg: 80 },
        { measured_at: at('2026-11-02'), weight_kg: 78 },
      ],
      1,
    );
    expect(points[1]!.trend_kg).toBe(78);
  });
});

describe('trendOnDate / weeklyTrendDelta', () => {
  const points = smoothWeights([
    { measured_at: at('2026-11-01'), weight_kg: 80 }, // Sunday before the week
    { measured_at: at('2026-11-04'), weight_kg: 79 },
    { measured_at: at('2026-11-08', 20), weight_kg: 78 }, // Sunday evening
    { measured_at: at('2026-11-09'), weight_kg: 77 }, // next week
  ]);

  it('finds the last point on or before a date', () => {
    expect(trendOnDate(points, '2026-10-31')).toBeUndefined();
    expect(trendOnDate(points, '2026-11-05')).toBe(points[1]);
    expect(trendOnDate(points, '2026-11-08')).toBe(points[2]);
  });

  it('compares the trend at the end of the week with the end of the previous week', () => {
    const delta = weeklyTrendDelta(points, '2026-11-02')!;
    expect(delta.start_kg).toBe(80);
    expect(delta.end_kg).toBeCloseTo(points[2]!.trend_kg, 10);
    expect(delta.delta_kg).toBeCloseTo(points[2]!.trend_kg - 80, 10);
    expect(delta.delta_kg).toBeLessThan(0);
  });

  it('uses the first point of the week when nothing was measured before', () => {
    const delta = weeklyTrendDelta(points.slice(1), '2026-11-02')!;
    expect(delta.start_kg).toBe(points.slice(1)[0]!.trend_kg);
  });

  it('is null without a measurement in the week or with a single point', () => {
    expect(weeklyTrendDelta(points, '2026-10-19')).toBeNull();
    expect(weeklyTrendDelta(points.slice(1, 2), '2026-11-02')).toBeNull();
    expect(weeklyTrendDelta([], '2026-11-02')).toBeNull();
  });
});

describe('loggingStreak', () => {
  const dates = ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-05', '2026-11-06'];

  it('counts consecutive logged days ending on the reference day', () => {
    expect(loggingStreak(dates, '2026-11-06')).toBe(2);
    expect(loggingStreak(dates, '2026-11-03')).toBe(3);
  });

  it('does not break when the reference day has no entry yet', () => {
    expect(loggingStreak(dates, '2026-11-07')).toBe(2);
    expect(loggingStreak(dates, '2026-11-04')).toBe(3);
  });

  it('is 0 after a missed day and without data', () => {
    expect(loggingStreak(dates, '2026-11-08')).toBe(0);
    expect(loggingStreak([], '2026-11-08')).toBe(0);
  });

  it('crosses month and year boundaries', () => {
    expect(loggingStreak(new Set(['2026-12-30', '2026-12-31', '2027-01-01']), '2027-01-01')).toBe(
      3,
    );
  });
});

describe('topFoods', () => {
  it('ranks by count, then kcal, groups by food id or name and limits to 5', () => {
    const entries = [
      entry('2026-11-02', 'Haferflocken', { kcal: 300 }, 'food00000000001'),
      entry('2026-11-03', 'Haferflocken (Bio)', { kcal: 300 }, 'food00000000001'),
      entry('2026-11-03', 'Apfel', { kcal: 80 }),
      entry('2026-11-04', 'apfel ', { kcal: 80 }),
      entry('2026-11-04', 'Apfel', { kcal: 80 }),
      entry('2026-11-04', 'Pizza', { kcal: 900 }),
      entry('2026-11-04', 'Salat', { kcal: 100 }),
      entry('2026-11-05', 'Brot', { kcal: 200 }),
      entry('2026-11-05', 'Käse', { kcal: 150 }),
      { ...entry('2026-11-05', 'Gelöscht', { kcal: 1 }), deleted: true },
    ];
    const top = topFoods(entries);
    expect(top.map((f) => [f.name, f.count])).toEqual([
      ['Apfel', 3],
      ['Haferflocken', 2],
      ['Pizza', 1],
      ['Brot', 1],
      ['Käse', 1],
    ]);
    expect(top[0]!.kcal).toBe(240);
  });
});

function day(date: string, nutrients: Partial<NutrientSet>, logged = true): DaySummary {
  return {
    date,
    logged,
    entries: logged ? 1 : 0,
    nutrients: n(nutrients),
    target: { kcal: 2000, protein_g: 120, carbs_g: 230, fat_g: 67, fibre_g: 30 },
  };
}

const week = [
  '2026-11-02',
  '2026-11-03',
  '2026-11-04',
  '2026-11-05',
  '2026-11-06',
  '2026-11-07',
  '2026-11-08',
];
const good = { kcal: 2000, protein_g: 120, fibre_g: 30 };

describe('weeklyFocus', () => {
  it('no_data without any logged day', () => {
    expect(
      weeklyFocus(
        week.map((d) => day(d, {}, false)),
        7,
      ),
    ).toEqual({
      kind: 'no_data',
      count: 0,
      total: 7,
    });
  });

  it('log_more when 3 or more elapsed days were not logged', () => {
    const days = week.map((d, i) => day(d, good, i < 4));
    expect(weeklyFocus(days, 7)).toEqual({ kind: 'log_more', count: 4, total: 7 });
    // in a running week only elapsed days count
    expect(weeklyFocus(days, 5).kind).toBe('on_track');
  });

  it('protein_low: "Protein lag an 5 von 7 Tagen unter dem Ziel"', () => {
    const days = week.map((d, i) => day(d, { ...good, protein_g: i < 5 ? 80 : 130 }));
    expect(weeklyFocus(days, 7)).toEqual({ kind: 'protein_low', count: 5, total: 7 });
  });

  it('requires at least 3 days and half of the logged days', () => {
    const three = week.map((d, i) => day(d, { ...good, protein_g: i < 3 ? 80 : 130 }));
    expect(weeklyFocus(three, 7).kind).toBe('on_track'); // 3 < ceil(7/2)
    const fourOfFive = week
      .slice(0, 5)
      .map((d, i) => day(d, { ...good, protein_g: i < 3 ? 80 : 130 }));
    expect(weeklyFocus(fourOfFive, 5)).toEqual({ kind: 'protein_low', count: 3, total: 5 });
    const twoOfTwo = week.slice(0, 2).map((d) => day(d, { ...good, protein_g: 10 }));
    expect(weeklyFocus(twoOfTwo, 2).kind).toBe('on_track');
  });

  it('kcal_over, kcal_under and fibre_low rules', () => {
    expect(
      weeklyFocus(
        week.map((d) => day(d, { ...good, kcal: 2300 })),
        7,
      ),
    ).toMatchObject({
      kind: 'kcal_over',
      count: 7,
    });
    expect(
      weeklyFocus(
        week.map((d) => day(d, { ...good, kcal: 1400 })),
        7,
      ),
    ).toMatchObject({
      kind: 'kcal_under',
      count: 7,
    });
    expect(
      weeklyFocus(
        week.map((d) => day(d, { ...good, fibre_g: 15 })),
        7,
      ),
    ).toMatchObject({
      kind: 'fibre_low',
      count: 7,
    });
    // thresholds are exclusive: exactly 110 % / 90 % do not count
    expect(
      weeklyFocus(
        week.map((d) => day(d, { ...good, kcal: 2200, protein_g: 108 })),
        7,
      ).kind,
    ).toBe('on_track');
  });

  it('picks the rule with the most days; ties go to the higher priority (protein first)', () => {
    const days = week.map((d, i) =>
      day(d, { ...good, protein_g: i < 4 ? 80 : 130, kcal: i < 6 ? 2400 : 2000 }),
    );
    expect(weeklyFocus(days, 7)).toMatchObject({ kind: 'kcal_over', count: 6 });
    const tie = week.map((d, i) =>
      day(d, { ...good, protein_g: i < 5 ? 80 : 130, fibre_g: i < 5 ? 10 : 30 }),
    );
    expect(weeklyFocus(tie, 7)).toMatchObject({ kind: 'protein_low', count: 5 });
  });

  it('ignores nutrient rules without targets', () => {
    const days = week.map((d) => ({ ...day(d, { protein_g: 1 }), target: undefined }));
    expect(weeklyFocus(days, 7).kind).toBe('on_track');
  });
});

describe('weeklySummary', () => {
  const entries: InsightLogEntry[] = [
    // Mon–Fri logged, weekend not
    entry(
      '2026-11-02',
      'Haferflocken',
      { kcal: 600, protein_g: 20, carbs_g: 100, fat_g: 10 },
      'food00000000001',
    ),
    entry('2026-11-02', 'Nudeln', { kcal: 1200, protein_g: 40, carbs_g: 200, fat_g: 20 }),
    entry(
      '2026-11-03',
      'Haferflocken',
      { kcal: 600, protein_g: 20, carbs_g: 100, fat_g: 10 },
      'food00000000001',
    ),
    entry('2026-11-03', 'Pizza', { kcal: 1600, protein_g: 60, carbs_g: 180, fat_g: 60 }),
    entry(
      '2026-11-04',
      'Haferflocken',
      { kcal: 600, protein_g: 20, carbs_g: 100, fat_g: 10 },
      'food00000000001',
    ),
    entry('2026-11-05', 'Salat', { kcal: 400, protein_g: 30, carbs_g: 20, fat_g: 20 }),
    entry('2026-11-06', 'Salat', { kcal: 1000, protein_g: 130, carbs_g: 50, fat_g: 30 }),
    // outside the week
    entry('2026-11-01', 'Kuchen', { kcal: 3000 }),
    entry('2026-11-09', 'Kuchen', { kcal: 3000 }),
    { ...entry('2026-11-04', 'Gelöscht', { kcal: 5000 }), deleted: true },
  ];

  it('aggregates a past week (Mon–Sun) over logged days', () => {
    const s = weeklySummary({
      date: '2026-11-05',
      entries,
      targets: [target],
      today: '2026-12-06',
      weights: [
        { measured_at: at('2026-11-01'), weight_kg: 80 },
        { measured_at: at('2026-11-07'), weight_kg: 79 },
      ],
    });
    expect(s.weekStart).toBe('2026-11-02');
    expect(s.weekEnd).toBe('2026-11-08');
    expect(s.days).toHaveLength(7);
    expect(s.elapsedDays).toBe(7);
    expect(s.loggedDays).toBe(5);
    // (1800 + 2200 + 600 + 400 + 1000) / 5
    expect(s.avgKcal).toBe(1200);
    expect(s.avgTargetKcal).toBe(2000);
    expect(s.avgMacros).toEqual({ protein_g: 64, carbs_g: 150, fat_g: 32, fibre_g: 0 });
    const p = 320 * 4;
    const c = 750 * 4;
    const f = 160 * 9;
    expect(s.macroSplit!.protein).toBeCloseTo((p / (p + c + f)) * 100, 10);
    expect(s.macroSplit!.fat).toBeCloseTo((f / (p + c + f)) * 100, 10);
    expect(s.targetMacroSplit!.protein).toBeCloseTo((480 / (480 + 920 + 603)) * 100, 10);
    expect(s.topFoods[0]).toMatchObject({ name: 'Haferflocken', count: 3, kcal: 1800 });
    expect(s.topFoods.map((f) => f.name)).toEqual(['Haferflocken', 'Salat', 'Pizza', 'Nudeln']);
    // streak as of Sunday: weekend not logged → 0
    expect(s.streak).toBe(0);
    expect(s.weightDelta!.delta_kg).toBeCloseTo(-(1 - 0.9 ** 6), 10);
    // 2 missed days → nutrient rules: kcal < 1500 on 3 days, protein < 108 g on 4 days,
    // fibre (none logged) below 24 g on all 5 days → the rule with the most days wins
    expect(s.focus).toEqual({ kind: 'fibre_low', count: 5, total: 5 });
  });

  it('counts the streak up to Sunday across the previous week', () => {
    const all = week.map((d) => entry(d, 'Apfel', { kcal: 2000, protein_g: 120, fibre_g: 30 }));
    const s = weeklySummary({
      date: '2026-11-02',
      entries: all,
      targets: [target],
      loggedDates: [...week, '2026-11-01', '2026-10-31'],
      today: '2026-12-06',
    });
    expect(s.streak).toBe(9);
    expect(s.focus.kind).toBe('on_track');
    expect(s.weightDelta).toBeNull();
  });

  it('in the current week only counts elapsed days and uses today for the streak', () => {
    const s = weeklySummary({
      date: '2026-11-04',
      entries: [
        entry('2026-11-02', 'Apfel', { kcal: 2000, protein_g: 120, fibre_g: 30 }),
        entry('2026-11-03', 'Apfel', { kcal: 2000, protein_g: 120, fibre_g: 30 }),
      ],
      targets: [target],
      today: '2026-11-04',
    });
    expect(s.elapsedDays).toBe(3);
    expect(s.streak).toBe(2);
    expect(s.focus.kind).toBe('on_track');
  });

  it('handles an empty week and missing targets', () => {
    const s = weeklySummary({ date: '2026-11-04', entries: [], targets: [], today: '2026-12-06' });
    expect(s.avgKcal).toBeNull();
    expect(s.avgTargetKcal).toBeNull();
    expect(s.avgMacros).toBeNull();
    expect(s.macroSplit).toBeNull();
    expect(s.topFoods).toEqual([]);
    expect(s.focus.kind).toBe('no_data');
  });

  it('a future week has no elapsed days and no streak', () => {
    const s = weeklySummary({
      date: '2026-12-20',
      entries,
      targets: [target],
      today: '2026-12-06',
    });
    expect(s.elapsedDays).toBe(0);
    expect(s.streak).toBe(0);
  });

  it('uses the target valid on each day (versioned targets)', () => {
    const later = { ...target, valid_from: '2026-11-05', kcal: 1800, modified_at: 2 };
    const s = weeklySummary({
      date: '2026-11-02',
      entries: week.map((d) => entry(d, 'Apfel', { kcal: 1900 })),
      targets: [target, later],
      today: '2026-12-06',
    });
    expect(s.days[2]!.target!.kcal).toBe(2000);
    expect(s.days[3]!.target!.kcal).toBe(1800);
    expect(s.avgTargetKcal).toBeCloseTo((3 * 2000 + 4 * 1800) / 7, 10);
  });
});
