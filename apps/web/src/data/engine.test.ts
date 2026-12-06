import { pullFrom } from '@sumlife/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SumlifeDb, deleteUserDb } from './db';
import { SyncEngine, fromRemote, toRequestBody } from './engine';
import { createRepoFactory, type RepoFactory } from './repository';
import { FakeRemote, FakeServer, logEntryInput, remoteLogEntry } from './testing';

const USER = 'userbbbbbbbbbbb';
const DAY = 86_400_000;

type Device = {
  name: string;
  db: SumlifeDb;
  repo: RepoFactory;
  remote: FakeRemote;
  engine: SyncEngine;
  online: boolean;
  clock: { now: number };
};

const devices: Device[] = [];
let counter = 0;

/** A simulated device: own Dexie DB, own engine, shared fake server. */
function device(
  server: FakeServer,
  options: { realtime?: boolean; pageSize?: number; start?: boolean; now?: number } = {},
): Device {
  counter++;
  const name = `${USER}-${counter}`;
  const db = new SumlifeDb(name);
  const clock = { now: options.now ?? 1_765_000_000_000 };
  const remote = new FakeRemote(server, USER, options.pageSize);
  const d: Device = {
    name,
    db,
    remote,
    clock,
    online: true,
    repo: createRepoFactory(db, USER, () => clock.now),
    engine: undefined as unknown as SyncEngine,
  };
  d.engine = new SyncEngine({
    db,
    userId: USER,
    remote,
    pullIntervalMs: 0,
    pushDelayMs: 0,
    realtimeDelayMs: 0,
    realtime: options.realtime ?? true,
    isOnline: () => d.online,
    now: () => clock.now,
  });
  devices.push(d);
  if (options.start !== false) d.engine.start();
  return d;
}

/** Waits until the engine has nothing to do. */
async function settle(...ds: Device[]) {
  for (let i = 0; i < 3; i++) {
    await new Promise((r) => setTimeout(r, 5));
    for (const d of ds) await d.engine.syncNow();
  }
}

async function row(d: Device, id: string) {
  return d.db.records('log_entries').get(id);
}

afterEach(async () => {
  for (const d of devices.splice(0)) {
    await d.engine.stop();
    d.db.close();
    await deleteUserDb(d.name);
  }
});

describe('helpers', () => {
  it('fromRemote strips server-only fields and marks the row clean', () => {
    const row = fromRemote({
      ...remoteLogEntry(USER),
      id: 'abcdefghijklmno',
      updated: 'x',
      collectionId: 'c',
      collectionName: 'log_entries',
      expand: {},
    } as never);
    expect(row).toMatchObject({ dirty: 0, on_server: 1, updated: 'x' });
    expect(row).not.toHaveProperty('collectionId');
    expect(row).not.toHaveProperty('expand');
  });

  it('toRequestBody strips local and server-managed fields', () => {
    const body = toRequestBody({ id: 'a', dirty: 1, on_server: 0, created: 'c', updated: 'u' });
    expect(body).toEqual({ id: 'a' });
  });
});

describe('push', () => {
  it('creates new records on the server with the client id and marks them clean', async () => {
    const server = new FakeServer();
    const a = device(server);
    const entry = await a.repo('log_entries').put(logEntryInput());
    await vi.waitFor(async () => expect((await row(a, entry.id))?.dirty).toBe(0));
    expect(server.get('log_entries', entry.id)).toMatchObject({ name: 'Apfel', owner: USER });
    expect(await row(a, entry.id)).toMatchObject({ on_server: 1 });
    expect(a.remote.calls).toContain(`create:log_entries:${entry.id}`);
    await vi.waitFor(() => expect(a.engine.getStatus().pending).toBe(0));
  });

  it('updates records the server knows, and falls back between create and update', async () => {
    const server = new FakeServer();
    const a = device(server);
    const entry = await a.repo('log_entries').put(logEntryInput());
    await settle(a);
    a.clock.now += 1000;
    await a.repo('log_entries').update(entry.id, { quantity: 300 });
    await settle(a);
    expect(a.remote.calls).toContain(`update:log_entries:${entry.id}`);
    expect(server.get('log_entries', entry.id)?.quantity).toBe(300);

    // server already has the id (lost create response) → update
    const other = await a.repo('log_entries').put(logEntryInput({ name: 'Birne' }));
    await settle(a);
    await a.db.records('log_entries').update(other.id, { on_server: 0 });
    a.clock.now += 1000;
    await a.repo('log_entries').update(other.id, { quantity: 1 });
    await settle(a);
    expect(server.get('log_entries', other.id)?.quantity).toBe(1);

    // server lost the record (purged) → create again
    server.table('log_entries').delete(entry.id);
    a.clock.now += 1000;
    await a.repo('log_entries').update(entry.id, { quantity: 5 });
    await settle(a);
    expect(server.get('log_entries', entry.id)?.quantity).toBe(5);
  });

  it('keeps a record dirty when it is edited while its push is in flight', async () => {
    const server = new FakeServer();
    const a = device(server);
    let release!: () => void;
    let entered!: () => void;
    const inFlight = new Promise<void>((r) => (entered = r));
    a.remote.beforeWrite = () => {
      entered();
      return new Promise<void>((r) => (release = r));
    };
    const entry = await a.repo('log_entries').put(logEntryInput());
    await inFlight;
    a.clock.now += 1000;
    await a.repo('log_entries').update(entry.id, { quantity: 999 });
    a.remote.beforeWrite = null;
    release();
    await settle(a);
    expect(server.get('log_entries', entry.id)?.quantity).toBe(999);
    expect(await row(a, entry.id)).toMatchObject({ dirty: 0, quantity: 999 });
  });

  it('never pushes cached catalog foods', async () => {
    const server = new FakeServer();
    const a = device(server);
    await a.db.records('foods').put({ id: 'catalogfood0001', owner: '', dirty: 1 } as never);
    await settle(a);
    expect(server.table('foods').size).toBe(0);
  });

  it('reports validation errors and keeps the record pending', async () => {
    const server = new FakeServer();
    const a = device(server);
    const bad = await a.repo('log_entries').put(logEntryInput());
    a.remote.invalidIds.add(bad.id);
    // the first push might already have happened; force another one
    a.clock.now += 1;
    await a.repo('log_entries').update(bad.id, { quantity: 2 });
    await settle(a);
    expect(a.engine.getStatus()).toMatchObject({ pending: 1, online: true });
    expect(a.engine.getStatus().error).toMatch(/nicht synchronisiert/);
    a.remote.invalidIds.clear();
    await settle(a);
    expect(a.engine.getStatus()).toMatchObject({ pending: 0, error: null });
  });
});

describe('pull', () => {
  it('stores server records, advances the cursor and pages through results', async () => {
    const server = new FakeServer();
    for (let i = 0; i < 7; i++)
      server.write('log_entries', remoteLogEntry(USER, { name: `E${i}` }));
    server.write('log_entries', remoteLogEntry('someoneelse0000')); // other user's data
    const b = device(server, { pageSize: 3 });
    await settle(b);
    expect(await b.repo('log_entries').query()).toHaveLength(7);
    // third page: keyset after the 6th record in (updated, id) order
    const sixth = [...server.table('log_entries').values()]
      .filter((r) => r.owner === USER)
      .sort((x, y) => (x.updated < y.updated ? -1 : 1))[5];
    expect(b.remote.calls).toContain(`list:log_entries:${sixth?.updated}/${sixth?.id}`);
    const cursor = await b.db.meta.get('cursor:log_entries');
    expect(cursor?.value).toBe(
      [...server.table('log_entries').values()]
        .filter((r) => r.owner === USER)
        .map((r) => r.updated)
        .sort()
        .at(-1),
    );
    expect(b.engine.getStatus().lastSyncedAt).toBe(b.clock.now);
  });

  it('does not skip a record that is edited on the server between two page requests', async () => {
    const server = new FakeServer();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++)
      ids.push(server.write('log_entries', remoteLogEntry(USER, { name: `E${i}` })).id);
    const first = ids[0] as string;
    const b = device(server, { pageSize: 2, realtime: false, start: false });
    let edited = false;
    b.remote.beforeList = async (collection, after) => {
      // another device edits E0 (already returned on page 1) before page 2 is read
      if (collection !== 'log_entries' || !after || edited) return;
      edited = true;
      server.write('log_entries', { id: first, name: 'E0 neu', modified_at: 1_765_000_000_001 });
    };
    await b.engine.syncNow();
    expect(edited).toBe(true);
    const names = (await b.repo('log_entries').query()).map((r) => r.name).sort();
    expect(names).toEqual(['E0 neu', 'E1', 'E2', 'E3', 'E4']);
    expect((await b.db.meta.get('cursor:log_entries'))?.value).toBe(
      server.get('log_entries', first)?.updated,
    );
  });

  it('pages through records that share one `updated` timestamp by id', async () => {
    const server = new FakeServer();
    const stamp = server.stamp();
    const table = server.table('log_entries');
    for (let i = 0; i < 5; i++) {
      const record = remoteLogEntry(USER, { name: `S${i}`, created: stamp, updated: stamp });
      table.set(String(record.id), record as never);
    }
    const b = device(server, { pageSize: 2, realtime: false, start: false });
    await b.engine.syncNow();
    expect(await b.repo('log_entries').query()).toHaveLength(5);
    expect(b.remote.calls.filter((c) => c.startsWith('list:log_entries:'))).toHaveLength(3);
  });

  it('re-reads the overlap window: a write committed after its stamp is not skipped (ADR-0049)', async () => {
    const server = new FakeServer();
    server.write('log_entries', remoteLogEntry(USER, { name: 'früh' }));
    const b = device(server, { realtime: false, start: false });
    await b.engine.syncNow();
    const cursor = (await b.db.meta.get('cursor:log_entries'))!.value;
    // A save stamped 2 s before the cursor that only becomes visible now (queued behind a long
    // write): `updated >= cursor` alone would never return it.
    const lateStamp = new Date(Date.parse(cursor.replace(' ', 'T')) - 2000)
      .toISOString()
      .replace('T', ' ');
    const late = remoteLogEntry(USER, { name: 'spät', created: lateStamp, updated: lateStamp });
    server.table('log_entries').set(String(late.id), late as never);
    b.remote.calls = [];
    await b.engine.syncNow();
    expect(b.remote.calls).toContain(`list:log_entries:${pullFrom(cursor)}`);
    const names = (await b.repo('log_entries').query()).map((r) => r.name).sort();
    expect(names).toEqual(['früh', 'spät']);
    // the saved cursor never moves backwards
    expect((await b.db.meta.get('cursor:log_entries'))?.value).toBe(cursor);
  });

  it('leaves unchanged rows from the overlap window untouched', async () => {
    const server = new FakeServer();
    const kept = server.write('log_entries', remoteLogEntry(USER, { name: 'alt' }));
    const b = device(server, { realtime: false, start: false });
    await b.engine.syncNow();
    const put = vi.spyOn(b.db.records('log_entries'), 'put');
    await b.engine.syncNow(); // the overlap returns `kept` again
    expect(b.remote.calls.filter((c) => c.startsWith('list:log_entries:'))).toHaveLength(2);
    expect(put).not.toHaveBeenCalled();
    expect((await b.repo('log_entries').get(kept.id))?.name).toBe('alt');
  });

  it('removes clean soft-deleted records older than 30 days locally', async () => {
    const server = new FakeServer();
    const now = 1_765_000_000_000;
    const old = server.write(
      'log_entries',
      remoteLogEntry(USER, { deleted: true, modified_at: now - 31 * DAY }),
    );
    const recent = server.write(
      'log_entries',
      remoteLogEntry(USER, { deleted: true, modified_at: now - DAY }),
    );
    const b = device(server, { now });
    await settle(b);
    expect(await row(b, old.id)).toBeUndefined();
    expect(await row(b, recent.id)).toBeDefined();
  });
});

describe('two devices', () => {
  it('a record created on A appears on B via realtime', async () => {
    const server = new FakeServer();
    const a = device(server);
    const b = device(server);
    await settle(a, b);
    const entry = await a.repo('log_entries').put(logEntryInput({ name: 'Müsli' }));
    await vi.waitFor(async () =>
      expect((await b.repo('log_entries').get(entry.id))?.name).toBe('Müsli'),
    );
  });

  it('pulls everything after a realtime reconnect', async () => {
    const server = new FakeServer();
    const b = device(server);
    await settle(b);
    b.remote.online = false; // realtime events are lost while disconnected
    const missed = server.write('log_entries', remoteLogEntry(USER));
    b.remote.online = true;
    server.reconnect();
    await vi.waitFor(async () => expect(await row(b, missed.id)).toBeDefined());
  });

  it('LWW: the later edit wins on both devices, whichever pushes first', async () => {
    const server = new FakeServer();
    const a = device(server);
    const b = device(server);
    const entry = await a.repo('log_entries').put(logEntryInput());
    await settle(a, b);

    // both offline, B edits later than A
    a.online = false;
    b.online = false;
    a.clock.now += 1000;
    await a.repo('log_entries').update(entry.id, { quantity: 100 });
    b.clock.now += 5000;
    await b.repo('log_entries').update(entry.id, { quantity: 500 });

    // B (newer) reconnects first, then A (older) → A's push is rejected (409), A takes B's
    b.online = true;
    await settle(b);
    a.online = true;
    await settle(a, b);
    expect(server.get('log_entries', entry.id)?.quantity).toBe(500);
    expect((await row(a, entry.id))?.quantity).toBe(500);
    expect((await row(b, entry.id))?.quantity).toBe(500);
    expect(a.remote.calls).toContain(`getOne:log_entries:${entry.id}`);

    // again, but the older device reconnects first → the newer one overwrites it
    a.online = false;
    b.online = false;
    b.clock.now += 1000;
    await b.repo('log_entries').update(entry.id, { quantity: 1 }); // older
    a.clock.now = b.clock.now + 10_000;
    await a.repo('log_entries').update(entry.id, { quantity: 2 }); // newer
    b.online = true;
    await settle(b);
    a.online = true;
    await settle(a, b);
    for (const d of [a, b]) {
      expect(await row(d, entry.id)).toMatchObject({ quantity: 2, dirty: 0 });
    }
  });

  it('pull keeps a newer dirty local edit and replaces an older one', async () => {
    const server = new FakeServer();
    const a = device(server, { realtime: false });
    const b = device(server, { realtime: false });
    const entry = await a.repo('log_entries').put(logEntryInput());
    await settle(a, b);

    b.online = false;
    b.clock.now += 10_000;
    await b.repo('log_entries').update(entry.id, { name: 'B neuer' });
    a.clock.now += 1000;
    await a.repo('log_entries').update(entry.id, { name: 'A älter' });
    await settle(a);
    // B pulls A's older version while its newer edit is dirty
    await b.engine.applyRemote('log_entries', [server.get('log_entries', entry.id)!]);
    expect(await row(b, entry.id)).toMatchObject({ name: 'B neuer', dirty: 1 });
    b.online = true;
    await settle(a, b);
    expect((await row(a, entry.id))?.name).toBe('B neuer');
  });

  it('soft deletes propagate', async () => {
    const server = new FakeServer();
    const a = device(server);
    const b = device(server);
    const entry = await a.repo('log_entries').put(logEntryInput());
    await vi.waitFor(async () => expect(await b.repo('log_entries').get(entry.id)).toBeDefined());
    a.clock.now += 1000;
    await a.repo('log_entries').softDelete(entry.id);
    await vi.waitFor(async () => expect(await b.repo('log_entries').get(entry.id)).toBeUndefined());
    expect(server.get('log_entries', entry.id)?.deleted).toBe(true);
    expect((await row(b, entry.id))?.deleted).toBe(true);
  });
});

describe('stale cursor (tombstones purged while away, ADR-0047)', () => {
  /** A deleted-then-purged record: soft delete as another device would, then the purge job. */
  function deleteAndPurge(server: FakeServer, id: string) {
    server.write('log_entries', { id, deleted: true, modified_at: 1_765_000_000_500 });
    server.table('log_entries').delete(id);
  }

  it('after more than the purge window, does a full pull and drops clean rows the server lost', async () => {
    const server = new FakeServer();
    const gone = server.write('log_entries', remoteLogEntry(USER, { name: 'weg' }));
    const kept = server.write('log_entries', remoteLogEntry(USER, { name: 'bleibt' }));
    const b = device(server, { realtime: false, start: false });
    await b.engine.syncNow();
    expect(await row(b, gone.id)).toBeDefined();
    // never-pushed local row and a cached catalog food must survive the reconciliation
    b.online = false;
    const local = await b.repo('log_entries').put(logEntryInput({ name: 'lokal' }));
    await b.db
      .records('foods')
      .put({ id: 'catalogfood0001', owner: '', dirty: 0, on_server: 1 } as never);
    await b.db.meta.put({
      key: 'cursor:foods',
      value: (await b.db.meta.get('cursor:log_entries'))!.value,
    });

    deleteAndPurge(server, gone.id);
    b.clock.now += 40 * DAY;
    b.remote.calls = [];
    b.online = true;
    await b.engine.syncNow();

    expect(await row(b, gone.id)).toBeUndefined();
    expect(await row(b, kept.id)).toBeDefined();
    expect(server.get('log_entries', local.id)?.name).toBe('lokal');
    expect(await b.db.records('foods').get('catalogfood0001')).toBeDefined();
    expect(b.remote.calls).toContain('list:log_entries:'); // full pull from the start
    expect(b.remote.calls).not.toContain(`create:log_entries:${gone.id}`);
    expect(server.get('log_entries', gone.id)).toBeUndefined();
    const totals = (await b.repo('log_entries').query()).map((r) => r.name).sort();
    expect(totals).toEqual(['bleibt', 'lokal']);
  });

  it('pulls incrementally inside the purge window and after a full resync', async () => {
    const server = new FakeServer();
    server.write('log_entries', remoteLogEntry(USER));
    const b = device(server, { realtime: false, start: false });
    await b.engine.syncNow();
    const cursor = (await b.db.meta.get('cursor:log_entries'))!.value;
    b.remote.calls = [];
    b.clock.now += 28 * DAY; // quiet collection: cursor is old, but the last pull is recent enough
    await b.engine.syncNow();
    expect(b.remote.calls).toContain(`list:log_entries:${pullFrom(cursor)}`);
    expect(b.remote.calls).not.toContain('list:log_entries:');

    b.clock.now += 31 * DAY;
    b.remote.calls = [];
    await b.engine.syncNow();
    expect(b.remote.calls).toContain('list:log_entries:'); // one full resync
    b.remote.calls = [];
    b.clock.now += DAY;
    await b.engine.syncNow();
    expect(b.remote.calls).toContain(`list:log_entries:${pullFrom(cursor)}`); // then incremental again
  });

  it('does a full pull once when a cursor exists without a pull timestamp (older app version)', async () => {
    const server = new FakeServer();
    const kept = server.write('log_entries', remoteLogEntry(USER));
    const b = device(server, { realtime: false, start: false });
    // state left by an app version without `pulledAt`: a cursor and a row purged on the server
    const gone = fromRemote(server.write('log_entries', remoteLogEntry(USER)) as never);
    server.table('log_entries').delete(String(gone.id));
    await b.db.records('log_entries').put(gone as never);
    await b.db.meta.put({ key: 'cursor:log_entries', value: kept.updated });
    await b.engine.syncNow();
    expect(b.remote.calls).toContain('list:log_entries:');
    expect(await row(b, String(gone.id))).toBeUndefined();
    expect(await row(b, kept.id)).toBeDefined();
    expect((await b.db.meta.get('pulledAt:log_entries'))?.value).toBe(String(b.clock.now));
    b.remote.calls = [];
    await b.engine.syncNow();
    expect(b.remote.calls).not.toContain('list:log_entries:');
  });

  it('a pending edit older than the purge window does not re-create a purged record', async () => {
    const server = new FakeServer();
    const gone = server.write('log_entries', remoteLogEntry(USER));
    const b = device(server, { realtime: false, start: false });
    await b.engine.syncNow();
    b.online = false;
    b.clock.now += 1000;
    await b.repo('log_entries').update(gone.id, { quantity: 999 });
    deleteAndPurge(server, gone.id);
    b.clock.now += 40 * DAY;
    b.online = true;
    await b.engine.syncNow();
    expect(server.get('log_entries', gone.id)).toBeUndefined();
    expect(b.remote.calls).not.toContain(`create:log_entries:${gone.id}`);
    expect(await row(b, gone.id)).toBeUndefined();
    expect(b.engine.getStatus().error).toBeNull();
  });

  it('a pending edit inside the purge window still wins over the older purged deletion', async () => {
    const server = new FakeServer();
    const entry = server.write('log_entries', remoteLogEntry(USER));
    const b = device(server, { realtime: false, start: false });
    await b.engine.syncNow();
    deleteAndPurge(server, entry.id);
    b.clock.now += 40 * DAY;
    b.online = false;
    await b.repo('log_entries').update(entry.id, { quantity: 7 }); // edited now, after the delete
    b.online = true;
    await b.engine.syncNow();
    expect(server.get('log_entries', entry.id)?.quantity).toBe(7);
    expect(await row(b, entry.id)).toMatchObject({ dirty: 0, quantity: 7 });
  });
});

describe('offline', () => {
  it('keeps writes pending while offline and pushes them on the online event', async () => {
    const server = new FakeServer();
    const a = device(server);
    await settle(a);
    a.online = false;
    window.dispatchEvent(new Event('offline'));
    const entry = await a.repo('log_entries').put(logEntryInput());
    await settle(a);
    expect(server.get('log_entries', entry.id)).toBeUndefined();
    expect(a.engine.getStatus()).toMatchObject({ online: false, pending: 1 });

    a.online = true;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(server.get('log_entries', entry.id)).toBeDefined());
    await vi.waitFor(() =>
      expect(a.engine.getStatus()).toMatchObject({ online: true, pending: 0 }),
    );
  });

  it('treats an unreachable server as offline and retries', async () => {
    const server = new FakeServer();
    const a = device(server);
    await settle(a);
    a.remote.online = false;
    const entry = await a.repo('log_entries').put(logEntryInput());
    await vi.waitFor(() => expect(a.engine.getStatus().online).toBe(false));
    expect(a.engine.getStatus().error).toBeNull();
    a.remote.online = true;
    // retry timer (1 s backoff) picks it up
    await vi.waitFor(() => expect(server.get('log_entries', entry.id)).toBeDefined(), {
      timeout: 3000,
    });
    await vi.waitFor(() => expect(a.engine.getStatus().online).toBe(true));
  });

  it('pushes records written before the engine started (e.g. after a reload)', async () => {
    const server = new FakeServer();
    const a = device(server, { start: false });
    const entry = await a.repo('log_entries').put(logEntryInput());
    expect(server.get('log_entries', entry.id)).toBeUndefined();
    a.engine.start();
    await vi.waitFor(() => expect(server.get('log_entries', entry.id)).toBeDefined());
  });
});

describe('logged foods cache (ADR-0055)', () => {
  function catalogFood(server: FakeServer, id: string, name: string, owner = '') {
    return server.write('foods', {
      id,
      owner,
      modified_at: 1,
      deleted: false,
      source: 'usda',
      source_id: id,
      barcode: '',
      name_de: name,
      brand: '',
      base_unit: 'g',
      nutrients_per_100: { kcal: 67 },
      servings: [],
      allergens: [],
      diet_flags: [],
      image_url: '',
      verified: true,
      search_text: name.toLowerCase(),
    });
  }

  it('caches the catalog foods of logged entries on a new device, once', async () => {
    const server = new FakeServer();
    catalogFood(server, 'catalogquark001', 'Magerquark');
    catalogFood(server, 'catalogunused01', 'Nie gegessen');
    catalogFood(server, 'otheruserfood01', 'Fremd', 'useraaaaaaaaaaa');
    server.write('log_entries', remoteLogEntry(USER, { food: 'catalogquark001' }));
    server.write('log_entries', remoteLogEntry(USER, { food: 'catalogquark001' }));
    server.write('log_entries', remoteLogEntry(USER, { food: 'catalogdeleted1' }));
    server.write('log_entries', remoteLogEntry(USER, { food: 'otheruserfood01' }));
    server.write('log_entries', remoteLogEntry(USER, { food: '' }));

    const b = device(server); // e.g. a new phone, or after a sign-out deleted the database
    await settle(b);
    const cached = await b.db.records('foods').get('catalogquark001');
    expect(cached).toMatchObject({ name_de: 'Magerquark', owner: '', dirty: 0, on_server: 1 });
    expect(await b.db.records('foods').get('catalogunused01')).toBeUndefined();
    expect(await b.db.records('foods').get('otheruserfood01')).toBeUndefined();
    // only missing foods are requested, and ids the server does not return are not retried
    const requests = b.remote.calls.filter((c) => c.startsWith('listByIds:'));
    expect(requests).toHaveLength(1);
    expect(requests[0]!.replace('listByIds:foods:', '').split(',').sort()).toEqual([
      'catalogdeleted1',
      'catalogquark001',
      'otheruserfood01',
    ]);
    // the cached food is not pushed back
    expect(b.engine.getStatus().pending).toBe(0);
  });

  it('keeps the logged foods offline and leaves local food rows alone', async () => {
    const server = new FakeServer();
    catalogFood(server, 'catalogquark001', 'Magerquark');
    const b = device(server);
    await settle(b);
    const remoteFood = server.get('foods', 'catalogquark001')!;
    await b.repo('foods').cache({ ...remoteFood, name_de: 'Lokal' } as never);
    await b.repo('log_entries').put(logEntryInput({ food: 'catalogquark001' }));
    await settle(b);
    expect(b.remote.calls.some((c) => c.startsWith('listByIds:'))).toBe(false);
    expect((await b.db.records('foods').get('catalogquark001'))?.name_de).toBe('Lokal');

    // offline: nothing is requested and nothing fails
    b.online = false;
    await b.repo('log_entries').put(logEntryInput({ food: 'catalogmissing1' }));
    await settle(b);
    expect(b.remote.calls.some((c) => c.includes('catalogmissing1'))).toBe(false);
    expect(b.engine.getStatus().error).toBeNull();
  });
});

describe('status', () => {
  it('notifies subscribers and stops cleanly', async () => {
    const server = new FakeServer();
    const a = device(server, { start: false });
    const seen: number[] = [];
    a.engine.subscribe((s) => seen.push(s.pending));
    a.online = false;
    a.engine.start();
    await a.repo('log_entries').put(logEntryInput());
    await vi.waitFor(() => expect(seen).toContain(1));
    await a.engine.stop();
    a.online = true;
    await a.repo('log_entries').put(logEntryInput());
    await new Promise((r) => setTimeout(r, 20));
    expect(server.table('log_entries').size).toBe(0);
  });
});
