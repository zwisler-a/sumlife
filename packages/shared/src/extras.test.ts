// T12 nutrition extras: flags, micronutrients, food-quality feedback.
import { describe, expect, it } from 'vitest';
import { flagConflicts, foodFlags, normalizeDietPrefs, normalizeFoodFlags } from './flags';
import { mainMicros, microRows, parseMicroKey, weeklyMicros } from './micros';
import {
  dayQuality,
  isVegOrFruit,
  periodQuality,
  rateQuality,
  vegKind,
  vegPortions,
} from './quality';
import { emptyNutrients } from './nutrition';
import { profileSchema } from './schemas';
import type { NutrientSet } from './types';

const n = (patch: Partial<NutrientSet>): NutrientSet => ({ ...emptyNutrients(), ...patch });

describe('profile', () => {
  it('profile schema defaults the new fields for older records', () => {
    const parsed = profileSchema.parse({
      id: 'abcdefghijklmno',
      owner: 'abcdefghijklmnp',
      modified_at: 1,
      deleted: false,
      birth_year: 0,
      sex: '',
      height_cm: 0,
      activity: '',
      goal: '',
      pace_kg_week: 0,
      show_calories: true,
      no_numbers: false,
      activity_adjust: '',
      macro_mode: '',
      sources: null,
      onboarded: true,
    });
    expect(parsed.diet_prefs).toBeNull();
  });

  it('ignores a stale water_goal_ml of records from before ADR-0070', () => {
    const parsed = profileSchema.parse({
      id: 'abcdefghijklmno',
      owner: 'abcdefghijklmnp',
      modified_at: 1,
      deleted: false,
      birth_year: 0,
      sex: '',
      height_cm: 0,
      activity: '',
      goal: '',
      pace_kg_week: 0,
      show_calories: true,
      no_numbers: false,
      activity_adjust: '',
      macro_mode: '',
      sources: null,
      onboarded: true,
      water_goal_ml: 2500,
    });
    expect(parsed).not.toHaveProperty('water_goal_ml');
  });
});

describe('flags', () => {
  const milk = { allergens: ['milch'], diet_flags: [] };
  const lactoseFreeMilk = { allergens: ['milch'], diet_flags: ['laktosefrei'] };
  const bread = { allergens: ['gluten'], diet_flags: ['vegan'] };
  const unknown = { allergens: null, diet_flags: null };

  it('reports diet conflicts only when proven by the data', () => {
    expect(flagConflicts(milk, ['vegan'])).toEqual([
      { kind: 'diet', pref: 'vegan', allergens: ['milch'] },
    ]);
    expect(flagConflicts(milk, ['laktosefrei'])).toHaveLength(1);
    expect(flagConflicts(lactoseFreeMilk, ['laktosefrei'])).toEqual([]);
    expect(flagConflicts(milk, ['vegetarisch'])).toEqual([]);
    expect(flagConflicts(bread, ['vegan', 'glutenfrei'])).toEqual([
      { kind: 'diet', pref: 'glutenfrei', allergens: ['gluten'] },
    ]);
    expect(flagConflicts(unknown, ['vegan', 'glutenfrei'])).toEqual([]);
    expect(flagConflicts({ allergens: ['fisch'] }, ['vegetarisch'])).toHaveLength(1);
  });

  it('reports avoided allergens', () => {
    expect(flagConflicts({ allergens: ['erdnuesse', 'soja'] }, ['erdnuesse'])).toEqual([
      { kind: 'allergen', allergen: 'erdnuesse' },
    ]);
    expect(flagConflicts(milk, [])).toEqual([]);
    expect(flagConflicts(milk, null)).toEqual([]);
  });

  it('normalises preferences and lists flags in order', () => {
    expect(normalizeDietPrefs(['senf', 'vegan', 'x', 'vegan', 'glutenfrei'])).toEqual([
      'vegan',
      'glutenfrei',
      'senf',
    ]);
    expect(
      foodFlags({ allergens: ['milch', 'gluten', 'foo'], diet_flags: ['bio', 'vegan'] }),
    ).toEqual({ allergens: ['gluten', 'milch'], diet: ['vegan', 'bio'] });
  });

  it('normalises user-entered food flags, empty = unknown', () => {
    expect(normalizeFoodFlags({ allergens: ['milch', 'x', 'eier'], diet_flags: ['bio'] })).toEqual({
      allergens: ['eier', 'milch'],
      diet_flags: ['bio'],
    });
    expect(normalizeFoodFlags({ allergens: [], diet_flags: ['keto'] })).toEqual({
      allergens: null,
      diet_flags: null,
    });
  });
});

describe('micros', () => {
  it('rates the four main micronutrients', () => {
    const rows = mainMicros(n({ fibre_g: 24, sugar_g: 60, sat_fat_g: 10, salt_g: 6 }), 25);
    expect(rows.map((r) => [r.key, r.reference, r.ok])).toEqual([
      ['fibre_g', 25, false],
      ['sugar_g', 50, false],
      ['sat_fat_g', 20, true],
      ['salt_g', 6, true],
    ]);
    expect(mainMicros(n({ fibre_g: 30 }))[0]).toMatchObject({ reference: 30, ok: true, ratio: 1 });
  });

  it('parses micro keys and orders vitamins/minerals', () => {
    expect(parseMicroKey('vitamin_b12_ug')).toEqual({ name: 'vitamin_b12', unit: 'µg' });
    expect(parseMicroKey('iron_mg')).toEqual({ name: 'iron', unit: 'mg' });
    expect(parseMicroKey('weird')).toBeNull();
    expect(
      microRows({ iron_mg: 2, vitamin_c_mg: 10, zz_new_mg: 1, aa_new_g: 1, zero_mg: 0 }).map(
        (r) => r.key,
      ),
    ).toEqual(['vitamin_c_mg', 'iron_mg', 'aa_new_g', 'zz_new_mg']);
    expect(microRows({ iron_mg: 1, vitamin_k_ug: 2, vitamin_e_mg: 1 }).map((r) => r.key)).toEqual([
      'vitamin_e_mg',
      'vitamin_k_ug',
      'iron_mg',
    ]);
    expect(microRows(undefined)).toEqual([]);
  });

  it('averages a week over logged days', () => {
    const week = '2026-11-30';
    const entries = [
      { date: '2026-11-30', nutrients: n({ fibre_g: 20, micros: { vitamin_c_mg: 40 } }) },
      { date: '2026-11-30', nutrients: n({ fibre_g: 10 }) },
      { date: '2026-12-02', nutrients: n({ fibre_g: 30, micros: { vitamin_c_mg: 20 } }) },
      { date: '2026-12-02', nutrients: n({ fibre_g: 100 }), deleted: true },
      { date: '2026-12-07', nutrients: n({ fibre_g: 100 }) },
    ];
    const result = weeklyMicros(entries, week);
    expect(result.loggedDays).toBe(2);
    expect(result.average?.fibre_g).toBe(30);
    expect(result.average?.micros?.vitamin_c_mg).toBe(30);
    expect(weeklyMicros([], week)).toEqual({ loggedDays: 0, average: null });
  });
});

describe('quality', () => {
  it('detects vegetables and fruit by name', () => {
    expect(isVegOrFruit('Brokkoli, gekocht')).toBe(true);
    expect(isVegOrFruit('Apfel')).toBe(true);
    expect(isVegOrFruit('Gemischter Salat')).toBe(true);
    expect(isVegOrFruit('Apfelsaft')).toBe(false);
    expect(isVegOrFruit('Zwiebelkuchen')).toBe(false);
    expect(isVegOrFruit('Magerquark')).toBe(false);
  });

  it('does not let „eis“ or „limo“ hide rice, meat, lettuce, berries or limes', () => {
    for (const name of ['Eisbergsalat', 'Preiselbeeren', 'Limone']) {
      expect(vegKind(name), name).toBe('veg');
    }
    for (const name of [
      'Reis mit Gemüse',
      'Hähnchen mit Brokkoli und Reis',
      'Gemüse-Fleisch-Pfanne',
      'Gemüsereis',
    ]) {
      expect(vegKind(name), name).toBe('mixed');
    }
    expect(vegKind('Erdbeereis')).toBe('none');
    expect(vegKind('Vanilleeis')).toBe('none');
    expect(vegKind('Milchreis')).toBe('none');
  });

  it('knows more vegetables and fruit and no longer mistakes mangold for mango', () => {
    for (const name of [
      'Mais',
      'Zitrone',
      'Süßkartoffel',
      'Mangold',
      'Aprikose',
      'Rote Beete',
      'Pak Choi',
      'Wirsing',
      'Ratatouille',
    ]) {
      expect(vegKind(name), name).toBe('veg');
    }
    expect(vegKind('Kartoffeln')).toBe('none');
  });

  it('treats products made from vegetables or fruit as no portion', () => {
    for (const name of [
      'Traubenzucker',
      'Tomatenmark',
      'Gemüsebrühe',
      'Apfelessig',
      'Olivenöl',
      'Kürbiskerne',
      'Maisstärke',
      'Apfelsaft trübe',
      'Erdbeer Joghurt',
      'Nudelsalat',
      'Wurstsalat',
      'Kartoffelsalat',
      'Thunfischsalat',
    ]) {
      expect(vegKind(name), name).toBe('none');
    }
  });

  it('marks dishes with a main component as mixed', () => {
    for (const name of [
      'Chili con Carne',
      'Spaghetti Bolognese',
      'Joghurt mit Erdbeeren',
      'Rührei mit Tomaten',
      'Schweinebraten mit Rotkohl',
      'Erbsensuppe mit Würstchen',
    ]) {
      expect(vegKind(name), name).toBe('mixed');
    }
  });

  it('counts portions by amount: 100 g each, a third of mixed dishes, drinks at most one', () => {
    expect(vegPortions({ name: 'Brokkoli', grams: 250, unit: 'g' })).toBe(2.5);
    expect(vegPortions({ name: 'Zwiebel', grams: 10, unit: 'g' })).toBeCloseTo(0.1);
    expect(vegPortions({ name: 'Hähnchen mit Brokkoli und Reis', grams: 450 })).toBeCloseTo(1.5);
    expect(vegPortions({ name: 'Mango Smoothie', grams: 300, unit: 'ml' })).toBe(1);
    expect(vegPortions({ name: 'Cola', grams: 330, unit: 'ml' })).toBe(0);
    // unknown amount (Schnell-Eintrag): one portion
    expect(vegPortions({ name: 'Salat', grams: 0, unit: 'serving' })).toBe(1);
    expect(vegPortions({ name: 'Salat' })).toBe(1);
  });

  it('rates the amount instead of the number of entries', () => {
    const veg = (entries: { name: string; grams: number }[]) =>
      dayQuality(entries.map((e) => ({ ...e, unit: 'g' as const, nutrients: n({}) }))).find(
        (i) => i.kind === 'veg',
      )?.level;
    // one big salad is plenty
    expect(veg([{ name: 'Großer gemischter Salat', grams: 450 }])).toBe('good');
    // three pinches of onion, garlic paste and stock are not
    expect(
      veg([
        { name: 'Zwiebel', grams: 10 },
        { name: 'Tomatenmark', grams: 20 },
        { name: 'Gemüsebrühe', grams: 250 },
      ]),
    ).toBe('improve');
    expect(veg([{ name: 'Apfel', grams: 200 }])).toBe('ok');
  });

  it('leaves the sugar of whole fruit out of the sugar rule, but not juice', () => {
    const sugar = (entries: { name: string; unit: 'g' | 'ml'; sugar_g: number }[]) =>
      dayQuality(
        entries.map((e) => ({ name: e.name, unit: e.unit, grams: 300, nutrients: n(e) })),
      ).find((i) => i.kind === 'sugar')?.level;
    expect(sugar([{ name: 'Äpfel und Bananen', unit: 'g', sugar_g: 90 }])).toBe('good');
    expect(sugar([{ name: 'Apfelsaft', unit: 'ml', sugar_g: 90 }])).toBe('improve');
    expect(sugar([{ name: 'Mango Smoothie', unit: 'ml', sugar_g: 90 }])).toBe('improve');
  });

  it('rates days with simple rules', () => {
    const good = rateQuality(
      n({ kcal: 2000, protein_g: 110, fibre_g: 30, sugar_g: 30, salt_g: 5 }),
      4,
      { protein_g: 120, fibre_g: 30 },
    );
    expect(good.every((i) => i.level === 'good')).toBe(true);
    const bad = rateQuality(
      n({ kcal: 2000, protein_g: 20, fibre_g: 5, sugar_g: 120, salt_g: 12 }),
      0,
    );
    expect(bad.map((i) => i.level)).toEqual([
      'improve',
      'improve',
      'improve',
      'improve',
      'improve',
    ]);
    const ok = rateQuality(
      n({ kcal: 1000, protein_g: 35, fibre_g: 18, sugar_g: 60, salt_g: 7 }),
      2,
    );
    expect(ok.map((i) => i.level)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
  });

  it('rates entries of a day and of a period', () => {
    expect(dayQuality([])).toEqual([]);
    const day = dayQuality([
      { name: 'Apfel', grams: 200, nutrients: n({ kcal: 100, fibre_g: 4 }) },
      { name: 'Cola', nutrients: n({ kcal: 400, sugar_g: 100 }) },
      { name: 'Banane', nutrients: n({}), deleted: true },
    ]);
    expect(day.find((i) => i.kind === 'veg')?.level).toBe('ok');
    expect(day.find((i) => i.kind === 'sugar')?.level).toBe('improve');

    const week = periodQuality([
      { date: '2026-12-01', name: 'Cola', nutrients: n({ sugar_g: 60 }) },
      { date: '2026-12-02', name: 'Wasser', nutrients: n({ sugar_g: 0 }) },
    ]);
    // 30 g sugar per day on average → good
    expect(week.find((i) => i.kind === 'sugar')?.level).toBe('good');
    expect(periodQuality([])).toEqual([]);
  });
});
