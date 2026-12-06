import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  combineDateTime,
  emptyNutrients,
  timeOfDay,
  toLocalDate,
  type FoodRecord,
  type NutrientSet,
} from '@sumlife/shared';
import { SumlifeDb, createRepoFactory, deleteUserDb, type RepoFactory } from '../../data';
import { logEntryInput } from '../../data/testing';
import {
  logRecipePortion,
  logTarget,
  logTemplate,
  saveRecipe,
  saveTemplate,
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

const target = { date: '2026-12-06', logged_at: 10 };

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

describe('Vorlage (template) actions', () => {
  it('saves selected entries as a named set of foods and logs it at a chosen time, with undo', async () => {
    const coffee = await repo('log_entries').put(
      logEntryInput({ name: 'Kaffee', logged_at: 2, nutrients: n(40) }),
    );
    const bread = await repo('log_entries').put(
      logEntryInput({ name: 'Brot', logged_at: 1, food: 'brot00000000001', nutrients: n(120) }),
    );
    await repo('log_entries').put(logEntryInput({ name: 'Suppe', logged_at: 3 }));

    // only the selection, in time order (selected in another order)
    const template = await saveTemplate(repo, { name: ' Morgens ', entries: [coffee, bread] });
    expect(template.name).toBe('Morgens');
    expect(template).not.toHaveProperty('meal');
    expect(template.items.map((i) => i.name)).toEqual(['Brot', 'Kaffee']);
    expect(template.items.map((i) => i.food_id)).toEqual(['brot00000000001', '']);

    const at = combineDateTime('2026-12-07', '13:15');
    const created = await logTemplate(repo, template, { date: '2026-12-07', logged_at: at });
    expect(created).toHaveLength(2);
    const nextDay = await repo('log_entries').byIndex('date', '2026-12-07');
    expect(nextDay.map((e) => [e.name, timeOfDay(e.logged_at), e.input_method])).toEqual(
      expect.arrayContaining([
        ['Brot', '13:15', 'template'],
        ['Kaffee', '13:15', 'template'],
      ]),
    );

    await undoEntries(repo, created);
    expect(await repo('log_entries').byIndex('date', '2026-12-07')).toHaveLength(0);
  });

  it('refuses to save an empty template', async () => {
    await expect(saveTemplate(repo, { name: 'Leer', entries: [] })).rejects.toThrow();
  });
});

describe('helpers', () => {
  it('builds a log target from a local date and time', () => {
    expect(logTarget('2026-12-06', '23:30')).toEqual({
      date: '2026-12-06',
      logged_at: new Date(2026, 11, 6, 23, 30).getTime(),
    });
  });

  it('defaults the log target to today and now', () => {
    const before = Date.now();
    const target = logTarget();
    expect(target.date).toBe(toLocalDate());
    expect(target.logged_at).toBeGreaterThanOrEqual(before);
    expect(target.logged_at).toBeLessThanOrEqual(Date.now());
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
