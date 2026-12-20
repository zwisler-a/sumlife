import { describe, expect, it } from 'vitest';
import {
  buildFoodEntry,
  buildQuickAddEntry,
  combineDateTime,
  copyEntries,
  daySummary,
  defaultQuantity,
  entryFoodKey,
  foodDisplayName,
  foodFromEntry,
  frequentFoods,
  groupEntries,
  chronologicalEntries,
  moveToDate,
  nutrientsForQuantity,
  prefillQuantity,
  recentFoods,
  relogEntry,
  timeOfDay,
  totalNutrients,
  type LoggableFood,
  type LoggedEntry,
} from './logging';
import { emptyNutrients } from './nutrition';
import type { NutrientSet } from './types';

const banana: LoggableFood = {
  id: 'banana000000001',
  name_de: 'Banane',
  base_unit: 'g',
  nutrients_per_100: {
    kcal: 89,
    kj: 0,
    protein_g: 1.1,
    carbs_g: 23,
    sugar_g: 12,
    fat_g: 0.3,
    sat_fat_g: 0.1,
    fibre_g: 2.6,
    salt_g: 0,
  },
  servings: [{ label: '1 Stück', grams: 120 }],
};

const milk: LoggableFood = {
  id: 'milk00000000001',
  name_de: 'Milch 1,5 %',
  brand: 'Hof',
  base_unit: 'ml',
  nutrients_per_100: { ...emptyNutrients(), kcal: 47, kj: 197, protein_g: 3.4, carbs_g: 4.8 },
  servings: [
    { label: '1 Glas', grams: 200 },
    { label: '1 Tasse', grams: 150 },
  ],
};

function n(kcal: number, protein_g = 0, carbs_g = 0, fat_g = 0): NutrientSet {
  return { ...emptyNutrients(), kcal, kj: kcal * 4.184, protein_g, carbs_g, fat_g };
}

let seq = 0;
function entry(overrides: Partial<LoggedEntry> = {}): LoggedEntry {
  seq += 1;
  return {
    id: `entry${String(seq).padStart(10, '0')}`,
    date: '2026-12-06',
    logged_at: combineDateTime('2026-12-06', '08:00') + seq,
    food: '',
    name: 'Etwas',
    quantity: 100,
    unit: 'g',
    grams: 100,
    nutrients: n(100),
    input_method: 'search',
    deleted: false,
    ...overrides,
  };
}

describe('building entries', () => {
  it('scales a food to the chosen quantity in every unit', () => {
    expect(nutrientsForQuantity(banana, { quantity: 1, unit: 'piece' })).toMatchObject({
      grams: 120,
      nutrients: { kcal: 107, protein_g: 1.3, carbs_g: 27.6 },
    });
    expect(nutrientsForQuantity(banana, { quantity: 150, unit: 'g' }).nutrients.kcal).toBe(134);
    // kJ is derived when the source only had kcal
    expect(nutrientsForQuantity(banana, { quantity: 100, unit: 'g' }).nutrients.kj).toBe(372);
    expect(
      nutrientsForQuantity(milk, { quantity: 2, unit: 'serving', servingLabel: '1 Tasse' }),
    ).toMatchObject({ grams: 300, nutrients: { kcal: 141 } });
    expect(() => nutrientsForQuantity(milk, { quantity: 1, unit: 'piece' })).toThrow();
  });

  it('builds a food entry with name, brand and context', () => {
    const e = buildFoodEntry(
      milk,
      { quantity: 250, unit: 'ml' },
      { date: '2026-12-06', logged_at: 1, input_method: 'barcode' },
    );
    expect(e).toMatchObject({
      food: milk.id,
      name: 'Milch 1,5 % (Hof)',
      quantity: 250,
      unit: 'ml',
      grams: 250,
      input_method: 'barcode',
    });
    expect(e.nutrients.kcal).toBe(118);
    expect(foodDisplayName({ name_de: 'Apfel', brand: ' ' })).toBe('Apfel');
  });

  it('builds quick-add entries with kJ and no food', () => {
    const e = buildQuickAddEntry(
      { kcal: 300, protein_g: 20, carbs_g: null },
      { date: '2026-12-06', logged_at: 5, name: 'Schnelleintrag' },
    );
    expect(e).toMatchObject({
      food: '',
      name: 'Schnelleintrag',
      grams: 0,
      input_method: 'quick_add',
      nutrients: { kcal: 300, kj: 1255, protein_g: 20, carbs_g: 0, fat_g: 0 },
    });
  });

  it('pre-fills the last quantity or a sensible default', () => {
    expect(defaultQuantity(banana)).toEqual({ quantity: 1, unit: 'piece' });
    expect(defaultQuantity(milk)).toEqual({ quantity: 1, unit: 'serving', servingLabel: '1 Glas' });
    expect(defaultQuantity({ base_unit: 'g', servings: [] })).toEqual({ quantity: 100, unit: 'g' });
    expect(prefillQuantity(banana, { quantity: 2, unit: 'piece', grams: 240 })).toEqual({
      quantity: 2,
      unit: 'piece',
    });
    expect(prefillQuantity(milk, { quantity: 2, unit: 'serving', grams: 300 })).toEqual({
      quantity: 2,
      unit: 'serving',
      servingLabel: '1 Tasse',
    });
    // unit no longer available → default
    expect(
      prefillQuantity({ base_unit: 'g', servings: [] }, { quantity: 2, unit: 'piece', grams: 1 }),
    ).toEqual({ quantity: 100, unit: 'g' });
  });

  it('derives an editable food from an entry', () => {
    const e = entry({ quantity: 2, unit: 'piece', grams: 240, nutrients: n(214, 2.6) });
    const food = foodFromEntry(e)!;
    expect(food.nutrients_per_100.kcal).toBeCloseTo(89.17, 1);
    expect(food.servings).toEqual([{ label: '1 Stück', grams: 120 }]);
    expect(nutrientsForQuantity(food, { quantity: 1, unit: 'piece' }).nutrients.kcal).toBe(107);
    expect(foodFromEntry(entry({ grams: 0 }))).toBeNull();
  });
});

describe('aggregation', () => {
  it('sums day totals, ignoring deleted entries', () => {
    const entries = [entry({ nutrients: n(100, 10) }), entry({ nutrients: n(250.5, 5, 30, 8) })];
    entries.push(entry({ nutrients: n(999), deleted: true }));
    const total = totalNutrients(entries);
    expect(total.kcal).toBeCloseTo(350.5);
    expect(total.protein_g).toBe(15);
    expect(total.carbs_g).toBe(30);
  });

  it('lists the day as one chronological list, without deleted entries', () => {
    const late = entry({ logged_at: 2000, nutrients: n(300) });
    const early = entry({ logged_at: 1000, nutrients: n(200) });
    const evening = entry({ logged_at: 9000, nutrients: n(50) });
    const list = chronologicalEntries([late, evening, early, entry({ deleted: true })]);
    expect(list).toEqual([early, late, evening]);
    expect(totalNutrients(list).kcal).toBe(550);
  });

  it('orders entries with the same time by their last edit, stably', () => {
    const a = entry({ logged_at: 1000, modified_at: 5, name: 'A' });
    const b = entry({ logged_at: 1000, modified_at: 3, name: 'B' });
    const c = entry({ logged_at: 500, modified_at: 9, name: 'C' });
    expect(chronologicalEntries([a, b, c]).map((e) => e.name)).toEqual(['C', 'B', 'A']);
    // the input is not reordered in place
    const input = [a, b, c];
    chronologicalEntries(input);
    expect(input.map((e) => e.name)).toEqual(['A', 'B', 'C']);
  });

  it('ignores a stale meal property on entries from before ADR-0070', () => {
    const old = { ...entry({ logged_at: 10 }), meal: 'lunch' } as LoggedEntry;
    const now = entry({ logged_at: 5 });
    expect(chronologicalEntries([old, now])).toEqual([now, old]);
  });

  it('computes remaining calories and macros against the target', () => {
    const s = daySummary([entry({ nutrients: n(1500, 100, 150, 70) })], {
      kcal: 2000,
      protein_g: 120,
      carbs_g: 230,
      fat_g: 60,
    });
    expect(s.kcal).toEqual({ eaten: 1500, target: 2000, remaining: 500, ratio: 0.75 });
    expect(s.protein_g.remaining).toBe(20);
    expect(s.fat_g.remaining).toBe(-10);
    expect(s.fat_g.ratio).toBeCloseTo(70 / 60);
    const none = daySummary([], undefined);
    expect(none.kcal).toEqual({ eaten: 0, target: 0, remaining: 0, ratio: 0 });
  });
});

describe('recent and frequent foods', () => {
  it('lists distinct foods by last use with the last quantity, skipping quick-adds', () => {
    const a1 = entry({ food: 'apple0000000001', name: 'Apfel', logged_at: 100, quantity: 1 });
    const b = entry({ food: 'bread0000000001', name: 'Brot', logged_at: 200 });
    const a2 = entry({ food: 'apple0000000001', name: 'Apfel', logged_at: 300, quantity: 2 });
    const quick = entry({ input_method: 'quick_add', logged_at: 400 });
    const gone = entry({ name: 'Weg', logged_at: 500, deleted: true });
    const recent = recentFoods([a1, b, a2, quick, gone]);
    expect(recent.map((r) => r.key)).toEqual(['food:apple0000000001', 'food:bread0000000001']);
    expect(recent[0]!.last).toBe(a2);
    expect(recent[0]!.count).toBe(2);
    expect(recentFoods([a1, b, a2], 1)).toHaveLength(1);
    // same minute: the newer write is the last quantity
    const s1 = entry({ name: 'Quark', logged_at: 900, quantity: 100, modified_at: 2 });
    const s2 = entry({ name: 'Quark', logged_at: 900, quantity: 50, modified_at: 3 });
    expect(recentFoods([s2, s1])[0]!.last).toBe(s2);
    expect(recentFoods([s1, s2])[0]!.last).toBe(s2);
  });

  it('lists foods logged at least twice by frequency', () => {
    const list = [
      entry({ name: 'Kaffee', logged_at: 1 }),
      entry({ name: 'kaffee ', logged_at: 2 }),
      entry({ name: 'Kaffee', logged_at: 3 }),
      entry({ food: 'food00000000001', name: 'Eintopf', logged_at: 4 }),
      entry({ food: 'food00000000001', name: 'Eintopf (Rest)', logged_at: 5 }),
      entry({ name: 'Einmal', logged_at: 6 }),
    ];
    const frequent = frequentFoods(list);
    expect(frequent.map((f) => [f.key, f.count])).toEqual([
      ['name:kaffee', 3],
      ['food:food00000000001', 2],
    ]);
    expect(entryFoodKey({ food: 'x', name: 'z' })).toBe('food:x');
    expect(entryFoodKey({ food: '', name: ' Z ' })).toBe('name:z');
  });

  it('re-logs an entry with the same quantity in a new context', () => {
    const last = entry({ food: 'f00000000000001', name: 'Apfel', quantity: 2, unit: 'piece' });
    const next = relogEntry(last, { date: '2026-12-07', logged_at: 9 });
    expect(next).toMatchObject({
      date: '2026-12-07',
      logged_at: 9,
      food: 'f00000000000001',
      quantity: 2,
      unit: 'piece',
      nutrients: last.nutrients,
    });
    expect(next).not.toHaveProperty('id');
  });
});

describe('dates, times and copying', () => {
  it('converts between local date/time and epoch ms', () => {
    const ms = combineDateTime('2026-12-06', '07:45');
    expect(timeOfDay(ms)).toBe('07:45');
    expect(new Date(ms).getDate()).toBe(6);
    expect(timeOfDay(moveToDate(ms, '2026-03-29'))).toBe('07:45');
  });

  it('copies a whole day to another date, keeping each time', () => {
    const day = [
      entry({ logged_at: combineDateTime('2026-12-06', '12:10'), name: 'B' }),
      entry({ logged_at: combineDateTime('2026-12-06', '08:00'), name: 'A' }),
      entry({ deleted: true, name: 'X' }),
    ];
    const copies = copyEntries(day, '2026-12-07');
    expect(copies.map((c) => [c.name, c.date, timeOfDay(c.logged_at)])).toEqual([
      ['A', '2026-12-07', '08:00'],
      ['B', '2026-12-07', '12:10'],
    ]);
    expect(copies.every((c) => c.input_method === 'copy')).toBe(true);
    expect(copies[0]).not.toHaveProperty('id');
    expect(copies[0]).not.toHaveProperty('meal');
    expect(totalNutrients(copies).kcal).toBe(200);
  });

  it('copies only the selected entries', () => {
    const coffee = entry({ logged_at: combineDateTime('2026-12-06', '07:30'), name: 'Kaffee' });
    const bread = entry({ logged_at: combineDateTime('2026-12-06', '07:35'), name: 'Brot' });
    const pasta = entry({ logged_at: combineDateTime('2026-12-06', '13:00'), name: 'Nudeln' });
    const copies = copyEntries([pasta, coffee], '2026-12-10');
    expect(copies.map((c) => [c.name, timeOfDay(c.logged_at)])).toEqual([
      ['Kaffee', '07:30'],
      ['Nudeln', '13:00'],
    ]);
    expect(copies.map((c) => c.name)).not.toContain(bread.name);
  });
});

describe('groupEntries (ADR-0075)', () => {
  const n = (kcal: number) => ({
    kcal,
    kj: 0,
    protein_g: 1,
    carbs_g: 0,
    fat_g: 0,
    sugar_g: 0,
    sat_fat_g: 0,
    fibre_g: 0,
    salt_g: 0,
  });
  const e = (id: string, logged_at: number, input_method: string, kcal = 100, deleted = false) => ({
    id,
    logged_at,
    input_method: input_method as 'search',
    nutrients: n(kcal),
    deleted,
  });

  it('groups one AI/template/copy action, keeps single-item methods apart', () => {
    const groups = groupEntries([
      e('b', 1000, 'text', 200),
      e('a', 1000, 'text', 100),
      e('s1', 1000, 'search'),
      e('s2', 1000, 'search'),
      e('t1', 2000, 'template', 50),
      e('t2', 2000, 'template', 70),
      e('p1', 2000, 'photo', 10),
    ]);
    expect(groups.map((g) => g.entries.map((x) => x.id))).toEqual([
      ['b', 'a'],
      ['s1'],
      ['s2'],
      ['t1', 't2'],
      ['p1'],
    ]);
    expect(groups[0]!.totals.kcal).toBe(300);
    expect(groups[0]!.totals.protein_g).toBe(2);
    expect(groups[3]!.totals.kcal).toBe(120);
    expect(groups[0]!.key).toBe('b');
  });

  it('splits by time, skips deleted entries, sorts by time', () => {
    const groups = groupEntries([
      e('late', 5000, 'photo'),
      e('x', 1000, 'photo'),
      e('gone', 1000, 'photo', 100, true),
      e('y', 1060, 'photo'),
    ]);
    expect(groups.map((g) => g.entries.map((x) => x.id))).toEqual([['x'], ['y'], ['late']]);
  });
});
