// Unit tests for server/pb_hooks/lib/account.js (export formatting, deletion, member checks).
import { createRequire } from 'node:module';
import { crc32 as zlibCrc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';

type Row = Record<string, unknown>;
type ExportDoc = {
  format: string;
  version: number;
  exported_at: string;
  user: Row;
  collections: Record<string, Row[]>;
};
type FakeRecord = {
  id: string;
  data: Row;
  getString: (k: string) => string;
  set: (k: string, v: unknown) => void;
};
type AccountLib = {
  OWNED_COLLECTIONS: { name: string; field: string }[];
  TEMP_PASSWORD_ALPHABET: string;
  TEMP_PASSWORD_LENGTH: number;
  ERRORS: Record<string, string>;
  csvCell: (v: unknown) => string;
  toCsv: (columns: string[], rows: Row[]) => string;
  csvColumns: (fields: string[], rows: Row[]) => string[];
  utf8Encode: (s: string) => number[];
  crc32: (bytes: number[]) => number;
  buildZip: (files: { name: string; data: number[] }[], when?: Date) => number[];
  exportFilename: (d: Date, ext: string) => string;
  buildExportDocument: (user: Row, collections: Record<string, Row[]>, now: Date) => ExportDoc;
  buildCsvFiles: (
    doc: ExportDoc,
    fields: Record<string, string[]>,
  ) => { name: string; data: number[] }[];
  generateTempPassword: (rs: (n: number, alphabet: string) => string) => string;
  deleteUserAndData: (
    app: unknown,
    userId: string,
  ) => { removed: Record<string, number>; promoted: string | null };
  findManagedMember: (
    app: unknown,
    admin: FakeRecord,
    id: string,
  ) => { member?: FakeRecord; error?: string; status?: number };
};

const require = createRequire(import.meta.url);
const account = require('../pb_hooks/lib/account.js') as AccountLib;

/** Minimal reader for stored (uncompressed) ZIP archives. */
function readZip(bytes: Buffer): { name: string; text: string; crc: number; flags: number }[] {
  const eocd = bytes.length - 22;
  expect(bytes.readUInt32LE(eocd)).toBe(0x06054b50);
  const count = bytes.readUInt16LE(eocd + 10);
  let p = bytes.readUInt32LE(eocd + 16);
  const out = [];
  for (let i = 0; i < count; i++) {
    expect(bytes.readUInt32LE(p)).toBe(0x02014b50);
    const flags = bytes.readUInt16LE(p + 8);
    const crc = bytes.readUInt32LE(p + 16);
    const size = bytes.readUInt32LE(p + 20);
    const nameLen = bytes.readUInt16LE(p + 28);
    const offset = bytes.readUInt32LE(p + 42);
    const name = bytes.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    expect(bytes.readUInt32LE(offset)).toBe(0x04034b50);
    expect(bytes.readUInt16LE(offset + 8)).toBe(0); // stored
    const localNameLen = bytes.readUInt16LE(offset + 26);
    const start = offset + 30 + localNameLen + bytes.readUInt16LE(offset + 28);
    const data = bytes.subarray(start, start + size);
    expect(zlibCrc32(data)).toBe(crc);
    out.push({ name, text: data.toString('utf8'), crc, flags });
    p += 46 + nameLen;
  }
  return out;
}

describe('CSV', () => {
  it('escapes quotes, commas, line breaks and JSON values (RFC 4180)', () => {
    expect(account.csvCell('Käse')).toBe('Käse');
    expect(account.csvCell('Brot, hell')).toBe('"Brot, hell"');
    expect(account.csvCell('Er sagte "lecker"')).toBe('"Er sagte ""lecker"""');
    expect(account.csvCell('a\nb')).toBe('"a\nb"');
    expect(account.csvCell(' leading')).toBe('" leading"');
    expect(account.csvCell(null)).toBe('');
    expect(account.csvCell(undefined)).toBe('');
    expect(account.csvCell(false)).toBe('false');
    expect(account.csvCell(12.5)).toBe('12.5');
    expect(account.csvCell({ kcal: 100 })).toBe('"{""kcal"":100}"');
  });

  it('builds header + rows with CRLF line ends', () => {
    const csv = account.toCsv(
      ['id', 'name', 'grams'],
      [
        { id: 'a', name: 'Apfel', grams: 150 },
        { id: 'b', name: 'Brot, hell' },
      ],
    );
    expect(csv).toBe('id,name,grams\r\na,Apfel,150\r\nb,"Brot, hell",\r\n');
  });

  it('orders columns id → schema fields → extra keys, without duplicates', () => {
    expect(account.csvColumns(['owner', 'name'], [{ name: 'x', id: '1', created: 'c' }])).toEqual([
      'id',
      'owner',
      'name',
      'created',
    ]);
    expect(account.csvColumns(['owner'], [])).toEqual(['id', 'owner']);
  });
});

describe('bytes and ZIP', () => {
  it('encodes UTF-8 like Node (umlauts, ß, emoji, lone surrogates)', () => {
    for (const s of ['Käse ß €', 'Müsli 🍎', 'plain', '']) {
      expect(account.utf8Encode(s)).toEqual([...Buffer.from(s, 'utf8')]);
    }
    expect(account.utf8Encode('\ud800')).toEqual([...Buffer.from('�', 'utf8')]);
  });

  it('computes CRC-32 like zlib', () => {
    for (const s of ['', 'a', 'Sumlife-Export äöü', 'x'.repeat(10000)]) {
      const bytes = account.utf8Encode(s);
      expect(account.crc32(bytes)).toBe(zlibCrc32(Buffer.from(bytes)));
    }
  });

  it('writes a valid stored ZIP with UTF-8 names', () => {
    const files = [
      { name: 'log_entries.csv', data: account.utf8Encode('id,name\r\na,Käse\r\n') },
      { name: 'leer.csv', data: [] },
      { name: 'größe.csv', data: account.utf8Encode('x') },
    ];
    const zip = Buffer.from(account.buildZip(files, new Date(Date.UTC(2026, 11, 6, 12, 30, 10))));
    const entries = readZip(zip);
    expect(entries.map((e) => e.name)).toEqual(['log_entries.csv', 'leer.csv', 'größe.csv']);
    expect(entries[0]!.text).toBe('id,name\r\na,Käse\r\n');
    expect(entries[1]!.text).toBe('');
    expect(entries.every((e) => (e.flags & 0x0800) !== 0)).toBe(true);
  });
});

describe('export document', () => {
  const user = { id: 'u1', email: 'a@x.invalid', name: 'Anna', role: 'admin', created: 'c' };
  const now = new Date('2026-12-06T08:00:00Z');

  it('names files by date', () => {
    expect(account.exportFilename(now, 'json')).toBe('sumlife-export-2026-12-06.json');
    expect(account.exportFilename(now, 'zip')).toBe('sumlife-export-2026-12-06.zip');
  });

  it('drops PocketBase metadata and server-only secrets', () => {
    const doc = account.buildExportDocument(
      user,
      {
        log_entries: [{ id: 'l1', collectionId: 'x', collectionName: 'log_entries', name: 'Ei' }],
        push_subscriptions: [{ id: 'p1', endpoint: 'https://push', keys: { auth: 's' } }],
        share_links: [{ id: 's1', token: 'secret', from_date: '2026-12-01' }],
      },
      now,
    );
    expect(doc).toMatchObject({ format: 'sumlife-export', version: 1, user });
    expect(doc.exported_at).toBe(now.toISOString());
    expect(doc.collections.log_entries).toEqual([{ id: 'l1', name: 'Ei' }]);
    expect(doc.collections.push_subscriptions).toEqual([{ id: 'p1', endpoint: 'https://push' }]);
    expect(doc.collections.share_links).toEqual([{ id: 's1', from_date: '2026-12-01' }]);
  });

  it('creates account.csv plus one CSV per collection, header even when empty', () => {
    const doc = account.buildExportDocument(
      user,
      {
        weight_entries: [{ id: 'w1', weight_kg: 72.5, measured_at: '2026-12-01' }],
        workouts: [],
        share_links: [],
      },
      now,
    );
    const files = account.buildCsvFiles(doc, {
      weight_entries: ['owner', 'measured_at', 'weight_kg'],
      workouts: ['owner', 'type'],
      share_links: ['owner', 'token', 'from_date'],
    });
    const text = (name: string) =>
      Buffer.from(files.find((f) => f.name === name)!.data).toString('utf8');
    expect(files.map((f) => f.name)).toEqual([
      'account.csv',
      'weight_entries.csv',
      'workouts.csv',
      'share_links.csv',
    ]);
    expect(text('account.csv')).toBe(
      'id,email,name,role,created\r\nu1,a@x.invalid,Anna,admin,c\r\n',
    );
    expect(text('weight_entries.csv')).toBe(
      'id,owner,measured_at,weight_kg\r\nw1,,2026-12-01,72.5\r\n',
    );
    expect(text('workouts.csv')).toBe('id,owner,type\r\n');
    expect(text('share_links.csv')).toBe('id,owner,from_date\r\n');
  });

  it('exports every owned collection of the architecture', () => {
    expect(account.OWNED_COLLECTIONS.map((c) => c.name).sort()).toEqual(
      [
        'activity_days',
        'foods',
        'invites',
        'log_entries',
        'meal_templates',
        'profiles',
        'push_subscriptions',
        'recipes',
        'reminders',
        'share_links',
        'targets',
        'water_entries',
        'weight_entries',
        'workouts',
      ].sort(),
    );
    // log entries reference foods and recipes, so they are deleted first
    const order = account.OWNED_COLLECTIONS.map((c) => c.name);
    expect(order.indexOf('log_entries')).toBeLessThan(order.indexOf('foods'));
    expect(order.indexOf('log_entries')).toBeLessThan(order.indexOf('recipes'));
  });
});

describe('temporary passwords', () => {
  it('uses the unambiguous alphabet and the configured length', () => {
    let calls = 0;
    const pw = account.generateTempPassword((n, alphabet) => {
      calls += 1;
      return alphabet.slice(0, 1).repeat(n);
    });
    // first call gives "AAAA…" (no digit) → last character replaced by a digit
    expect(calls).toBe(2);
    expect(pw).toHaveLength(account.TEMP_PASSWORD_LENGTH);
    expect(pw).toMatch(/^A{11}2$/);
    expect(account.TEMP_PASSWORD_ALPHABET).not.toMatch(/[0O1lI]/);
  });

  it('keeps a random password that already contains a digit', () => {
    const pw = account.generateTempPassword(() => 'abcdefghjk23');
    expect(pw).toBe('abcdefghjk23');
  });
});

// ---------------------------------------------------------------- fake PocketBase app

function record(id: string, data: Row): FakeRecord {
  return {
    id,
    data,
    getString: (k) => (data[k] === undefined ? '' : String(data[k])),
    set: (k, v) => {
      data[k] = v;
    },
  };
}

function fakeApp(tables: Record<string, FakeRecord[]>) {
  const deleted: string[] = [];
  const app = {
    deleted,
    tables,
    runInTransaction(fn: (tx: unknown) => void) {
      fn(app);
    },
    findRecordById(collection: string, id: string) {
      const r = (tables[collection] ?? []).find((x) => x.id === id);
      if (!r) throw new Error('not found');
      return r;
    },
    findRecordsByFilter(
      collection: string,
      filter: string,
      _sort: string,
      limit: number,
      offset: number,
      params: Record<string, string>,
    ) {
      const field = filter.split(' ')[0]!;
      const value = Object.values(params)[0];
      return (tables[collection] ?? [])
        .filter((r) => r.data[field] === value)
        .slice(offset, offset + limit);
    },
    delete(r: FakeRecord) {
      for (const name of Object.keys(tables)) {
        const i = tables[name]!.indexOf(r);
        if (i >= 0) {
          tables[name]!.splice(i, 1);
          deleted.push(`${name}/${r.id}`);
        }
      }
    },
    save() {},
  };
  return app;
}

describe('deleteUserAndData', () => {
  it('removes all records of the user, keeps others and deletes an empty household', () => {
    const app = fakeApp({
      users: [record('u1', { household: 'h1', role: 'admin' })],
      households: [record('h1', {})],
      log_entries: [record('l1', { owner: 'u1' }), record('l2', { owner: 'u2' })],
      foods: [record('f1', { owner: 'u1' }), record('f0', { owner: '' })],
      invites: [record('i1', { created_by: 'u1' })],
    });
    const result = account.deleteUserAndData(app, 'u1');
    expect(app.tables.log_entries!.map((r) => r.id)).toEqual(['l2']);
    expect(app.tables.foods!.map((r) => r.id)).toEqual(['f0']);
    expect(app.tables.invites).toEqual([]);
    expect(app.tables.users).toEqual([]);
    expect(app.tables.households).toEqual([]);
    expect(result.removed).toMatchObject({ log_entries: 1, foods: 1, invites: 1, profiles: 0 });
    expect(result.promoted).toBeNull();
    // owned records go before the user itself
    expect(app.deleted.indexOf('users/u1')).toBe(app.deleted.length - 2);
  });

  it('promotes the longest-standing member when the admin leaves', () => {
    const app = fakeApp({
      users: [
        record('u1', { household: 'h1', role: 'admin' }),
        record('u2', { household: 'h1', role: 'member' }),
        record('u3', { household: 'h1', role: 'member' }),
      ],
      households: [record('h1', {})],
    });
    const result = account.deleteUserAndData(app, 'u1');
    expect(result.promoted).toBe('u2');
    expect(app.tables.users!.find((u) => u.id === 'u2')!.data.role).toBe('admin');
    expect(app.tables.users!.find((u) => u.id === 'u3')!.data.role).toBe('member');
    expect(app.tables.households).toHaveLength(1);
  });

  it('keeps the household and roles when a member leaves', () => {
    const app = fakeApp({
      users: [
        record('u1', { household: 'h1', role: 'admin' }),
        record('u2', { household: 'h1', role: 'member' }),
      ],
      households: [record('h1', {})],
    });
    expect(account.deleteUserAndData(app, 'u2').promoted).toBeNull();
    expect(app.tables.users!.map((u) => u.id)).toEqual(['u1']);
    expect(app.tables.households).toHaveLength(1);
  });
});

describe('findManagedMember', () => {
  const admin = record('a', { role: 'admin', household: 'h1' });
  const app = fakeApp({
    users: [
      admin,
      record('m', { role: 'member', household: 'h1' }),
      record('x', { role: 'member', household: 'h2' }),
    ],
  });

  it('allows the admin to manage members of the own household', () => {
    expect(account.findManagedMember(app, admin, 'm').member?.id).toBe('m');
  });

  it('rejects non-admins, self, other households and unknown ids', () => {
    const member = record('m', { role: 'member', household: 'h1' });
    expect(account.findManagedMember(app, member, 'a')).toEqual({
      error: 'not_admin',
      status: 403,
    });
    expect(account.findManagedMember(app, admin, 'a')).toEqual({ error: 'self', status: 400 });
    expect(account.findManagedMember(app, admin, 'x')).toEqual({ error: 'not_found', status: 404 });
    expect(account.findManagedMember(app, admin, 'nope')).toEqual({
      error: 'not_found',
      status: 404,
    });
    const noHousehold = record('n', { role: 'admin', household: '' });
    expect(account.findManagedMember(app, noHousehold, 'm').error).toBe('not_found');
    for (const code of ['not_admin', 'self', 'not_found'])
      expect(account.ERRORS[code]).toBeTruthy();
  });
});
