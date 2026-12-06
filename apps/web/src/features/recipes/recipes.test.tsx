import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { emptyNutrients, type FoodRecord, type NutrientSet } from '@sumlife/shared';
import { SumlifeDb, createRepoFactory, deleteUserDb, type RepoFactory } from '../../data';
import { logEntryInput } from '../../data/testing';
import {
  entriesOfMeal,
  logMealTemplate,
  logRecipePortion,
  mealForTime,
  nowTarget,
  saveMealTemplate,
  saveRecipe,
  undoEntries,
} from './actions';
import { mergeFoodResults } from './FoodPicker';

const USER = 'recipeuser00001';
let db: SumlifeDb;
let repo: RepoFactory;

beforeEach(() => {
  db = new SumlifeDb(USER);
  repo = createRepoFactory(db, USER);
});

afterEach(async () => {
  db.close();
  await deleteUserDb(USER);
});

const n = (kcal: number, protein = 0): NutrientSet => ({
  ...emptyNutrients(),
  kcal,
  kj: kcal * 4.184,
  protein_g: protein,
});

const target = { date: '2026-12-06', meal: 'breakfast' as const, logged_at: 10 };

describe('recipe actions', () => {
  it('saves a recipe with per-serving nutrients and logs portions', async () => {
    const recipe = await saveRecipe(repo, {
      name: '  Apfel-Quark ',
      yield_servings: 2,
      items: [
        { food_id: 'a', name: 'Apfelmus', grams: 200, nutrients_per_100: n(80, 0.4) },
        { food_id: 'q', name: 'Magerquark', grams: 250, nutrients_per_100: n(67, 12) },
      ],
    });
    expect(recipe.name).toBe('Apfel-Quark');
    expect(recipe.nutrients_per_serving!.kcal).toBeCloseTo(163.75, 6);
    expect(recipe.source_url).toBe('');

    const entry = await logRecipePortion(repo, recipe, 1.5, target);
    expect(entry).toMatchObject({ recipe: recipe.id, unit: 'serving', quantity: 1.5 });
    expect(entry.grams).toBeCloseTo(337.5, 6);
    expect(entry.nutrients.kcal).toBeCloseTo(245.625, 6);
    expect((await repo('log_entries').get(entry.id))?.input_method).toBe('recipe');

    // editing keeps the id and recomputes per serving
    const edited = await saveRecipe(repo, {
      id: recipe.id,
      name: 'Apfel-Quark',
      yield_servings: 4,
      items: recipe.items,
    });
    expect(edited.id).toBe(recipe.id);
    expect(edited.nutrients_per_serving!.kcal).toBeCloseTo(81.875, 6);
    expect(await repo('recipes').query()).toHaveLength(1);
  });
});

describe('meal template actions', () => {
  it('saves the entries of a meal and re-logs them with undo', async () => {
    await repo('log_entries').put(
      logEntryInput({ name: 'Kaffee', logged_at: 2, nutrients: n(40) }),
    );
    await repo('log_entries').put(
      logEntryInput({ name: 'Brot', logged_at: 1, food: 'brot00000000001', nutrients: n(120) }),
    );
    await repo('log_entries').put(logEntryInput({ name: 'Abendbrot', meal: 'dinner' }));

    const entries = await entriesOfMeal(repo, '2026-12-06', 'breakfast');
    expect(entries.map((e) => e.name)).toEqual(['Brot', 'Kaffee']);

    const template = await saveMealTemplate(repo, {
      name: ' Frühstück ',
      meal: 'breakfast',
      entries,
    });
    expect(template.name).toBe('Frühstück');
    expect(template.items.map((i) => i.food_id)).toEqual(['brot00000000001', '']);

    const created = await logMealTemplate(repo, template, {
      date: '2026-12-07',
      meal: 'lunch',
      logged_at: 99,
    });
    expect(created).toHaveLength(2);
    const nextDay = await repo('log_entries').byIndex('date', '2026-12-07');
    expect(nextDay.map((e) => [e.name, e.meal, e.input_method])).toEqual(
      expect.arrayContaining([
        ['Brot', 'lunch', 'template'],
        ['Kaffee', 'lunch', 'template'],
      ]),
    );

    await undoEntries(repo, created);
    expect(await repo('log_entries').byIndex('date', '2026-12-07')).toHaveLength(0);
  });

  it('refuses to save an empty template', async () => {
    await expect(
      saveMealTemplate(repo, { name: 'Leer', meal: 'lunch', entries: [] }),
    ).rejects.toThrow();
  });
});

describe('helpers', () => {
  it('suggests a meal by time of day', () => {
    const at = (h: number, m = 0) => new Date(2026, 11, 6, h, m);
    expect(mealForTime(at(7))).toBe('breakfast');
    expect(mealForTime(at(10, 29))).toBe('breakfast');
    expect(mealForTime(at(12))).toBe('lunch');
    expect(mealForTime(at(16))).toBe('snacks');
    expect(mealForTime(at(19))).toBe('dinner');
  });

  it('builds a "now" log target in local time', () => {
    const now = new Date(2026, 11, 6, 23, 30);
    expect(nowTarget('dinner', now)).toEqual({
      date: '2026-12-06',
      meal: 'dinner',
      logged_at: now.getTime(),
    });
  });
});

describe('mergeFoodResults', () => {
  const food = (id: string, name: string, owner = ''): FoodRecord => ({
    id,
    owner,
    modified_at: 1,
    deleted: false,
    source: owner ? 'user' : 'usda',
    source_id: '',
    barcode: '',
    name_de: name,
    brand: '',
    base_unit: 'g',
    nutrients_per_100: n(50),
    servings: null,
    allergens: null,
    diet_flags: null,
    image_url: '',
    verified: false,
    search_text: '',
  });

  const own = food('own000000000001', 'Apfelmus selbstgemacht', USER);
  const other = food('oth000000000001', 'Apfelkuchen', 'someoneelse0001');
  const cachedApfel = food('apf000000000001', 'Apfel');
  const serverApfel = food('apf000000000001', 'Apfel');
  const serverSaft = food('saf000000000001', 'Apfelsaft');

  it('puts own local foods first and de-duplicates server results', () => {
    const merged = mergeFoodResults(
      'apfel',
      [own, cachedApfel],
      [serverApfel, serverSaft, own],
      USER,
      true,
    );
    expect(merged.map((f) => f.id)).toEqual([own.id, serverApfel.id, serverSaft.id]);
  });

  it('falls back to cached local foods when the server is unavailable', () => {
    const merged = mergeFoodResults('apfel', [own, cachedApfel, other], [], USER, false);
    expect(merged[0]!.id).toBe(own.id);
    expect(merged.map((f) => f.id)).toContain(cachedApfel.id);
  });

  it('respects the limit', () => {
    expect(mergeFoodResults('apfel', [own], [serverApfel, serverSaft], USER, true, 2)).toHaveLength(
      2,
    );
  });
});
