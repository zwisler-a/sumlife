import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordIdSchema } from '@sumlife/shared';
import Dexie from 'dexie';
import { SCHEMA_V1, SCHEMA_V2_CHANGES, SumlifeDb, dbName, deleteUserDb } from './db';
import { createRepoFactory, type RepoFactory } from './repository';
import { logEntryInput } from './testing';
import type { SyncedRecord } from './types';

const USER = 'useraaaaaaaaaaa';
let db: SumlifeDb;
let repo: RepoFactory;
let clock: number;

beforeEach(() => {
  db = new SumlifeDb(USER);
  clock = 1_000_000;
  repo = createRepoFactory(db, USER, () => clock);
});

afterEach(async () => {
  db.close();
  await deleteUserDb(USER);
});

describe('SumlifeDb', () => {
  it('is named per user and has a table per synced collection plus meta and ai_queue', async () => {
    expect(dbName(USER)).toBe(`sumlife-${USER}`);
    await db.open();
    const names = db.tables.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        'activity_days',
        'ai_queue',
        'foods',
        'log_entries',
        'meal_templates',
        'meta',
        'profiles',
        'reminders',
        'targets',
        'weight_entries',
        'workouts',
      ].sort(),
    );
    expect(db.verno).toBe(3);
  });

  it('upgrades a v1 database with meals and water to v2 (ADR-0070)', async () => {
    db.close();
    await deleteUserDb(USER);
    // a database as the app created it before ADR-0070
    const old = new Dexie(dbName(USER));
    old.version(1).stores(SCHEMA_V1);
    await old.open();
    const sync = { owner: USER, deleted: false, dirty: 0, on_server: 1 };
    await old.table('log_entries').bulkPut([
      {
        ...logEntryInput({ name: 'Nudeln', logged_at: 2_000 }),
        id: 'entry0000000002',
        meal: 'lunch',
        modified_at: 2,
        ...sync,
      },
      {
        ...logEntryInput({ name: 'Brot', logged_at: 1_000 }),
        id: 'entry0000000001',
        meal: 'breakfast',
        modified_at: 1,
        ...sync,
        dirty: 1,
      },
    ]);
    await old.table('meal_templates').put({
      id: 'template0000001',
      name: 'Haferbrei',
      meal: 'breakfast',
      items: [],
      modified_at: 1,
      ...sync,
    });
    await old.table('reminders').bulkPut([
      {
        id: 'reminder0000001',
        meal: 'breakfast',
        local_time: '08:00',
        enabled: true,
        modified_at: 1,
        ...sync,
      },
      {
        id: 'reminder0000002',
        meal: 'dinner',
        local_time: '18:30',
        enabled: false,
        modified_at: 1,
        ...sync,
      },
    ]);
    await old
      .table('profiles')
      .put({ id: 'profile00000001', water_goal_ml: 2500, modified_at: 1, ...sync });
    await old
      .table('water_entries')
      .put({ id: 'water0000000001', date: '2026-12-06', ml: 250, modified_at: 1, ...sync });
    await old.table('ai_queue').put({
      id: 'q1',
      kind: 'text',
      status: 'done',
      created_at: 1,
      context: { date: '2026-12-06', meal: 'lunch' },
    });
    old.close();

    db = new SumlifeDb(USER);
    repo = createRepoFactory(db, USER, () => clock);
    await db.open();
    // upgraded through v2 (and on to the current version)
    expect(db.verno).toBe(3);
    expect(db.tables.map((t) => t.name)).not.toContain('water_entries');
    // entries keep logged_at (so the day stays in order) and lose the meal
    const entries = await db.records('log_entries').orderBy('logged_at').toArray();
    expect(entries.map((e) => [e.name, e.logged_at, 'meal' in e])).toEqual([
      ['Brot', 1_000, false],
      ['Nudeln', 2_000, false],
    ]);
    // local bookkeeping survives: the unpushed entry is still dirty
    expect(entries.map((e) => e.dirty)).toEqual([1, 0]);
    expect(await repo('log_entries').byIndex('date', '2026-12-06')).toHaveLength(2);
    const tpl = await repo('meal_templates').get('template0000001');
    expect(tpl).toMatchObject({ name: 'Haferbrei' });
    expect(tpl).not.toHaveProperty('meal');
    // per-meal reminders become label-less times; time and on/off state are kept
    const reminders = await db.records('reminders').toArray();
    expect(
      reminders.map((r) => [r.id, r.label, r.local_time, r.enabled, 'meal' in r]).sort(),
    ).toEqual([
      ['reminder0000001', '', '08:00', true, false],
      ['reminder0000002', '', '18:30', false, false],
    ]);
    expect(await db.table('profiles').get('profile00000001')).not.toHaveProperty('water_goal_ml');
    expect((await db.ai_queue.get('q1'))?.context).toEqual({ date: '2026-12-06' });
    // the upgraded records still validate and can be edited
    await repo('reminders').update('reminder0000002', { enabled: true });
    expect(await repo('reminders').get('reminder0000002')).toMatchObject({ enabled: true });
  });

  it('upgrades a v2 database with recipes to v3: drops recipes, keeps the entries (ADR-0086)', async () => {
    db.close();
    await deleteUserDb(USER);
    // a database as the app created it before ADR-0086
    const old = new Dexie(dbName(USER));
    old.version(1).stores(SCHEMA_V1);
    old.version(2).stores(SCHEMA_V2_CHANGES);
    await old.open();
    const sync = { owner: USER, deleted: false, dirty: 0, on_server: 1, modified_at: 1 };
    await old.table('recipes').put({
      id: 'recipe000000001',
      name: 'Linsen-Curry',
      yield_servings: 2,
      items: [],
      nutrients_per_serving: null,
      source_url: '',
      ...sync,
    });
    await old.table('log_entries').put({
      ...logEntryInput({ name: 'Linsen-Curry', unit: 'serving', quantity: 1.5, grams: 300 }),
      id: 'entry0000000001',
      recipe: 'recipe000000001',
      input_method: 'recipe',
      ...sync,
      dirty: 1,
    });
    await old.table('meta').bulkPut([
      { key: 'cursor:recipes', value: '2026-12-01 10:00:00.000Z' },
      { key: 'pulledAt:recipes', value: '1' },
      { key: 'cursor:log_entries', value: '2026-12-01 10:00:00.000Z' },
    ]);
    old.close();

    db = new SumlifeDb(USER);
    repo = createRepoFactory(db, USER, () => clock);
    await db.open();
    expect(db.verno).toBe(3);
    expect(db.tables.map((t) => t.name)).not.toContain('recipes');
    const entry = await db.records('log_entries').get('entry0000000001');
    expect(entry).not.toHaveProperty('recipe');
    // name, amount, nutrients and the unpushed state survive
    expect(entry).toMatchObject({
      name: 'Linsen-Curry',
      quantity: 1.5,
      unit: 'serving',
      grams: 300,
      input_method: 'recipe',
      nutrients: { kcal: 78 },
      dirty: 1,
    });
    expect(await repo('log_entries').get('entry0000000001')).toMatchObject({
      name: 'Linsen-Curry',
    });
    expect(await db.meta.get('cursor:recipes')).toBeUndefined();
    expect(await db.meta.get('pulledAt:recipes')).toBeUndefined();
    expect(await db.meta.get('cursor:log_entries')).toBeDefined();
  });
});

describe('Repository', () => {
  it('put creates a record with client id, owner, modified_at and dirty flag', async () => {
    const record = await repo('log_entries').put(logEntryInput());
    expect(recordIdSchema.safeParse(record.id).success).toBe(true);
    expect(record).toMatchObject({ owner: USER, modified_at: 1_000_000, deleted: false });
    const row = await db.records('log_entries').get(record.id);
    expect(row).toMatchObject({ dirty: 1, on_server: 0 });
    expect(await repo('log_entries').get(record.id)).toEqual(record);
    expect(await repo('log_entries').pendingCount()).toBe(1);
  });

  it('keeps a given id and validates against the collection schema', async () => {
    const record = await repo('log_entries').put({ ...logEntryInput(), id: 'abcdefghij12345' });
    expect(record.id).toBe('abcdefghij12345');
    await expect(
      repo('log_entries').put({ ...logEntryInput(), date: '6.12.2026' }),
    ).rejects.toThrow();
    await expect(repo('log_entries').put({ ...logEntryInput(), name: '' })).rejects.toThrow();
  });

  it('update merges and bumps modified_at strictly', async () => {
    const created = await repo('log_entries').put(logEntryInput());
    const updated = await repo('log_entries').update(created.id, { quantity: 200 });
    expect(updated.quantity).toBe(200);
    expect(updated.name).toBe('Apfel');
    expect(updated.modified_at).toBe(1_000_001); // same clock tick → +1
    clock = 2_000_000;
    const again = await repo('log_entries').update(created.id, { quantity: 250 });
    expect(again.modified_at).toBe(2_000_000);
    await expect(repo('log_entries').update('zzzzzzzzzzzzzzz', { quantity: 1 })).rejects.toThrow(
      /not found/,
    );
  });

  it('keeps on_server when a synced record is edited', async () => {
    const created = await repo('log_entries').put(logEntryInput());
    await db.records('log_entries').update(created.id, { dirty: 0, on_server: 1 });
    await repo('log_entries').update(created.id, { quantity: 99 });
    expect(await db.records('log_entries').get(created.id)).toMatchObject({
      dirty: 1,
      on_server: 1,
    });
  });

  it('softDelete hides the record but keeps it (dirty) for sync', async () => {
    const a = await repo('log_entries').put(logEntryInput({ name: 'A' }));
    const b = await repo('log_entries').put(logEntryInput({ name: 'B' }));
    await db.records('log_entries').update(a.id, { dirty: 0 });
    clock += 10;
    await repo('log_entries').softDelete(a.id);
    expect(await repo('log_entries').get(a.id)).toBeUndefined();
    expect(await repo('log_entries').get(a.id, { includeDeleted: true })).toMatchObject({
      deleted: true,
      modified_at: clock,
    });
    expect((await repo('log_entries').query()).map((r) => r.id)).toEqual([b.id]);
    expect(await repo('log_entries').query(null, { includeDeleted: true })).toHaveLength(2);
    expect((await db.records('log_entries').get(a.id))?.dirty).toBe(1);
    // deleting twice or a missing record is a no-op
    await repo('log_entries').softDelete(a.id);
    await repo('log_entries').softDelete('zzzzzzzzzzzzzzz');
  });

  it('query supports predicates and indexes', async () => {
    await repo('log_entries').put(logEntryInput({ date: '2026-12-05', name: 'Reis' }));
    await repo('log_entries').put(logEntryInput({ date: '2026-12-06', name: 'Reis' }));
    await repo('log_entries').put(logEntryInput({ date: '2026-12-06', name: 'Brot' }));
    expect(await repo('log_entries').byIndex('date', '2026-12-06')).toHaveLength(2);
    const rice = await repo('log_entries').query((r) => r.name === 'Reis');
    expect(rice).toHaveLength(2);
    // records never expose local bookkeeping fields
    expect(Object.keys(rice[0]!)).not.toContain('dirty');
    expect(Object.keys(rice[0]!)).not.toContain('on_server');
  });

  it('cache stores server records clean and never overwrites local changes', async () => {
    const food: SyncedRecord<'foods'> = {
      id: 'catalogfood0001',
      owner: '',
      modified_at: 1,
      deleted: false,
      source: 'usda',
      source_id: 'x',
      barcode: '',
      name_de: 'Apfel',
      brand: '',
      base_unit: 'g',
      nutrients_per_100: {
        kcal: 52,
        kj: 218,
        protein_g: 0.3,
        carbs_g: 14,
        sugar_g: 10,
        fat_g: 0.2,
        sat_fat_g: 0,
        fibre_g: 2.4,
        salt_g: 0,
      },
      servings: [],
      allergens: [],
      diet_flags: [],
      image_url: '',
      verified: true,
      search_text: 'apfel',
    };
    await repo('foods').cache(food);
    expect(await db.records('foods').get(food.id)).toMatchObject({ dirty: 0, owner: '' });
    expect(await repo('foods').pendingCount()).toBe(0);

    const custom = await repo('foods').put({ ...food, id: 'customfood00001', source: 'user' });
    expect(custom.owner).toBe(USER);
    await repo('foods').cache({ ...custom, name_de: 'Überschrieben' });
    expect((await repo('foods').get(custom.id))?.name_de).toBe('Apfel');
  });
});
