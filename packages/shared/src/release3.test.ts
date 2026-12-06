// T16 (Release 3): training/rest days, CSV weight import, recipe ingredient parsing, share report.
import { describe, expect, it } from 'vitest';
import {
  automaticDayType,
  dayTypeFor,
  resolveDayType,
  setDayTypeOverride,
  targetForDay,
  workoutDates,
} from './dayType';
import { ingredientGrams, parseIngredientLine, cleanIngredientName } from './recipeImport';
import { profileSchema } from './schemas';
import { isShareLinkExpired, sharePath, shareReportSchema } from './share';
import { weeklySummary, type InsightTarget } from './trends';
import { emptyNutrients } from './nutrition';
import {
  csvWeightExternalId,
  parseCsvDateTime,
  parseCsvNumber,
  parseWeightCsv,
  splitCsvLine,
} from './weightCsv';

function at(date: string, hour = 7, minute = 0): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, hour, minute).getTime();
}

function target(
  valid_from: string,
  kcal: number,
  day_type = 'all',
  modified_at = 1,
): InsightTarget {
  return {
    valid_from,
    modified_at,
    deleted: false,
    day_type,
    kcal,
    protein_g: 100,
    carbs_g: 200,
    fat_g: 70,
    fibre_g: 30,
  };
}

describe('training and rest days', () => {
  const dates = workoutDates([
    { start: at('2026-03-02', 18) },
    { start: at('2026-03-04', 6), deleted: true },
  ]);

  it('collects local workout dates and ignores deleted workouts', () => {
    expect([...dates]).toEqual(['2026-03-02']);
    expect([...workoutDates([{ start: 0 }], () => '1970-01-01')]).toEqual(['1970-01-01']);
  });

  it('defaults to training with a workout, rest otherwise; override wins', () => {
    expect(resolveDayType('2026-03-02', null, dates)).toEqual({
      type: 'training',
      source: 'workout',
    });
    expect(resolveDayType('2026-03-03', {}, dates)).toEqual({ type: 'rest', source: 'default' });
    expect(resolveDayType('2026-03-02', { '2026-03-02': 'rest' }, dates)).toEqual({
      type: 'rest',
      source: 'override',
    });
    expect(resolveDayType('2026-03-03', { '2026-03-03': 'training' }, dates).type).toBe('training');
    expect(automaticDayType('2026-03-03', dates)).toBe('rest');
  });

  it('stores overrides only when they differ from automatic and prunes old ones', () => {
    const today = '2026-03-10';
    let o = setDayTypeOverride(null, '2026-03-03', 'training', 'rest', today);
    expect(o).toEqual({ '2026-03-03': 'training' });
    o = setDayTypeOverride(o, '2026-03-02', 'training', 'training', today);
    expect(o).toEqual({ '2026-03-03': 'training' });
    o = setDayTypeOverride(o, '2026-03-03', null, 'rest', today);
    expect(o).toEqual({});
    o = setDayTypeOverride(
      { '2024-01-01': 'rest', '2026-03-01': 'rest' },
      '2026-03-05',
      'rest',
      'training',
      today,
    );
    expect(o).toEqual({ '2026-03-01': 'rest', '2026-03-05': 'rest' });
  });

  it('picks the day-type target and falls back to the general one', () => {
    const list = [
      target('2026-01-01', 2000),
      target('2026-02-01', 2400, 'training'),
      target('2026-02-01', 1800, 'rest'),
      target('2026-03-05', 2500, 'training'),
    ];
    expect(targetForDay(list, '2026-03-02', 'training')!.kcal).toBe(2400);
    expect(targetForDay(list, '2026-03-06', 'training')!.kcal).toBe(2500);
    expect(targetForDay(list, '2026-03-02', 'rest')!.kcal).toBe(1800);
    expect(targetForDay(list, '2026-03-02', null)!.kcal).toBe(2000);
    expect(targetForDay(list, '2026-01-15', 'training')!.kcal).toBe(2000);
  });

  it('dayTypeFor is null when the feature is off', () => {
    expect(
      dayTypeFor('2026-03-02', { enabled: false, overrides: null, datesWithWorkout: dates }),
    ).toBeNull();
    expect(
      dayTypeFor('2026-03-02', { enabled: true, overrides: null, datesWithWorkout: dates }),
    ).toBe('training');
  });

  it('weekly summary uses day-type targets', () => {
    const list = [target('2026-01-01', 2000), target('2026-01-01', 2600, 'training')];
    const summary = weeklySummary({
      date: '2026-03-02',
      entries: [
        {
          date: '2026-03-02',
          name: 'A',
          food: '',
          recipe: '',
          nutrients: { ...emptyNutrients(), kcal: 2600 },
        },
      ],
      targets: list,
      dayType: (d) => (d === '2026-03-02' ? 'training' : 'rest'),
      today: '2026-03-08',
    });
    expect(summary.days[0]!.target!.kcal).toBe(2600);
    expect(summary.days[1]!.target!.kcal).toBe(2000);
  });

  it('weekly summary adds the activity bonus on top of day-type and versioned targets (INT-4)', () => {
    // general target changes mid-week (Thu), training target only on Mon, bonus on Mon + Fri
    const list = [
      target('2026-01-01', 2000),
      target('2026-03-05', 1800),
      target('2026-01-01', 2600, 'training'),
    ];
    const entry = (date: string, kcal: number) => ({
      date,
      name: 'A',
      food: '',
      recipe: '',
      nutrients: { ...emptyNutrients(), kcal },
    });
    const bonus: Record<string, number> = { '2026-03-02': 300, '2026-03-06': 200 };
    const summary = weeklySummary({
      date: '2026-03-02',
      entries: [entry('2026-03-02', 2900), entry('2026-03-03', 2000), entry('2026-03-06', 2000)],
      targets: list,
      dayType: (d) => (d === '2026-03-02' ? 'training' : 'rest'),
      activityBonus: (d) => bonus[d] ?? 0,
      today: '2026-03-08',
    });
    expect(summary.days.map((d) => d.target!.kcal)).toEqual([
      2900, 2000, 2000, 1800, 2000, 1800, 1800,
    ]);
    // macros stay unchanged by the bonus
    expect(summary.days[0]!.target!.protein_g).toBe(list[2]!.protein_g);
    // average over the three logged days: (2900 + 2000 + 2000) / 3
    expect(summary.avgTargetKcal).toBe(2300);
    // the over-target focus rule sees the raised target (2900 ≤ 2900 × 1.1)
    expect(summary.focus.kind).not.toBe('kcal_over');
  });

  it('profile schema defaults the new fields for older records', () => {
    const base = {
      id: 'p'.repeat(15),
      owner: 'u'.repeat(15),
      modified_at: 1,
      deleted: false,
      birth_year: 1990,
      sex: 'female',
      height_cm: 170,
      activity: 'light',
      goal: 'lose',
      pace_kg_week: 0.5,
      show_calories: true,
      no_numbers: false,
      activity_adjust: 'off',
      macro_mode: 'grams',
      sources: null,
      onboarded: true,
    };
    const parsed = profileSchema.parse(base);
    expect(parsed.training_days).toBe(false);
    expect(parsed.day_type_overrides).toBeNull();
    expect(
      profileSchema.safeParse({ ...base, day_type_overrides: { '2026-03-01': 'cheat' } }).success,
    ).toBe(false);
  });
});

describe('CSV weight import', () => {
  it('splits quoted cells and parses numbers and dates', () => {
    expect(splitCsvLine('2026-03-01,"82,5", 18', ',')).toEqual(['2026-03-01', '82,5', '18']);
    expect(splitCsvLine('"a ""b""";c', ';')).toEqual(['a "b"', 'c']);
    expect(parseCsvNumber('82,5')).toBe(82.5);
    expect(parseCsvNumber('82.5 kg')).toBe(82.5);
    expect(parseCsvNumber('18 %')).toBe(18);
    expect(parseCsvNumber('abc')).toBeNull();
    expect(parseCsvNumber('')).toBeNull();
    expect(parseCsvDateTime('2026-03-01')).toEqual({ date: '2026-03-01', time: null });
    expect(parseCsvDateTime('2026-03-01 07:30:00')).toEqual({ date: '2026-03-01', time: '07:30' });
    expect(parseCsvDateTime('01.03.2026 7:05')).toEqual({ date: '2026-03-01', time: '07:05' });
    expect(parseCsvDateTime('1.3.26')).toEqual({ date: '2026-03-01', time: null });
    expect(parseCsvDateTime('2026-02-30')).toBeNull();
    expect(parseCsvDateTime('gestern')).toBeNull();
    const zoned = parseCsvDateTime('2026-03-01T06:30:00Z');
    expect(zoned?.date).toBe(new Date(Date.UTC(2026, 2, 1, 6, 30)).toLocaleDateString('sv'));
  });

  it('parses a German semicolon file with header, body fat and decimal commas', () => {
    const csv = 'Datum;Gewicht (kg);Körperfett (%)\n01.03.2026;82,5;21,4\n02.03.2026 07:15;82,1;\n';
    const r = parseWeightCsv(csv, [], '2026-03-10');
    expect(r.hasHeader).toBe(true);
    expect(r.delimiter).toBe(';');
    expect(r.counts).toEqual({ new: 2, duplicate: 0, invalid: 0 });
    expect(r.rows[0]).toMatchObject({
      status: 'new',
      date: '2026-03-01',
      time: '08:00',
      weight_kg: 82.5,
      body_fat_pct: 21.4,
      external_id: csvWeightExternalId('2026-03-01', '08:00', 82.5),
      measured_at: at('2026-03-01', 8),
    });
    expect(r.rows[1]).toMatchObject({ time: '07:15', weight_kg: 82.1, body_fat_pct: 0 });
  });

  it('works without a header (date, weight, fat) and with header columns in any order', () => {
    expect(parseWeightCsv('2026-03-01,80\n2026-03-02,79.8,20', [], '2026-03-10').counts.new).toBe(
      2,
    );
    const r = parseWeightCsv('weight,body fat,date\n80,19,2026-03-01', [], '2026-03-10');
    expect(r.rows[0]).toMatchObject({ date: '2026-03-01', weight_kg: 80, body_fat_pct: 19 });
  });

  it('flags invalid rows with a reason', () => {
    const csv = [
      'Datum,Gewicht,Fett',
      'kein datum,80,',
      '2026-03-01,abc,',
      '2026-03-01,5,',
      '2026-03-01,80,90',
      '2030-01-01,80,',
      '2026-03-01',
      '2026-03-01 25:00,80,',
    ].join('\n');
    const reasons = parseWeightCsv(csv, [], '2026-03-10').rows.map((r) =>
      r.status === 'invalid' ? r.reason : r.status,
    );
    expect(reasons).toEqual([
      'date',
      'weight',
      'weight_range',
      'body_fat',
      'future',
      'columns',
      'date',
    ]);
  });

  it('dedupes against existing entries and within the file', () => {
    const existing = [
      { measured_at: at('2026-03-01', 6, 45), weight_kg: 82.5, external_id: '' },
      // imported earlier, then edited in the app: the id still marks it as imported
      { measured_at: at('2026-03-03', 8), weight_kg: 70, external_id: 'csv:2026-03-03T08:00:81' },
      { measured_at: at('2026-03-04', 8), weight_kg: 81, deleted: true },
    ];
    const csv = [
      '2026-03-01;82,5', // same day, same weight (manual entry) → duplicate
      '2026-03-02;82,0',
      '2026-03-02;82,0', // repeated in the file
      '2026-03-03;81,0', // same external id (earlier import) → duplicate
      '2026-03-04;81,0', // matching entry was deleted → new
      '2026-03-01;83,0', // same day but different weight → new
    ].join('\n');
    const r = parseWeightCsv(csv, existing, '2026-03-10');
    expect(
      r.rows.map((x) => (x.status === 'duplicate' ? `dup:${x.duplicateOf}` : x.status)),
    ).toEqual(['dup:existing', 'new', 'dup:file', 'dup:existing', 'new', 'new']);
    expect(r.counts).toEqual({ new: 3, duplicate: 3, invalid: 0 });
  });

  it('handles BOM, CRLF, blank lines and empty input', () => {
    const r = parseWeightCsv('\uFEFFdate,weight\r\n\r\n2026-03-01,80\r\n', [], '2026-03-10');
    expect(r.counts.new).toBe(1);
    expect(parseWeightCsv('', []).rows).toEqual([]);
  });
});

describe('recipe ingredient parsing', () => {
  it.each([
    ['200 g Mehl', 200, 'g', 'Mehl'],
    ['200g Weizenmehl (Type 405)', 200, 'g', 'Weizenmehl'],
    ['1,5 kg Kartoffeln, festkochend', 1.5, 'kg', 'Kartoffeln'],
    ['1/2 TL Salz', 0.5, 'tl', 'Salz'],
    ['½ TL Zimt', 0.5, 'tl', 'Zimt'],
    ['1 ½ EL Olivenöl', 1.5, 'el', 'Olivenöl'],
    ['1 1/2 Tassen Milch', 1.5, 'tasse', 'Milch'],
    ['2-3 Tomaten', 2.5, null, 'Tomaten'],
    ['3 Eier', 3, null, 'Eier'],
    ['2 Zehen Knoblauch', 2, 'piece', 'Knoblauch'],
    ['1 Prise Salz', 1, 'prise', 'Salz'],
    ['250 ml Milch (3,5 %)', 250, 'ml', 'Milch'],
    ['2 cups flour', 2, 'tasse', 'flour'],
    ['Salz und Pfeffer', null, null, 'Salz und Pfeffer'],
    ['1 Stk. Zwiebel', 1, 'piece', 'Zwiebel'],
  ])('%s', (line, quantity, unit, name) => {
    const p = parseIngredientLine(line);
    if (quantity === null) expect(p.quantity).toBeNull();
    else expect(p.quantity).toBeCloseTo(quantity);
    expect(p.unit).toBe(unit);
    expect(p.name).toBe(name);
  });

  it('converts amounts to grams; counts use the food serving', () => {
    expect(ingredientGrams(parseIngredientLine('200 g Mehl'))).toBe(200);
    expect(ingredientGrams(parseIngredientLine('1,5 kg Kartoffeln'))).toBe(1500);
    expect(ingredientGrams(parseIngredientLine('2 EL Öl'))).toBe(30);
    expect(ingredientGrams(parseIngredientLine('1 Prise Salz'))).toBe(0.5);
    expect(ingredientGrams(parseIngredientLine('3 Eier'))).toBeNull();
    expect(ingredientGrams(parseIngredientLine('3 Eier'), { servings: [{ grams: 60 }] })).toBe(180);
    expect(ingredientGrams(parseIngredientLine('Salz'))).toBeNull();
  });

  it('cleans names', () => {
    expect(cleanIngredientName('Zwiebel, fein gehackt')).toBe('Zwiebel');
    expect(cleanIngredientName('von 1 Zitrone [Bio]')).toBe('1 Zitrone');
  });
});

describe('share report', () => {
  it('builds the client path and detects expiry', () => {
    expect(sharePath('abc')).toBe('/share/abc');
    const now = Date.UTC(2026, 2, 1, 12);
    expect(isShareLinkExpired('2026-03-01 11:59:59.000Z', now)).toBe(true);
    expect(isShareLinkExpired('2026-03-02T12:00:00.000Z', now)).toBe(false);
    expect(isShareLinkExpired('kaputt', now)).toBe(true);
  });

  it('validates a report document', () => {
    const report = {
      owner_name: 'Anna',
      from_date: '2026-03-01',
      to_date: '2026-03-01',
      expires_at: '2026-03-08 12:00:00.000Z',
      generated_at: '2026-03-01T12:00:00.000Z',
      days: [
        {
          date: '2026-03-01',
          day_type: 'all',
          nutrients: {
            kcal: 1,
            protein_g: 0,
            carbs_g: 0,
            fat_g: 0,
            fibre_g: 0,
            sugar_g: 0,
            salt_g: 0,
          },
          target: null,
          entries: [],
        },
      ],
      weights: [],
      targets: [],
    };
    expect(shareReportSchema.parse(report).days).toHaveLength(1);
    expect(shareReportSchema.safeParse({ ...report, from_date: 'x' }).success).toBe(false);
  });
});
