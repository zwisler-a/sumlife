import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  combineDateTime,
  emptyNutrients,
  timeOfDay,
  toLocalDate,
  type NutrientSet,
} from '@sumlife/shared';
import { SumlifeDb, createRepoFactory, deleteUserDb, type RepoFactory } from '../../data';
import { logEntryInput } from '../../data/testing';
import {
  deleteTemplate,
  logTarget,
  logTemplate,
  renameTemplate,
  restoreTemplate,
  saveTemplate,
  undoEntries,
} from './actions';

const USER = 'templateuser001';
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

  it('renames, deletes and restores a Vorlage (managed in the add sheet, ADR-0089)', async () => {
    const entry = await repo('log_entries').put(logEntryInput({ name: 'Brot', nutrients: n(120) }));
    const template = await saveTemplate(repo, { name: 'Morgens', entries: [entry] });

    const renamed = await renameTemplate(repo, template.id, '  Frühstück ');
    expect(renamed).toMatchObject({ id: template.id, name: 'Frühstück', items: template.items });
    await expect(renameTemplate(repo, template.id, '   ')).rejects.toThrow();
    expect((await repo('meal_templates').get(template.id))?.name).toBe('Frühstück');

    await deleteTemplate(repo, template.id);
    expect(await repo('meal_templates').query()).toEqual([]);
    await restoreTemplate(repo, template.id);
    expect((await repo('meal_templates').query()).map((t) => t.name)).toEqual(['Frühstück']);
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
