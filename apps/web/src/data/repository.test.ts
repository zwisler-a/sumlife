import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordIdSchema } from '@sumlife/shared';
import { SumlifeDb, dbName, deleteUserDb } from './db';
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
        'recipes',
        'reminders',
        'targets',
        'water_entries',
        'weight_entries',
        'workouts',
      ].sort(),
    );
    expect(db.verno).toBe(1);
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
    await repo('log_entries').put(logEntryInput({ date: '2026-12-05', meal: 'lunch' }));
    await repo('log_entries').put(logEntryInput({ date: '2026-12-06', meal: 'lunch' }));
    await repo('log_entries').put(logEntryInput({ date: '2026-12-06', meal: 'dinner' }));
    expect(await repo('log_entries').byIndex('date', '2026-12-06')).toHaveLength(2);
    expect(await repo('log_entries').byIndex('[date+meal]', ['2026-12-06', 'dinner'])).toHaveLength(
      1,
    );
    const lunches = await repo('log_entries').query((r) => r.meal === 'lunch');
    expect(lunches).toHaveLength(2);
    // records never expose local bookkeeping fields
    expect(Object.keys(lunches[0]!)).not.toContain('dirty');
    expect(Object.keys(lunches[0]!)).not.toContain('on_server');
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
