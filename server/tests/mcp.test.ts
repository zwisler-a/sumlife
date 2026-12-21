// Built-in MCP server (ADR-0087): JSON-RPC handling (lib/mcp.js), access tokens and the HTTP
// handler (lib/mcpServer.js, PocketBase globals stubbed) and every tool over in-memory data.
// Records written by the tools are checked against the web app's own builders and zod schemas
// from @sumlife/shared, so MCP writes look exactly like writes from the app.
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  aiFoodFields,
  buildAiEntry,
  buildFoodEntry,
  portionEntry,
  completeEnergy,
  emptyNutrients,
  entriesFromTemplate,
  foodSchema,
  logEntrySchema,
  multiplyNutrients,
  profileSchema,
  roundNutrients,
  targetForDate,
  targetSchema,
  weightEntrySchema,
  type FoodRecord,
  type NutrientSet,
} from '@sumlife/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeEstimate, fakeMealie, mealie, memoryCache, settingsFor } from './mealie-support';

const require = createRequire(import.meta.url);
const hooksDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../pb_hooks');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Session = {
  scope: string;
  context: () => Ctx;
  log?: (tool: string, err: unknown) => void;
  features?: Record<string, boolean>;
};
type McpLib = {
  PROTOCOL_VERSIONS: string[];
  LATEST_PROTOCOL_VERSION: string;
  MAX_LIST_ENTRIES: number;
  MAX_TOKENS_PER_USER: number;
  TOOLS: { name: string; write?: boolean }[];
  handleMessage(msg: unknown, session: Session): Json | null;
  handleBody(raw: string, session: Session): { status: number; body: Json | null };
  bearerToken(header: unknown): string;
  isTokenFormat(token: unknown): boolean;
  newToken(random: (n: number, alphabet: string) => string): string;
  validateTokenCreate(body: unknown): Json;
  isAllowedOrigin(origin: unknown, allowed: string[]): boolean;
  shouldTouch(last: number, now: number): boolean;
  localToMs(date: string, time: string, tz: string, clock: Clock): number;
};
type Clock = (tz: string, ms: number) => { date: string; minutes: number };
type ServerLib = {
  authenticate(app: unknown, header: unknown): FakeRecord | null;
  createToken(app: unknown, userId: string, body: unknown): Json;
  listTokens(app: unknown, userId: string): Json[];
  revokeToken(app: unknown, userId: string, id: string): boolean;
  handleMcpPost(e: unknown): unknown;
};

const mcp = require('../pb_hooks/lib/mcp.js') as McpLib;
const server = require('../pb_hooks/lib/mcpServer.js') as ServerLib;
const schedule = require('../pb_hooks/lib/pushSchedule.js') as { makeClock(): Clock };

const USER = 'useraaaaaaaaaaa';
const OTHER = 'userbbbbbbbbbbb';
const TZ = 'Europe/Berlin';
const TODAY = '2026-12-07';
const NOW = Date.parse('2026-12-07T11:34:00Z'); // 12:34 in Berlin

const per100 = (kcal: number, extra: Partial<NutrientSet> = {}): NutrientSet => ({
  ...emptyNutrients(),
  kcal,
  kj: Math.round(kcal * 4.184),
  protein_g: 3,
  carbs_g: 10,
  sugar_g: 4,
  fat_g: 2,
  sat_fat_g: 1,
  fibre_g: 1.5,
  salt_g: 0.12,
  ...extra,
});

function food(id: string, name: string, extra: Partial<FoodRecord> = {}): FoodRecord {
  return {
    id,
    owner: '',
    modified_at: 1,
    deleted: false,
    source: 'usda',
    source_id: id,
    barcode: '',
    name_de: name,
    brand: '',
    base_unit: 'g',
    nutrients_per_100: per100(100),
    servings: [],
    allergens: [],
    diet_flags: [],
    image_url: '',
    verified: true,
    search_text: name.toLowerCase(),
    ...extra,
  };
}

const APFEL = food('apfel0000000001', 'Apfel', {
  nutrients_per_100: per100(52, { kj: 0, micros: { vitamin_c_mg: 4.6 } }),
  servings: [
    { label: '1 Stück (mittel)', grams: 182 },
    { label: '1 Tasse', grams: 125 },
  ],
});
const MILCH = food('milch0000000001', 'Milch 1,5 %', {
  base_unit: 'ml',
  brand: 'Weide',
  nutrients_per_100: per100(47),
  servings: [{ label: '1 Glas (200 ml)', grams: 200 }],
});
const OWN = food('ownfood00000001', 'Omas Kuchen', { owner: USER, source: 'user' });
const FOREIGN = food('foreign00000001', 'Fremdes Essen', { owner: OTHER, source: 'user' });
/** A complete profile record as the app syncs it. */
const PROFILE = {
  id: 'profile00000001',
  owner: USER,
  modified_at: 5,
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
  target_weight_kg: 75,
  diet_prefs: null,
  training_days: false,
  day_type_overrides: null,
};

type Ctx = ReturnType<typeof makeWorld>['ctx'];

/** In-memory data for the tools, with the same shapes PocketBase returns (plain records). */
function makeWorld(scope: 'read' | 'write' = 'write') {
  const clock = schedule.makeClock();
  const tables: Record<string, Map<string, Json>> = {
    log_entries: new Map(),
    foods: new Map([APFEL, MILCH, OWN, FOREIGN].map((f) => [f.id, { ...f }])),
    weight_entries: new Map(),
    meal_templates: new Map(),
    targets: new Map([
      [
        'target000000001',
        {
          id: 'target000000001',
          owner: USER,
          modified_at: 1,
          deleted: false,
          valid_from: '2026-01-01',
          day_type: 'all',
          kcal: 2000,
          protein_g: 120,
          carbs_g: 230,
          fat_g: 67,
          fibre_g: 30,
        },
      ],
    ]),
    profiles: new Map([['profile00000001', { ...PROFILE }]]),
  };
  let seq = 0;
  let tick = 0;
  const stamp = () => `2026-12-07 11:34:${String(tick++ % 60).padStart(2, '0')}.000Z`;
  const save = (table: string) => (obj: Json) => {
    const existing = tables[table]!.get(obj.id as string);
    const row = { ...obj, created: existing?.created ?? stamp(), updated: stamp() };
    tables[table]!.set(obj.id as string, row);
    return { ...row };
  };
  const writes: string[] = [];
  const writer = {
    saveEntry: (o: Json) => (writes.push('log_entries'), save('log_entries')(o)),
    saveFood: (o: Json) => (writes.push('foods'), save('foods')(o)),
    saveWeight: (o: Json) => (writes.push('weight_entries'), save('weight_entries')(o)),
    saveTarget: (o: Json) => (writes.push('targets'), save('targets')(o)),
    saveProfile: (o: Json) => (writes.push('profiles'), save('profiles')(o)),
  };
  const rows = (table: string) => [...tables[table]!.values()].map((r) => ({ ...r }));
  const mine = (table: string) => rows(table).filter((r) => r.owner === USER);
  const hhmm = (m: number) =>
    `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const ctx = {
    userId: USER,
    scope,
    tz: TZ,
    today: TODAY,
    time: '12:34',
    nowMs: NOW,
    proposals: [] as unknown[],
    matchItems: (items: unknown[]) => items,
    localDate: (ms: number) => clock(TZ, ms).date,
    localTime: (ms: number) => hhmm(clock(TZ, ms).minutes),
    toMs: (date: string, time: string) => mcp.localToMs(date, time, TZ, clock),
    newId: () => `new${String(++seq).padStart(12, '0')}`,
    load: {
      entries: (from: string, to: string) =>
        mine('log_entries').filter((e) => !e.deleted && e.date >= from && e.date <= to),
      targets: (to: string) => mine('targets').filter((t) => !t.deleted && t.valid_from <= to),
      profile: () => mine('profiles')[0] ?? null,
      weights: (a: number, b: number) =>
        mine('weight_entries').filter(
          (w) => !w.deleted && w.measured_at >= a && w.measured_at <= b,
        ),
      workouts: () => [],
      activityDays: (from: string, to: string) =>
        [
          {
            date: '2026-12-06',
            steps: 9000,
            active_kcal: 400,
            total_kcal: 2500,
            source: 'health_connect',
          },
        ].filter((d) => d.date >= from && d.date <= to),
      recipes: () => [],
      entryById: (id: string) => mine('log_entries').find((e) => e.id === id) ?? null,
      foodById: (id: string) => {
        const f = tables.foods!.get(id);
        return f && (f.owner === '' || f.owner === USER) ? { ...f } : null;
      },
      searchFoods: (q: string, limit: number) =>
        rows('foods')
          .filter(
            (f) =>
              (f.owner === '' || f.owner === USER) &&
              String(f.name_de).toLowerCase().includes(q.toLowerCase()),
          )
          .slice(0, limit),
      templates: () => mine('meal_templates'),
      ownAiFoods: () => mine('foods').filter((f) => f.source === 'ai' && !f.deleted),
    },
    transaction: <T>(fn: (w: typeof writer) => T): T => fn(writer),
  };
  return { ctx, tables, writes };
}

function session(world: ReturnType<typeof makeWorld>): Session {
  return { scope: world.ctx.scope, context: () => world.ctx };
}

let nextId = 1;
function rpc(world: ReturnType<typeof makeWorld>, method: string, params?: unknown) {
  return mcp.handleMessage({ jsonrpc: '2.0', id: nextId++, method, params }, session(world))!;
}

/** tools/call → `{ isError, value }` (the structured content). */
function callTool(world: ReturnType<typeof makeWorld>, name: string, args: Json = {}) {
  const res = rpc(world, 'tools/call', { name, arguments: args });
  expect(res.error).toBeUndefined();
  const result = res.result as {
    content: { type: string; text: string }[];
    structuredContent: Json;
    isError?: boolean;
  };
  // text content mirrors the structured content (clients without structuredContent support)
  expect(result.content).toHaveLength(1);
  expect(result.content[0]!.type).toBe('text');
  expect(JSON.parse(result.content[0]!.text)).toEqual(result.structuredContent);
  return { isError: result.isError === true, value: result.structuredContent };
}

// ---------------------------------------------------------------- JSON-RPC

describe('JSON-RPC handling', () => {
  it('initialize negotiates the protocol version and describes the server', () => {
    const world = makeWorld();
    const res = rpc(world, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    expect(res).toMatchObject({ jsonrpc: '2.0', result: { protocolVersion: '2025-06-18' } });
    const result = res.result as Json;
    expect(result.capabilities).toEqual({ tools: { listChanged: false } });
    expect(result.serverInfo).toMatchObject({ name: 'sumlife', version: expect.any(String) });
    expect(result.instructions).toContain('Ernährungstagebuch');
    expect(result.instructions).toContain('food diary');
    expect(result.instructions).toContain('kcal');
    // unknown or missing version → the newest one we speak
    expect(
      (rpc(world, 'initialize', { protocolVersion: '1999-01-01' }).result as Json).protocolVersion,
    ).toBe(mcp.LATEST_PROTOCOL_VERSION);
    expect(mcp.PROTOCOL_VERSIONS).toContain('2025-06-18');
  });

  it('answers ping and acknowledges notifications and client responses with 202', () => {
    const world = makeWorld();
    expect(rpc(world, 'ping')).toEqual({ jsonrpc: '2.0', id: nextId - 1, result: {} });
    const s = session(world);
    expect(
      mcp.handleBody(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), s),
    ).toEqual({
      status: 202,
      body: null,
    });
    expect(mcp.handleBody(JSON.stringify({ jsonrpc: '2.0', id: 5, result: {} }), s).status).toBe(
      202,
    );
  });

  it('returns JSON-RPC errors for bad input', () => {
    const s = session(makeWorld());
    expect(mcp.handleBody('{nope', s)).toEqual({
      status: 400,
      body: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
    });
    expect(mcp.handleBody('[{"jsonrpc":"2.0","id":1,"method":"ping"}]', s).body!.error.code).toBe(
      -32600,
    );
    expect(mcp.handleBody('{"id":1,"method":"ping"}', s).body!.error.code).toBe(-32600);
    expect(mcp.handleBody('{"jsonrpc":"2.0","id":{"x":1},"method":"ping"}', s).status).toBe(400);
    const unknown = mcp.handleBody(
      '{"jsonrpc":"2.0","id":"a","method":"sampling/createMessage"}',
      s,
    );
    expect(unknown).toMatchObject({ status: 200, body: { id: 'a', error: { code: -32601 } } });
    const badParams = mcp.handleBody(
      '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":[1]}',
      s,
    );
    expect(badParams.body!.error.code).toBe(-32602);
    const badTool = mcp.handleBody(
      '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_recipes"}}',
      s,
    );
    expect(badTool.body!.error).toMatchObject({
      code: -32602,
      message: 'Unknown tool: list_recipes',
    });
  });

  it('lists read tools for read tokens and every tool for write tokens, no recipe tools', () => {
    const read = (rpc(makeWorld('read'), 'tools/list').result as { tools: Json[] }).tools;
    const write = (rpc(makeWorld('write'), 'tools/list').result as { tools: Json[] }).tools;
    expect(read.map((t) => t.name)).toEqual([
      'get_profile',
      'get_day',
      'get_summary',
      'list_entries',
      'search_foods',
      'list_templates',
      'get_weights',
      'get_activity',
    ]);
    expect(write.map((t) => t.name)).toEqual([
      ...read.map((t) => t.name),
      'log_entries',
      'log_template',
      'update_entry',
      'delete_entries',
      'log_weight',
      'set_targets',
    ]);
    for (const t of write) {
      expect(t.name).not.toMatch(/recipe/);
      expect(t.inputSchema).toMatchObject({ type: 'object' });
      expect(typeof t.description).toBe('string');
      expect(t.annotations.readOnlyHint).toBe(read.some((r) => r.name === t.name));
    }
  });

  it('a read-only token cannot call write tools and nothing is written', () => {
    const world = makeWorld('read');
    const r = callTool(world, 'log_weight', { weight_kg: 80 });
    expect(r.isError).toBe(true);
    expect(r.value.error).toContain('nur lesen');
    expect(world.writes).toEqual([]);
  });

  it('tool failures become isError results; unexpected errors are logged without details', () => {
    const world = makeWorld();
    const logged: string[] = [];
    world.ctx.load.templates = () => {
      throw new Error('db down');
    };
    const res = mcp.handleMessage(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_templates' } },
      { scope: 'write', context: () => world.ctx, log: (tool) => logged.push(tool) },
    )!;
    expect(res.result).toMatchObject({
      isError: true,
      structuredContent: { error: expect.stringContaining('Interner Fehler') },
    });
    expect(JSON.stringify(res)).not.toContain('db down');
    expect(logged).toEqual(['list_templates']);
    expect(callTool(world, 'get_day', { date: '7.12.2026' })).toMatchObject({ isError: true });
  });
});

// ---------------------------------------------------------------- tokens and HTTP

describe('token helpers', () => {
  it('only accepts Bearer access tokens of the Sumlife format', () => {
    const token = mcp.newToken((n, a) =>
      Array.from(crypto.randomBytes(n), (b) => a[b % a.length]).join(''),
    );
    expect(mcp.isTokenFormat(token)).toBe(true);
    expect(mcp.bearerToken(`Bearer ${token}`)).toBe(token);
    expect(mcp.bearerToken(`bearer  ${token} `)).toBe(token);
    expect(mcp.bearerToken(`Basic ${token}`)).toBe('');
    expect(mcp.bearerToken(undefined)).toBe('');
    // a PocketBase auth token (JWT) never passes the format check
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJpZCI6InVzZXJhYWFhYWFhYWFhYSIsInR5cGUiOiJhdXRoIn0.c2ln';
    expect(mcp.isTokenFormat(jwt)).toBe(false);
    expect(mcp.isTokenFormat(token + 'x')).toBe(false);
  });

  it('validates token creation input', () => {
    expect(
      mcp.validateTokenCreate({ name: ' Hermes ', scope: 'read', tz: 'Europe/Berlin' }),
    ).toEqual({
      ok: true,
      value: { name: 'Hermes', scope: 'read', tz: 'Europe/Berlin' },
    });
    expect(mcp.validateTokenCreate({ name: '', scope: 'read' })).toMatchObject({
      ok: false,
      code: 'name',
    });
    expect(mcp.validateTokenCreate({ name: 'x'.repeat(61), scope: 'read' })).toMatchObject({
      ok: false,
    });
    expect(mcp.validateTokenCreate({ name: 'x', scope: 'admin' })).toMatchObject({
      ok: false,
      code: 'scope',
    });
    expect(mcp.validateTokenCreate(null)).toMatchObject({ ok: false });
  });

  it('allows requests without Origin and from the app origin only', () => {
    const allowed = ['https://sumlife.example.org', 'http://127.0.0.1:8090'];
    expect(mcp.isAllowedOrigin(undefined, allowed)).toBe(true);
    expect(mcp.isAllowedOrigin('', allowed)).toBe(true);
    expect(mcp.isAllowedOrigin('https://sumlife.example.org', allowed)).toBe(true);
    expect(mcp.isAllowedOrigin('HTTPS://SUMLIFE.example.org', allowed)).toBe(true);
    expect(mcp.isAllowedOrigin('https://evil.example', allowed)).toBe(false);
    expect(mcp.isAllowedOrigin('https://sumlife.example.org.evil.example', allowed)).toBe(false);
    expect(mcp.isAllowedOrigin('null', allowed)).toBe(false);
  });

  it('touches last_used at most once a minute', () => {
    expect(mcp.shouldTouch(0, NOW)).toBe(true);
    expect(mcp.shouldTouch(NOW - 30_000, NOW)).toBe(false);
    expect(mcp.shouldTouch(NOW - 60_000, NOW)).toBe(true);
  });
});

// Minimal PocketBase stand-ins for lib/mcpServer.js.
class FakeRecord {
  id = '';
  data: Json = {};
  constructor(readonly collection: { name: string }) {}
  set(k: string, v: unknown) {
    if (k === 'id') this.id = String(v);
    else this.data[k] = v;
  }
  getString(k: string) {
    return this.data[k] === undefined ? '' : String(this.data[k]);
  }
}

function fakeApp() {
  const tables: Record<string, FakeRecord[]> = { api_tokens: [], users: [] };
  let seq = 0;
  const notFound = () => {
    throw new Error('sql: no rows in result set');
  };
  const app = {
    tables,
    lookups: 0,
    store: () => ({
      get: (k: string) => storeData.get(k),
      set: (k: string, v: unknown) => storeData.set(k, v),
    }),
    findCollectionByNameOrId: (name: string) => ({ name }),
    findFirstRecordByData(collection: string, field: string, value: string) {
      app.lookups++;
      return tables[collection]!.find((r) => r.getString(field) === value) ?? notFound();
    },
    findRecordById(collection: string, id: string) {
      return tables[collection]!.find((r) => r.id === id) ?? notFound();
    },
    findRecordsByFilter(
      collection: string,
      _filter: string,
      _s: string,
      _l: number,
      _o: number,
      params: Json,
    ) {
      return tables[collection]!.filter((r) => r.getString('user') === params.u);
    },
    save(r: FakeRecord) {
      const list = tables[r.collection.name]!;
      if (!r.id) r.id = `rec${String(++seq).padStart(12, '0')}`;
      if (!r.data.created) r.data.created = '2026-12-07 11:00:00.000Z';
      if (!list.includes(r)) list.push(r);
    },
    delete(r: FakeRecord) {
      const list = tables[r.collection.name]!;
      list.splice(list.indexOf(r), 1);
    },
    settings: () => ({ meta: { appURL: 'https://sumlife.example.org' } }),
    logger: () => ({ warn: () => {}, error: () => {}, info: () => {} }),
  };
  const user = (id: string) => {
    const u = new FakeRecord({ name: 'users' });
    u.id = id;
    tables.users!.push(u);
  };
  user(USER);
  user(OTHER);
  return app;
}

const storeData = new Map<string, unknown>();
type Globals = Record<string, unknown>;
const g = globalThis as Globals;
let app: ReturnType<typeof fakeApp>;
let env: Record<string, string> = {};

beforeEach(() => {
  app = fakeApp();
  env = {};
  g.__hooks = hooksDir;
  g.$app = app;
  g.$os = { getenv: (k: string) => env[k] ?? '' };
  g.$security = {
    sha256: (s: string) => crypto.createHash('sha256').update(s).digest('hex'),
    equal: (a: string, b: string) =>
      a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b)),
    randomStringWithAlphabet: (n: number, alphabet: string) =>
      Array.from(crypto.randomBytes(n), (b) => alphabet[b % alphabet.length]).join(''),
  };
  g.Record = FakeRecord;
  // the JSVM's toString(reader) helper; the fake request body is already a string
  Reflect.set(g, 'toString', (body: unknown) => String(body ?? ''));
  storeData.clear();
});

afterEach(() => {
  for (const k of ['__hooks', '$app', '$os', '$security', 'Record', 'toString']) delete g[k];
});

function create(userId: string, scope: 'read' | 'write' = 'write', name = 'Hermes') {
  const res = server.createToken(app, userId, { name, scope, tz: 'Europe/Berlin' });
  expect(res.ok).toBe(true);
  return res.value as { id: string; token: string; prefix: string; scope: string };
}

describe('access tokens (lib/mcpServer.js)', () => {
  it('stores only the SHA-256 hash and a display prefix; the plaintext is returned once', () => {
    const t = create(USER);
    expect(mcp.isTokenFormat(t.token)).toBe(true);
    const stored = app.tables.api_tokens![0]!;
    expect(stored.getString('token_hash')).toBe(
      crypto.createHash('sha256').update(t.token).digest('hex'),
    );
    expect(JSON.stringify(stored.data)).not.toContain(t.token);
    expect(t.prefix).toBe(`${t.token.slice(0, 11)}…`);
    const listed = server.listTokens(app, USER);
    expect(listed).toEqual([
      {
        id: t.id,
        name: 'Hermes',
        prefix: t.prefix,
        scope: 'write',
        created: expect.any(String),
        last_used: '',
      },
    ]);
    expect(JSON.stringify(listed)).not.toContain(t.token);
    expect(server.listTokens(app, OTHER)).toEqual([]);
  });

  it('limits tokens per user', () => {
    for (let i = 0; i < mcp.MAX_TOKENS_PER_USER; i++) create(USER, 'read', `T${i}`);
    expect(server.createToken(app, USER, { name: 'one more', scope: 'read' })).toMatchObject({
      ok: false,
      code: 'too_many',
    });
  });

  it('authenticates valid tokens; missing, malformed, unknown, revoked and PocketBase tokens fail', () => {
    const t = create(USER);
    expect(server.authenticate(app, `Bearer ${t.token}`)?.id).toBe(t.id);
    expect(server.authenticate(app, undefined)).toBeNull();
    expect(server.authenticate(app, t.token)).toBeNull(); // no Bearer scheme
    const lookups = app.lookups;
    expect(server.authenticate(app, 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJpZCI6IngifQ.c2ln')).toBeNull();
    expect(app.lookups).toBe(lookups); // a JWT never reaches the database
    const forged = t.token.slice(0, -1) + (t.token.endsWith('A') ? 'B' : 'A');
    expect(server.authenticate(app, `Bearer ${forged}`)).toBeNull();
    // another user cannot revoke it
    expect(server.revokeToken(app, OTHER, t.id)).toBe(false);
    expect(server.revokeToken(app, USER, t.id)).toBe(true);
    expect(server.authenticate(app, `Bearer ${t.token}`)).toBeNull();
    expect(server.revokeToken(app, USER, t.id)).toBe(false);
  });

  it('a token of a deleted user stops working', () => {
    const t = create(OTHER);
    app.tables.users = app.tables.users!.filter((u) => u.id !== OTHER);
    expect(server.authenticate(app, `Bearer ${t.token}`)).toBeNull();
  });
});

type Reply = { status: number; body: Json | null; headers: Record<string, string> };

function post(body: unknown, headers: Record<string, string> = {}): Reply {
  const reply: Reply = { status: 0, body: null, headers: {} };
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const e = {
    request: {
      host: '127.0.0.1:8090',
      header: { get: (k: string) => lower[k.toLowerCase()] ?? '' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    },
    response: { header: () => ({ set: (k: string, v: string) => (reply.headers[k] = v) }) },
    json: (status: number, b: Json) => {
      reply.status = status;
      reply.body = b;
      return reply;
    },
    noContent: (status: number) => {
      reply.status = status;
      return reply;
    },
  };
  server.handleMcpPost(e);
  return reply;
}

describe('POST /api/sumlife/mcp (handleMcpPost)', () => {
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };

  it('answers with 401 and WWW-Authenticate without a valid access token', () => {
    const t = create(USER);
    for (const auth of [
      '',
      'Bearer ',
      `Bearer ${t.token}x`,
      'Bearer eyJhbGciOiJIUzI1NiJ9.e30.c2ln',
    ]) {
      const r = post(ping, auth ? { Authorization: auth } : {});
      expect(r.status, auth).toBe(401);
      expect(r.headers['WWW-Authenticate']).toContain('Bearer');
      expect(r.body).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32001 } });
    }
    expect(post(ping, { Authorization: `Bearer ${t.token}` })).toMatchObject({
      status: 200,
      body: { id: 1, result: {} },
    });
  });

  it('revoked tokens are rejected', () => {
    const t = create(USER);
    server.revokeToken(app, USER, t.id);
    expect(post(ping, { Authorization: `Bearer ${t.token}` }).status).toBe(401);
  });

  it('checks Origin and MCP-Protocol-Version before anything else', () => {
    const t = create(USER);
    const auth = { Authorization: `Bearer ${t.token}` };
    expect(post(ping, { ...auth, Origin: 'https://evil.example' }).status).toBe(403);
    expect(post(ping, { ...auth, Origin: 'https://sumlife.example.org' }).status).toBe(200);
    expect(post(ping, { ...auth, Origin: 'http://127.0.0.1:8090' }).status).toBe(200);
    env.MCP_ALLOWED_ORIGINS = 'https://agent.example';
    expect(post(ping, { ...auth, Origin: 'https://agent.example' }).status).toBe(200);
    expect(post(ping, { ...auth, 'MCP-Protocol-Version': '2025-06-18' }).status).toBe(200);
    expect(post(ping, { ...auth, 'MCP-Protocol-Version': '2020-01-01' }).status).toBe(400);
  });

  it('handles notifications, parse errors and scopes end to end and records last use', () => {
    const read = create(USER, 'read');
    const auth = { Authorization: `Bearer ${read.token}` };
    expect(post({ jsonrpc: '2.0', method: 'notifications/initialized' }, auth)).toMatchObject({
      status: 202,
      body: null,
    });
    expect(post('{broken', auth)).toMatchObject({ status: 400, body: { error: { code: -32700 } } });
    const list = post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, auth);
    expect((list.body!.result.tools as Json[]).some((t) => t.name === 'log_entries')).toBe(false);
    const write = post(
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'delete_entries', arguments: { entry_ids: ['x'] } },
      },
      auth,
    );
    expect(write.body!.result).toMatchObject({ isError: true });
    expect(server.listTokens(app, USER)[0]!.last_used).not.toBe('');
  });

  it('rate-limits per token', () => {
    env.MCP_RATE_LIMIT_PER_MINUTE = '3';
    const a = create(USER);
    const b = create(USER, 'read', 'B');
    for (let i = 0; i < 3; i++)
      expect(post(ping, { Authorization: `Bearer ${a.token}` }).status).toBe(200);
    const limited = post(ping, { Authorization: `Bearer ${a.token}` });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['Retry-After'])).toBeGreaterThan(0);
    expect(post(ping, { Authorization: `Bearer ${b.token}` }).status).toBe(200);
  });
});

// ---------------------------------------------------------------- tools

describe('time zone', () => {
  it('converts local wall-clock times to epoch ms (winter, summer, DST day)', () => {
    const clock = schedule.makeClock();
    expect(mcp.localToMs('2026-12-07', '08:15', TZ, clock)).toBe(
      Date.parse('2026-12-07T07:15:00Z'),
    );
    expect(mcp.localToMs('2026-07-01', '08:00', TZ, clock)).toBe(
      Date.parse('2026-07-01T06:00:00Z'),
    );
    expect(mcp.localToMs('2026-03-29', '12:00', TZ, clock)).toBe(
      Date.parse('2026-03-29T10:00:00Z'),
    );
    expect(mcp.localToMs('2026-12-07', '23:30', 'America/New_York', clock)).toBe(
      Date.parse('2026-12-08T04:30:00Z'),
    );
  });
});

describe('write tools produce the records the app would create', () => {
  it('log_entries with food ids: same entry as buildFoodEntry, valid for the sync schema', () => {
    const world = makeWorld();
    const r = callTool(world, 'log_entries', {
      date: '2026-12-06',
      time: '08:15',
      items: [
        { food_id: APFEL.id, quantity: 1, unit: 'piece' },
        { food_id: MILCH.id, quantity: 250 },
        { food_id: APFEL.id, quantity: 2, unit: 'serving', serving_label: '1 Tasse' },
        { food_id: OWN.id, grams: 80 },
      ],
    });
    expect(r.isError).toBe(false);
    expect(r.value).toMatchObject({ status: 'gespeichert', date: '2026-12-06', time: '08:15' });
    const saved = [...world.tables.log_entries!.values()];
    expect(saved).toHaveLength(4);
    const context = {
      date: '2026-12-06',
      logged_at: Date.parse('2026-12-06T07:15:00Z'),
      input_method: 'text' as const,
    };
    const expected = [
      buildFoodEntry(APFEL, { quantity: 1, unit: 'piece' }, context),
      buildFoodEntry(MILCH, { quantity: 250, unit: 'ml' }, context),
      buildFoodEntry(APFEL, { quantity: 2, unit: 'serving', servingLabel: '1 Tasse' }, context),
      buildFoodEntry(OWN, { quantity: 80, unit: 'g' }, context),
    ];
    saved.forEach((record, i) => {
      expect(record).toMatchObject({
        ...expected[i],
        owner: USER,
        deleted: false,
        modified_at: NOW,
      });
      expect(logEntrySchema.parse(record)).toBeTruthy();
    });
    expect(saved[1]!.name).toBe('Milch 1,5 % (Weide)');
    expect(saved[0]!.nutrients.micros).toEqual({ vitamin_c_mg: 8.37 });
    expect(r.value.entries.map((e: Json) => e.id)).toEqual(saved.map((s) => s.id));
    expect(r.value.total.kcal).toBe(saved.reduce((s, e) => s + e.nutrients.kcal, 0));
  });

  it('log_entries with free items creates (and reuses) own AI foods like the AI review', () => {
    const world = makeWorld();
    const item = {
      name: 'Hafermilch ',
      grams: 200,
      base_unit: 'ml',
      nutrients_per_100: { kcal: 46, protein_g: 0.3, carbs_g: 6.7, fat_g: 1.5 },
    };
    const first = callTool(world, 'log_entries', { items: [item] });
    expect(first.isError).toBe(false);
    const foods = [...world.tables.foods!.values()].filter((f) => f.source === 'ai');
    expect(foods).toHaveLength(1);
    const reviewItem = {
      name: 'Hafermilch ',
      grams: 200,
      base_unit: 'ml' as const,
      nutrients_per_100: {
        ...emptyNutrients(),
        kcal: 46,
        protein_g: 0.3,
        carbs_g: 6.7,
        fat_g: 1.5,
      },
    };
    expect(foods[0]).toMatchObject({ ...aiFoodFields(reviewItem), owner: USER, deleted: false });
    expect(foodSchema.parse(foods[0])).toBeTruthy();
    const entry = [...world.tables.log_entries!.values()][0]!;
    const context = { date: TODAY, logged_at: NOW, input_method: 'text' as const };
    expect(entry).toMatchObject(
      buildAiEntry({ key: 'x', confidence: null, ...reviewItem }, foods[0]!.id, context),
    );
    expect(logEntrySchema.parse(entry)).toBeTruthy();
    // same name again → the AI food is updated, not duplicated
    callTool(world, 'log_entries', {
      items: [{ ...item, name: 'hafermilch', nutrients_per_100: { kcal: 50 } }],
    });
    const after = [...world.tables.foods!.values()].filter((f) => f.source === 'ai');
    expect(after).toHaveLength(1);
    expect(after[0]!.nutrients_per_100.kcal).toBe(50);
    expect(after[0]!.modified_at).toBeGreaterThan(foods[0]!.modified_at);
  });

  it('log_entries checks every item before writing anything', () => {
    const world = makeWorld();
    const bad = [
      { items: [] },
      {
        items: [
          { food_id: APFEL.id, quantity: 1 },
          { food_id: FOREIGN.id, quantity: 100 },
        ],
      },
      { items: [{ food_id: 'missing00000000', quantity: 100 }] },
      { items: [{ food_id: MILCH.id, quantity: 1, unit: 'piece' }] },
      { items: [{ food_id: APFEL.id }] },
      { items: [{ name: 'X', grams: 100, nutrients_per_100: { protein_g: 10 } }] },
      { items: [{ name: 'X', grams: 9000, nutrients_per_100: { kcal: 1 } }] },
      { items: [{ name: '', grams: 10, nutrients_per_100: { kcal: 1 } }] },
      { date: '2024-01-01', items: [{ food_id: APFEL.id, quantity: 100 }] },
      { date: '2026-12-20', items: [{ food_id: APFEL.id, quantity: 100 }] },
      { time: '25:00', items: [{ food_id: APFEL.id, quantity: 100 }] },
      { items: Array.from({ length: 21 }, () => ({ food_id: APFEL.id, quantity: 100 })) },
    ];
    for (const args of bad) {
      const r = callTool(world, 'log_entries', args);
      expect(r.isError, JSON.stringify(args)).toBe(true);
      expect(typeof r.value.error).toBe('string');
    }
    expect(world.writes).toEqual([]);
    // water with an explicit 0 kcal is fine
    expect(
      callTool(world, 'log_entries', {
        items: [{ name: 'Wasser', grams: 500, base_unit: 'ml', nutrients_per_100: { kcal: 0 } }],
      }).isError,
    ).toBe(false);
  });

  it('log_entries defaults to now today and 12:00 on other days', () => {
    const world = makeWorld();
    expect(
      callTool(world, 'log_entries', { items: [{ food_id: APFEL.id, quantity: 100 }] }).value.time,
    ).toBe('12:34');
    const other = callTool(world, 'log_entries', {
      date: '2026-12-01',
      items: [{ food_id: APFEL.id, quantity: 100 }],
    });
    expect(other.value.time).toBe('12:00');
    const record = world.tables.log_entries!.get(other.value.entries[0].id)!;
    expect(record.logged_at).toBe(Date.parse('2026-12-01T11:00:00Z'));
  });

  it('log_template logs every template item like entriesFromTemplate', () => {
    const world = makeWorld();
    const template = {
      id: 'tmpl00000000001',
      owner: USER,
      modified_at: 1,
      deleted: false,
      name: 'Frühstück',
      items: [
        {
          food_id: APFEL.id,
          name: 'Apfel',
          quantity: 1,
          unit: 'piece',
          grams: 182,
          nutrients: roundNutrients(per100(95)),
        },
        {
          food_id: '',
          name: 'Kaffee',
          quantity: 1,
          unit: 'serving',
          grams: 0,
          nutrients: roundNutrients(per100(5)),
        },
      ],
    };
    world.tables.meal_templates!.set(template.id, template);
    const list = callTool(world, 'list_templates');
    expect(list.value.templates).toEqual([
      expect.objectContaining({
        id: template.id,
        name: 'Frühstück',
        total: expect.objectContaining({ kcal: 100 }),
      }),
    ]);
    const r = callTool(world, 'log_template', { template_id: template.id, time: '07:00' });
    expect(r.isError).toBe(false);
    const saved = [...world.tables.log_entries!.values()];
    const expected = entriesFromTemplate(template as never, {
      date: TODAY,
      logged_at: Date.parse('2026-12-07T06:00:00Z'),
    });
    saved.forEach((rec, i) => {
      expect(rec).toMatchObject({ ...expected[i], owner: USER, deleted: false });
      expect(logEntrySchema.parse(rec)).toBeTruthy();
    });
    expect(callTool(world, 'log_template', { template_id: 'nope' }).isError).toBe(true);
  });

  it('update_entry scales amount and nutrients like the chat update proposal and bumps modified_at', () => {
    const world = makeWorld();
    const logged = callTool(world, 'log_entries', {
      date: '2026-12-06',
      time: '08:00',
      items: [
        { food_id: APFEL.id, quantity: 1, unit: 'piece' },
        { food_id: MILCH.id, quantity: 200 },
      ],
    }).value.entries as Json[];
    const piece = world.tables.log_entries!.get(logged[0]!.id)!;
    world.tables.log_entries!.set(piece.id, { ...piece, modified_at: NOW + 5000 }); // newer edit on a device
    const r = callTool(world, 'update_entry', { entry_id: piece.id, grams: 91 });
    expect(r.isError).toBe(false);
    const updated = world.tables.log_entries!.get(piece.id)!;
    expect(updated.grams).toBe(91);
    expect(updated.quantity).toBe(0.5);
    expect(updated.unit).toBe('piece');
    expect(updated.nutrients).toEqual(
      roundNutrients(multiplyNutrients(piece.nutrients, 91 / piece.grams)),
    );
    expect(updated.modified_at).toBe(NOW + 5001);
    const ml = callTool(world, 'update_entry', {
      entry_id: logged[1]!.id,
      grams: 300,
      time: '09:30',
      date: '2026-12-05',
      name: 'Milch',
    });
    expect(ml.value.entry).toMatchObject({
      quantity: 300,
      grams: 300,
      time: '09:30',
      date: '2026-12-05',
      name: 'Milch',
    });
    expect(world.tables.log_entries!.get(logged[1]!.id)!.logged_at).toBe(
      Date.parse('2026-12-05T08:30:00Z'),
    );
    expect(logEntrySchema.parse(world.tables.log_entries!.get(logged[1]!.id))).toBeTruthy();
    expect(callTool(world, 'update_entry', { entry_id: piece.id }).isError).toBe(true);
    expect(callTool(world, 'update_entry', { entry_id: 'missing', grams: 5 }).isError).toBe(true);
  });

  it('delete_entries soft-deletes (tombstone for sync) and ignores unknown and foreign ids', () => {
    const world = makeWorld();
    const ids = (
      callTool(world, 'log_entries', {
        items: [
          { food_id: APFEL.id, quantity: 100 },
          { food_id: MILCH.id, quantity: 100 },
        ],
      }).value.entries as Json[]
    ).map((e) => e.id as string);
    world.tables.log_entries!.set('foreignentry001', {
      id: 'foreignentry001',
      owner: OTHER,
      deleted: false,
      modified_at: 1,
      date: TODAY,
    });
    const r = callTool(world, 'delete_entries', { entry_ids: [ids[0], 'foreignentry001', 'nope'] });
    expect(r.value).toEqual({
      deleted: [{ id: ids[0], date: TODAY, name: 'Apfel' }],
      not_found: ['foreignentry001', 'nope'],
    });
    const tomb = world.tables.log_entries!.get(ids[0]!)!;
    expect(tomb).toMatchObject({ deleted: true, modified_at: NOW + 1 });
    expect(logEntrySchema.parse(tomb)).toBeTruthy();
    expect(world.tables.log_entries!.get('foreignentry001')!.deleted).toBe(false);
    // the deleted entry is gone from reads; deleting again is a no-op
    expect((callTool(world, 'get_day').value.entries as Json[]).map((e) => e.id)).toEqual([ids[1]]);
    expect(callTool(world, 'delete_entries', { entry_ids: [ids[0]] }).value.deleted).toEqual([]);
    expect(callTool(world, 'delete_entries', { entry_ids: [] }).isError).toBe(true);
  });

  it('log_weight stores a manual measurement', () => {
    const world = makeWorld();
    const r = callTool(world, 'log_weight', {
      weight_kg: 79.46,
      body_fat_pct: 21.04,
      date: '2026-12-06',
      time: '07:00',
    });
    expect(r.value).toMatchObject({
      date: '2026-12-06',
      time: '07:00',
      weight_kg: 79.5,
      body_fat_pct: 21,
    });
    const saved = [...world.tables.weight_entries!.values()][0]!;
    expect(saved).toMatchObject({
      owner: USER,
      deleted: false,
      modified_at: NOW,
      measured_at: Date.parse('2026-12-06T06:00:00Z'),
      source: 'manual',
      external_id: '',
      muscle_mass_kg: 0,
    });
    expect(weightEntrySchema.parse(saved)).toBeTruthy();
    expect(callTool(world, 'log_weight', { weight_kg: 10 }).isError).toBe(true);
    expect(callTool(world, 'log_weight', { weight_kg: 80, body_fat_pct: 90 }).isError).toBe(true);
    // it shows up in get_weights
    expect(callTool(world, 'get_weights', { from_date: '2026-12-01' }).value.measurements).toEqual([
      { date: '2026-12-06', weight_kg: 79.5, body_fat_pct: 21 },
    ]);
  });
});

describe('set_targets', () => {
  it('writes a new general target version from today and patches the profile like the app', () => {
    const world = makeWorld();
    const r = callTool(world, 'set_targets', {
      goal: 'maintain',
      activity_level: 'moderate',
      kcal: 2200,
      protein_g: 140,
      carbs_g: 230,
    });
    expect(r.isError).toBe(false);
    expect(r.value).toMatchObject({
      status: 'gespeichert',
      changed: {
        goal: 'maintain',
        pace_kg_week: 0,
        activity_level: 'moderate',
        kcal: 2200,
        protein_g: 140,
      },
      before: { goal: 'lose', activity_level: 'light', kcal: 2000, protein_g: 120 },
      profile: { goal: 'maintain', pace_kg_week: 0, activity_level: 'moderate' },
      targets: {
        all: {
          valid_from: TODAY,
          kcal: 2200,
          protein_g: 140,
          carbs_g: 230,
          fat_g: 67,
          fibre_g: 30,
        },
      },
    });
    expect(world.writes).toEqual(['targets', 'profiles']);
    // the old version stays, the new one wins from today (versioned targets, NUT-1)
    const targets = [...world.tables.targets!.values()];
    expect(targets).toHaveLength(2);
    const created = targets.find((t) => t.id !== 'target000000001')!;
    expect(created).toMatchObject({
      owner: USER,
      deleted: false,
      modified_at: NOW,
      day_type: 'all',
    });
    expect(targetSchema.parse(created)).toBeTruthy();
    expect(
      targetForDate(
        targets.map((t) => targetSchema.parse(t)),
        TODAY,
      )!.kcal,
    ).toBe(2200);
    const profile = world.tables.profiles!.get('profile00000001')!;
    expect(profile).toMatchObject({
      goal: 'maintain',
      pace_kg_week: 0,
      activity: 'moderate',
      target_weight_kg: 75,
      modified_at: NOW,
    });
    expect(profileSchema.parse(profile)).toBeTruthy();
    // get_profile reads the new values
    expect(callTool(world, 'get_profile').value).toMatchObject({
      goal: 'maintain',
      activity_level: 'moderate',
      targets: { all: { valid_from: TODAY, kcal: 2200, protein_g: 140 } },
    });
  });

  it('changes only the profile when no target is given and vice versa', () => {
    const world = makeWorld();
    callTool(world, 'set_targets', { target_weight_kg: 70, pace_kg_week: 0.25 });
    expect(world.writes).toEqual(['profiles']);
    callTool(world, 'set_targets', { fibre_g: 35 });
    expect(world.writes).toEqual(['profiles', 'targets']);
    expect(world.tables.profiles!.get('profile00000001')).toMatchObject({
      target_weight_kg: 70,
      pace_kg_week: 0.25,
      goal: 'lose',
    });
  });

  it('refuses invalid values, no-ops and read tokens without writing', () => {
    const world = makeWorld();
    for (const args of [
      { kcal: 500 },
      { kcal: '2000' },
      { goal: 'bulk' },
      { pace_kg_week: 3 },
      { target_weight_kg: 5 },
      { kcal: 2000 },
      {},
    ]) {
      expect(callTool(world, 'set_targets', args).isError).toBe(true);
    }
    expect(callTool(world, 'set_targets', { kcal: 500 }).value.error).toContain('kcal');
    const read = makeWorld('read');
    expect(callTool(read, 'set_targets', { kcal: 1900 }).value.error).toContain('nur lesen');
    expect(world.writes).toEqual([]);
    expect(read.writes).toEqual([]);
  });
});

describe('read tools', () => {
  function seeded() {
    const world = makeWorld();
    callTool(world, 'log_entries', {
      date: '2026-12-06',
      time: '08:00',
      items: [{ food_id: APFEL.id, quantity: 200 }],
    });
    callTool(world, 'log_entries', {
      date: '2026-12-07',
      time: '07:30',
      items: [{ food_id: MILCH.id, quantity: 300 }],
    });
    return world;
  }

  it('get_profile returns time zone, today, units and current targets', () => {
    const r = callTool(seeded(), 'get_profile');
    expect(r.value).toMatchObject({
      today: TODAY,
      now_time: '12:34',
      time_zone: TZ,
      token_scope: 'write',
      goal: 'lose',
      target_weight_kg: 75,
      units: { energy: 'kcal', weight: 'kg' },
      targets: { all: { kcal: 2000, protein_g: 120 } },
    });
  });

  it('get_day lists the entries with ids, totals and target', () => {
    const r = callTool(seeded(), 'get_day', { date: '2026-12-07' });
    expect(r.value).toMatchObject({
      date: '2026-12-07',
      target: { kcal: 2000 },
      totals: { kcal: 141 },
    });
    expect(r.value.entries).toEqual([
      expect.objectContaining({
        id: expect.any(String),
        time: '07:30',
        name: 'Milch 1,5 % (Weide)',
        kcal: 141,
      }),
    ]);
    expect(callTool(seeded(), 'get_day').value.date).toBe(TODAY);
  });

  it('get_summary gives daily totals vs targets and enforces the range limit', () => {
    const world = seeded();
    const r = callTool(world, 'get_summary', { from_date: '2026-12-05', to_date: '2026-12-07' });
    expect(r.value).toMatchObject({
      from_date: '2026-12-05',
      to_date: '2026-12-07',
      days_total: 3,
      days_with_entries: 2,
    });
    expect(r.value.days.map((d: Json) => [d.date, d.kcal, d.target_kcal])).toEqual([
      ['2026-12-05', 0, 2000],
      ['2026-12-06', 104, 2000],
      ['2026-12-07', 141, 2000],
    ]);
    expect(
      callTool(world, 'get_summary', { from_date: '2026-01-01', to_date: '2026-12-07' }),
    ).toMatchObject({
      isError: true,
      value: { error: expect.stringContaining('92') },
    });
    expect(
      callTool(world, 'get_summary', { from_date: '2026-12-08', to_date: '2026-12-07' }).isError,
    ).toBe(true);
  });

  it('list_entries returns full entries in order and truncates large results', () => {
    const world = seeded();
    const r = callTool(world, 'list_entries', { from_date: '2026-12-01', to_date: TODAY });
    expect(r.value.count).toBe(2);
    expect(r.value.entries[0]).toMatchObject({
      date: '2026-12-06',
      time: '08:00',
      name: 'Apfel',
      quantity: 200,
      unit: 'g',
      grams: 200,
      food_id: APFEL.id,
      input_method: 'text',
      nutrients: expect.objectContaining({ kcal: 104, kj: 435, salt_g: 0.24 }),
    });
    for (let i = 0; i < 26; i++) {
      callTool(world, 'log_entries', {
        date: '2026-12-05',
        items: Array.from({ length: 20 }, () => ({ food_id: APFEL.id, quantity: 10 })),
      });
    }
    const big = callTool(world, 'list_entries', { from_date: '2026-12-01', to_date: TODAY });
    expect(big.value.count).toBe(522);
    expect(big.value.entries).toHaveLength(mcp.MAX_LIST_ENTRIES);
    expect(big.value.truncated).toBe(true);
  });

  it('search_foods returns catalog and own foods with ids, units and nutrients per 100', () => {
    const world = seeded();
    const r = callTool(world, 'search_foods', { query: 'a', limit: 25 });
    const names = (r.value.foods as Json[]).map((f) => f.name);
    expect(names).toContain('Apfel');
    expect(names).toContain('Omas Kuchen');
    expect(names).not.toContain('Fremdes Essen');
    const apfel = (r.value.foods as Json[]).find((f) => f.id === APFEL.id)!;
    expect(apfel).toMatchObject({
      own: false,
      base_unit: 'g',
      units: ['g', 'piece', 'serving'],
      nutrients_per_100: roundNutrients(completeEnergy(APFEL.nutrients_per_100)),
    });
    expect((r.value.foods as Json[]).find((f) => f.id === OWN.id)!.own).toBe(true);
    expect(callTool(world, 'search_foods', { query: '  ' }).isError).toBe(true);
    expect(callTool(world, 'search_foods', { query: 'x', limit: 500 }).isError).toBe(true);
  });

  it('get_activity and get_weights read their ranges', () => {
    const world = seeded();
    const a = callTool(world, 'get_activity', { from_date: '2026-12-01', to_date: TODAY });
    expect(a.value.days).toEqual([
      { date: '2026-12-06', steps: 9000, active_kcal: 400, total_kcal: 2500 },
    ]);
    expect(
      callTool(world, 'get_weights', { from_date: '2025-01-01', to_date: TODAY }).isError,
    ).toBe(true);
    expect(callTool(world, 'get_weights').value.measurements).toEqual([]);
  });
});

// ---------------------------------------------------------------- Mealie recipes (ADR-0088)

describe('Mealie tools', () => {
  /** A world whose context reaches a fake Mealie through the real lib/mealie.js flow. */
  function mealieWorld(scope: 'read' | 'write' = 'write', enabled = true) {
    const world = makeWorld(scope);
    const fake = fakeMealie();
    const ai = fakeEstimate();
    const settings = settingsFor(enabled ? {} : { MEALIE_URL: '' });
    (world.ctx as Json).mealie = mealie.mcpAdapterFor(settings, () => ({
      send: fake.send,
      estimate: ai.estimate,
      cache: memoryCache(),
    }));
    const s: Session = {
      scope,
      context: () => world.ctx,
      features: { mealie: settings.enabled },
    };
    const call = (name: string, args: Json = {}) => {
      const res = mcp.handleMessage(
        { jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } },
        s,
      )!;
      expect(res.error).toBeUndefined();
      return {
        isError: res.result.isError === true,
        value: res.result.structuredContent as Json,
      };
    };
    const list = () =>
      (
        mcp.handleMessage({ jsonrpc: '2.0', id: nextId++, method: 'tools/list' }, s)!.result
          .tools as Json[]
      ).map((t) => t.name);
    return { world, fake, ai, call, list };
  }

  it('lists the recipe tools only when Mealie is configured (log_recipe needs write)', () => {
    expect(mealieWorld('read').list()).toEqual(
      expect.arrayContaining(['search_recipes', 'get_recipe']),
    );
    expect(mealieWorld('read').list()).not.toContain('log_recipe');
    expect(mealieWorld('write').list().slice(-3)).toEqual([
      'search_recipes',
      'get_recipe',
      'log_recipe',
    ]);
    const off = mealieWorld('write', false);
    expect(off.list().some((n) => n.includes('recipe'))).toBe(false);
    expect(off.call('search_recipes', { query: 'x' })).toEqual({
      isError: true,
      value: { error: 'Mealie ist auf diesem Server nicht eingerichtet.' },
    });
  });

  it('search_recipes and get_recipe read Mealie', () => {
    const m = mealieWorld('read');
    const found = m.call('search_recipes', { query: 'curry', limit: 5 });
    expect(found).toEqual({
      isError: false,
      value: {
        total: 1,
        page: 1,
        total_pages: 1,
        recipes: [
          {
            slug: 'linsen-curry',
            name: 'Linsen-Curry',
            description: '',
            servings: 4,
            yield: '',
            total_time: '',
          },
        ],
      },
    });
    expect(m.fake.sent.at(-1)!.url).toContain('perPage=5');
    const preview = m.call('get_recipe', { slug: 'airfryer-bruschetta' });
    expect(preview.value.nutrients_per_serving).toBeNull();
    expect(m.ai.calls).toHaveLength(0);
    const r = m.call('get_recipe', { slug: 'airfryer-bruschetta', estimate: true });
    expect(r.value).toMatchObject({
      name: 'Airfryer-Bruschetta',
      servings: 2,
      servings_source: 'yield',
      nutrition_source: 'estimate',
      nutrients_per_serving: { kcal: 238 },
    });
    expect(m.call('get_recipe', { slug: 'gibt-es-nicht' })).toEqual({
      isError: true,
      value: { error: 'Dieses Rezept gibt es in Mealie nicht (mehr).' },
    });
    expect(m.call('search_recipes', { limit: 500 }).isError).toBe(true);
    expect(m.world.writes).toEqual([]);
    expect(m.fake.sent.every((req) => req.method === 'GET')).toBe(true);
  });

  it('log_recipe writes the entry portionEntry would build in the app', () => {
    const m = mealieWorld();
    const r = m.call('log_recipe', {
      slug: 'linsen-curry',
      portions: 1.5,
      date: '2026-12-06',
      time: '19:30',
    });
    expect(r.isError).toBe(false);
    expect(r.value).toMatchObject({
      status: 'gespeichert',
      date: '2026-12-06',
      time: '19:30',
      recipe: { slug: 'linsen-curry', servings: 4, nutrition_source: 'mealie' },
    });
    const saved = [...m.world.tables.log_entries!.values()];
    expect(saved).toHaveLength(1);
    const perServing = mealie.nutritionFromMealie(
      fakeMealie().recipes.find((x) => x.slug === 'linsen-curry')!.nutrition,
    ) as NutrientSet;
    const expected = portionEntry(
      { name: 'Linsen-Curry', nutrients_per_serving: perServing },
      1.5,
      {
        date: '2026-12-06',
        logged_at: Date.parse('2026-12-06T18:30:00Z'),
      },
    );
    expect(saved[0]).toMatchObject({ ...expected, owner: USER, deleted: false, modified_at: NOW });
    expect(saved[0]).toMatchObject({ unit: 'serving', quantity: 1.5, input_method: 'recipe' });
    expect(saved[0]!.nutrients.kcal).toBe(675);
    expect(logEntrySchema.parse(saved[0])).toBeTruthy();
    expect(r.value.total.kcal).toBe(675);

    // servings override: 2 servings from the pot → per serving doubles
    const big = m.call('log_recipe', { slug: 'linsen-curry', servings: 2 });
    expect(big.value.entries[0]).toMatchObject({ date: TODAY, time: '12:34', quantity: 1 });
    expect(big.value.total.kcal).toBe(900);
    // estimated recipe
    expect(m.call('log_recipe', { slug: 'airfryer-bruschetta' }).value.total.kcal).toBe(238);
  });

  it('log_recipe refuses read tokens, bad portions and recipes without nutrients', () => {
    const read = mealieWorld('read');
    expect(read.call('log_recipe', { slug: 'linsen-curry' }).isError).toBe(true);
    expect(read.world.writes).toEqual([]);
    const m = mealieWorld();
    expect(m.call('log_recipe', { slug: 'linsen-curry', portions: 0 }).isError).toBe(true);
    expect(m.call('log_recipe', { slug: 'linsen-curry', portions: 21 }).isError).toBe(true);
    expect(m.call('log_recipe', { slug: 'linsen-curry', date: '2020-01-01' }).isError).toBe(true);
    m.fake.recipes[0]!.recipeIngredient = [];
    expect(m.call('log_recipe', { slug: 'airfryer-bruschetta' })).toEqual({
      isError: true,
      value: { error: mealie.ESTIMATE_ERRORS.no_ingredients },
    });
    expect(m.world.writes).toEqual([]);
  });
});
