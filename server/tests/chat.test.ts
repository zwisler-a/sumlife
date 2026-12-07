// Unit tests for server/pb_hooks/lib/chat.js (ADR-0076): request validation, the Gemini
// function-calling loop with a scripted transport, the tools over fake data and the mock.
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

type Json = Record<string, unknown>;
type Req = { url: string; body: string; headers: Record<string, string> };
type Res = { statusCode: number; headers: Record<string, string[]>; json: unknown };
type Proposal = {
  type: 'log' | 'recipe';
  date?: string;
  time?: string;
  name?: string;
  servings?: number;
  items: { name_de: string; grams: number; matched_food_id?: string }[];
};
type ChatResult =
  | { ok: true; reply: string; proposals: Proposal[]; attempts: number; rounds: number }
  | { ok: false; error: { code: string; status: number }; detail: string; attempts: number };
type ChatLib = {
  MAX_TOOL_ROUNDS: number;
  validateChatRequest(body: unknown): { ok: true; value: Json } | { ok: false; code: string };
  buildSystemPrompt(c: { today: string; time?: string; noNumbers?: boolean }): string;
  toolDeclarations(): { name: string }[];
  rangeArgs(args: Json, today: string, max: number): { from: string; to: string; note: string };
  executeTool(name: string, args: Json, ctx: Ctx): Json;
  runChat(
    input: { messages: { role: string; text: string }[]; today: string; time: string },
    deps: { send: (r: Req) => Res; sleep: (ms: number) => void; retryBaseMs?: number },
    ctx: Ctx,
  ): ChatResult;
  createChatMockSend(today: string, scenario?: string | null): (r: Req) => Res;
};
const chat = require('../pb_hooks/lib/chat.js') as ChatLib;

const TODAY = '2026-12-07';
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00Z`);
const n = (kcal: number, protein = 0) => ({
  kcal,
  protein_g: protein,
  carbs_g: 10,
  fat_g: 5,
  fibre_g: 2,
  sugar_g: 1,
  sat_fat_g: 1,
  salt_g: 0.5,
});

type Ctx = ReturnType<typeof makeCtx>;
function makeCtx(data: Partial<Record<string, Json[]>> = {}) {
  const entries = data.entries ?? [
    {
      date: '2026-12-06',
      logged_at: at('2026-12-06', '08:00'),
      name: 'Müsli',
      grams: 80,
      nutrients: n(300, 10),
    },
    {
      date: '2026-12-06',
      logged_at: at('2026-12-06', '19:00'),
      name: 'Pasta',
      grams: 250,
      nutrients: n(700, 25),
    },
    {
      date: '2026-12-07',
      logged_at: at('2026-12-07', '07:30'),
      name: 'Quark',
      grams: 250,
      nutrients: n(170, 30),
    },
    {
      date: '2026-12-07',
      logged_at: at('2026-12-07', '09:00'),
      name: 'Alt',
      deleted: true,
      nutrients: n(999),
    },
  ];
  const targets = data.targets ?? [
    {
      valid_from: '2026-01-01',
      day_type: 'all',
      kcal: 2000,
      protein_g: 120,
      carbs_g: 230,
      fat_g: 67,
      fibre_g: 30,
    },
  ];
  const profile =
    (data.profile ?? [{ goal: 'lose', activity_adjust: 'full', target_weight_kg: 75 }])[0] ?? null;
  const workouts = data.workouts ?? [
    {
      start: at('2026-12-06', '17:00'),
      end: at('2026-12-06', '17:45'),
      type: 'running',
      kcal: 450,
      distance_m: 7200,
    },
  ];
  const activityDays = data.activityDays ?? [
    {
      date: '2026-12-06',
      steps: 12000,
      active_kcal: 600,
      total_kcal: 2700,
      source: 'health_connect',
    },
    {
      date: '2026-12-07',
      steps: 3000,
      active_kcal: 100,
      total_kcal: 1900,
      source: 'health_connect',
    },
  ];
  const weights = data.weights ?? [
    { measured_at: at('2026-11-30', '07:00'), weight_kg: 80.4, body_fat_pct: 0 },
    { measured_at: at('2026-12-07', '07:00'), weight_kg: 79.6, body_fat_pct: 22.1 },
  ];
  const recipes = data.recipes ?? [
    {
      name: 'Chili',
      yield_servings: 4,
      items: [{ name: 'Bohnen' }],
      nutrients_per_serving: n(520, 30),
    },
  ];
  const matched: unknown[][] = [];
  return {
    matched,
    proposals: [] as Proposal[],
    today: TODAY,
    time: '12:34',
    nowMs: at(TODAY, '12:34'),
    localDate: (ms: number) => new Date(ms).toISOString().slice(0, 10),
    localTime: (ms: number) => new Date(ms).toISOString().slice(11, 16),
    matchItems: (items: { name_de: string; matched_food_id?: string }[]) => {
      matched.push(items);
      for (const i of items) if (i.name_de === 'Roggenbrot') i.matched_food_id = 'food-roggen';
      return items;
    },
    load: {
      entries: (from: string, to: string) =>
        entries.filter((e) => (e.date as string) >= from && (e.date as string) <= to),
      targets: () => targets,
      profile: () => profile,
      weights: (a: number, b: number) =>
        weights.filter((w) => (w.measured_at as number) >= a && (w.measured_at as number) <= b),
      workouts: (a: number, b: number) =>
        workouts.filter((w) => (w.start as number) >= a && (w.start as number) <= b),
      activityDays: (from: string, to: string) =>
        activityDays.filter((d) => (d.date as string) >= from && (d.date as string) <= to),
      recipes: () => recipes,
      searchFoods: (q: string) =>
        q === 'quark'
          ? [{ name_de: 'Magerquark', brand: '', base_unit: 'g', nutrients_per_100: n(67, 12) }]
          : [],
    },
  };
}

const text = (t: string, extra: Json = {}): Res => ({
  statusCode: 200,
  headers: {},
  json: { candidates: [{ content: { role: 'model', parts: [{ text: t, ...extra }] } }] },
});
const call = (name: string, args: Json, extra: Json = {}): Res => ({
  statusCode: 200,
  headers: {},
  json: {
    candidates: [
      { content: { role: 'model', parts: [{ functionCall: { name, args }, ...extra }] } },
    ],
  },
});

function scripted(responses: Res[]) {
  const requests: Req[] = [];
  return {
    requests,
    bodies: () => requests.map((r) => JSON.parse(r.body) as Json),
    deps: {
      send: (r: Req) => {
        requests.push(r);
        return responses[Math.min(requests.length - 1, responses.length - 1)]!;
      },
      sleep: () => {},
      retryBaseMs: 0,
    },
  };
}

const input = (t: string) => ({
  messages: [{ role: 'user', text: t }],
  today: TODAY,
  time: '12:34',
});

describe('validateChatRequest', () => {
  it('accepts a conversation ending with the user and keeps the last 30 messages', () => {
    const messages = Array.from({ length: 41 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      text: ` Nachricht ${i} `,
    }));
    const r = chat.validateChatRequest({ messages, today: TODAY, tz: 'Europe/Berlin' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const kept = r.value.messages as { text: string }[];
    expect(kept).toHaveLength(30);
    expect(kept.at(-1)!.text).toBe('Nachricht 40');
  });

  it('rejects bad roles, a trailing assistant message, long texts and bad dates', () => {
    const ok = { today: TODAY, tz: 'UTC' };
    expect(chat.validateChatRequest({ ...ok, messages: [{ role: 'system', text: 'x' }] })).toEqual({
      ok: false,
      code: 'invalid',
    });
    expect(
      chat.validateChatRequest({ ...ok, messages: [{ role: 'assistant', text: 'x' }] }),
    ).toEqual({ ok: false, code: 'empty' });
    expect(chat.validateChatRequest({ ...ok, messages: [{ role: 'user', text: '   ' }] })).toEqual({
      ok: false,
      code: 'empty',
    });
    expect(
      chat.validateChatRequest({ ...ok, messages: [{ role: 'user', text: 'x'.repeat(2001) }] }),
    ).toEqual({ ok: false, code: 'too_long' });
    expect(
      chat.validateChatRequest({ messages: [{ role: 'user', text: 'x' }], today: '2026-02-30' }),
    ).toEqual({ ok: false, code: 'invalid' });
    expect(chat.validateChatRequest(null)).toEqual({ ok: false, code: 'invalid' });
  });
});

describe('prompt and tools', () => {
  it('names the weekday and date and hides numbers in "Keine Zahlen" mode', () => {
    const p = chat.buildSystemPrompt({ today: TODAY, time: '12:34' });
    expect(p).toContain('Heute ist Montag, der 2026-12-07, 12:34 Uhr');
    expect(p).not.toContain('Keine Zahlen');
    expect(chat.buildSystemPrompt({ today: TODAY, noNumbers: true })).toContain('„Keine Zahlen“');
  });

  it('declares read tools and the two proposal tools', () => {
    expect(chat.toolDeclarations().map((t) => t.name)).toEqual([
      'get_day',
      'get_nutrition_summary',
      'get_activity',
      'get_weight',
      'get_profile',
      'list_recipes',
      'search_foods',
      'propose_log_entries',
      'propose_recipe',
    ]);
  });

  it('clamps ranges: default last 7 days, swapped dates, at most N days', () => {
    expect(chat.rangeArgs({}, TODAY, 92)).toEqual({ from: '2026-12-01', to: TODAY, note: '' });
    expect(chat.rangeArgs({ from_date: TODAY, to_date: '2026-12-01' }, TODAY, 92).from).toBe(
      '2026-12-01',
    );
    const long = chat.rangeArgs({ from_date: '2025-01-01', to_date: TODAY }, TODAY, 92);
    expect(long.from).toBe('2026-09-07');
    expect(long.note).toMatch(/92 Tage/);
  });
});

describe('tools over the user data', () => {
  it('get_day lists entries (deleted ones skipped), totals, target incl. activity and workouts', () => {
    const r = chat.executeTool('get_day', { date: '2026-12-06' }, makeCtx()) as Json & {
      entries: { name: string; time: string }[];
      totals: { kcal: number };
      workouts: { type: string; minutes: number }[];
    };
    expect(r.entries.map((e) => `${e.time} ${e.name}`)).toEqual(['08:00 Müsli', '19:00 Pasta']);
    expect(r.totals.kcal).toBe(1000);
    // 2000 + 600 active kcal at activity_adjust "full"
    expect(r.target_kcal_incl_activity).toBe(2600);
    expect(r.workouts).toEqual([
      {
        date: '2026-12-06',
        time: '17:00',
        type: 'running',
        minutes: 45,
        kcal: 450,
        distance_km: 7.2,
      },
    ]);
    const today = chat.executeTool('get_day', { date: TODAY }, makeCtx()) as { entries: unknown[] };
    expect(today.entries).toHaveLength(1);
  });

  it('get_nutrition_summary averages over days with entries', () => {
    const r = chat.executeTool(
      'get_nutrition_summary',
      { from_date: '2026-12-01', to_date: TODAY },
      makeCtx(),
    ) as Json & {
      average_per_logged_day: { kcal: number; protein_g: number };
      days: { date: string; kcal: number; target_kcal: number }[];
    };
    expect(r.days_total).toBe(7);
    expect(r.days_with_entries).toBe(2);
    expect(r.average_per_logged_day.kcal).toBe(585); // (1000 + 170) / 2
    expect(r.average_per_logged_day.protein_g).toBe(32.5);
    expect(r.days.find((d) => d.date === '2026-12-06')!.target_kcal).toBe(2600);
  });

  it('get_activity, get_weight, get_profile, list_recipes and search_foods', () => {
    const ctx = makeCtx();
    const activity = chat.executeTool('get_activity', {}, ctx) as { totals: Json };
    expect(activity.totals).toEqual({
      workouts: 1,
      workout_minutes: 45,
      active_kcal: 700,
      average_steps: 7500,
    });
    const weight = chat.executeTool(
      'get_weight',
      { from_date: '2026-11-01', to_date: TODAY },
      ctx,
    ) as Json & {
      measurements: Json[];
    };
    expect(weight.change_kg).toBe(-0.8);
    expect(weight.measurements[1]).toEqual({ date: TODAY, weight_kg: 79.6, body_fat_pct: 22.1 });
    const profile = chat.executeTool('get_profile', {}, ctx) as Json & { targets: { all: Json } };
    expect(profile.goal).toBe('lose');
    expect(profile.targets.all.kcal).toBe(2000);
    expect(
      (chat.executeTool('list_recipes', {}, ctx) as { recipes: Json[] }).recipes[0],
    ).toMatchObject({
      name: 'Chili',
      servings: 4,
      per_serving: { kcal: 520 },
    });
    expect(chat.executeTool('search_foods', { query: 'quark' }, ctx)).toMatchObject({
      foods: [{ name: 'Magerquark', per_100: { kcal: 67 } }],
    });
    expect(chat.executeTool('search_foods', {}, ctx)).toEqual({ error: 'Suchbegriff fehlt' });
    expect(chat.executeTool('drop_tables', {}, ctx)).toEqual({
      error: 'Unbekanntes Werkzeug: drop_tables',
    });
  });

  it('propose_log_entries validates, matches the catalog and records a proposal without writing', () => {
    const ctx = makeCtx();
    const r = chat.executeTool(
      'propose_log_entries',
      {
        date: '2020-01-01', // far away → today
        time: '25:99', // invalid → now
        items: [
          {
            name_de: 'Roggenbrot',
            grams: 45,
            confidence: 'high',
            nutrients_per_100: { kcal: 259, protein_g: 8.5, carbs_g: 48, fat_g: 3.3 },
          },
          { name_de: '', grams: 10, nutrients_per_100: { kcal: 1 } },
        ],
      },
      ctx,
    );
    expect(r).toMatchObject({ date: TODAY, time: '12:34', items: 1, kcal_total: 117 });
    expect(String(r.status)).toMatch(/NICHT gespeichert/);
    expect(ctx.proposals).toEqual([
      expect.objectContaining({
        type: 'log',
        date: TODAY,
        time: '12:34',
        items: [
          expect.objectContaining({
            name_de: 'Roggenbrot',
            grams: 45,
            matched_food_id: 'food-roggen',
          }),
        ],
      }),
    ]);
    expect(chat.executeTool('propose_log_entries', { items: [] }, ctx)).toHaveProperty('error');
  });

  it('propose_recipe needs a name and 1–50 servings', () => {
    const ctx = makeCtx();
    const items = [
      {
        name_de: 'Linsen',
        grams: 150,
        nutrients_per_100: { kcal: 343, protein_g: 24, carbs_g: 50, fat_g: 1.5 },
      },
    ];
    expect(chat.executeTool('propose_recipe', { name: '', servings: 2, items }, ctx)).toEqual({
      error: 'Name fehlt',
    });
    expect(
      chat.executeTool('propose_recipe', { name: 'X', servings: 0, items }, ctx),
    ).toHaveProperty('error');
    const r = chat.executeTool('propose_recipe', { name: 'Linsen-Dal', servings: 2, items }, ctx);
    expect(r).toMatchObject({ ingredients: 1, kcal_per_serving: 257 });
    expect(ctx.proposals[0]).toMatchObject({ type: 'recipe', name: 'Linsen-Dal', servings: 2 });
  });
});

describe('runChat (function calling)', () => {
  it('runs a tool, sends its result back with the model turn and returns the answer', () => {
    const t = scripted([
      call(
        'get_nutrition_summary',
        { from_date: '2026-12-01', to_date: TODAY },
        { thoughtSignature: 'sig-1' },
      ),
      text('Du lagst im Schnitt bei 585 kcal.'),
    ]);
    const r = chat.runChat(input('Wie war meine Woche?'), t.deps, makeCtx());
    expect(r).toMatchObject({
      ok: true,
      reply: 'Du lagst im Schnitt bei 585 kcal.',
      proposals: [],
      rounds: 1,
    });
    const [first, second] = t.bodies() as {
      contents: { role: string; parts: Json[] }[];
      tools: unknown[];
    }[];
    expect(first!.contents).toEqual([{ role: 'user', parts: [{ text: 'Wie war meine Woche?' }] }]);
    expect(first!.tools).toHaveLength(1);
    // the model turn goes back unchanged (thought signature), followed by the tool result
    expect(second!.contents[1]).toEqual({
      role: 'model',
      parts: [
        {
          functionCall: {
            name: 'get_nutrition_summary',
            args: { from_date: '2026-12-01', to_date: TODAY },
          },
          thoughtSignature: 'sig-1',
        },
      ],
    });
    const response = second!.contents[2]!.parts[0]!.functionResponse as {
      name: string;
      response: { result: Json };
    };
    expect(response.name).toBe('get_nutrition_summary');
    expect(response.response.result.days_with_entries).toBe(2);
    expect(t.requests[0]!.headers['x-goog-api-key']).toBe('');
  });

  it('maps the history roles and returns proposals with the answer', () => {
    const t = scripted([
      call('propose_log_entries', {
        items: [
          {
            name_de: 'Apfel',
            grams: 150,
            nutrients_per_100: { kcal: 52, protein_g: 0.3, carbs_g: 14, fat_g: 0.2 },
          },
        ],
      }),
      text('Prüfe die Vorschau.'),
    ]);
    const r = chat.runChat(
      {
        messages: [
          { role: 'user', text: 'Hallo' },
          { role: 'assistant', text: 'Hi!' },
          { role: 'user', text: 'Ich hatte einen Apfel' },
        ],
        today: TODAY,
        time: '12:34',
      },
      t.deps,
      makeCtx(),
    );
    expect(r.ok && r.proposals.map((p) => p.type)).toEqual(['log']);
    const first = t.bodies()[0] as { contents: { role: string }[] };
    expect(first.contents.map((c) => c.role)).toEqual(['user', 'model', 'user']);
  });

  it('stops after the maximum number of tool rounds', () => {
    const t = scripted([call('get_profile', {})]);
    const r = chat.runChat(input('Endlos'), t.deps, makeCtx());
    expect(r).toMatchObject({
      ok: false,
      error: { code: 'invalid_output' },
      detail: 'too many tool rounds',
    });
    expect(t.requests).toHaveLength(chat.MAX_TOOL_ROUNDS + 1);
  });

  it('maps HTTP errors like the other AI routes', () => {
    const notFound = scripted([
      { statusCode: 404, headers: {}, json: { error: { message: 'models/x is not found' } } },
    ]);
    expect(chat.runChat(input('x'), notFound.deps, makeCtx())).toMatchObject({
      ok: false,
      error: { code: 'rejected' },
      detail: 'http 404: models/x is not found',
    });
    const busy = scripted([{ statusCode: 429, headers: {}, json: {} }]);
    expect(chat.runChat(input('x'), busy.deps, makeCtx())).toMatchObject({
      ok: false,
      error: { code: 'rate_limited' },
      attempts: 3,
    });
    const blocked = scripted([
      { statusCode: 200, headers: {}, json: { promptFeedback: { blockReason: 'SAFETY' } } },
    ]);
    expect(chat.runChat(input('x'), blocked.deps, makeCtx())).toMatchObject({
      ok: false,
      error: { code: 'blocked' },
    });
  });
});

describe('mock transport (GEMINI_MOCK)', () => {
  const run = (t: string, ctx = makeCtx()) =>
    chat.runChat(
      input(t),
      { send: chat.createChatMockSend(TODAY), sleep: () => {}, retryBaseMs: 0 },
      ctx,
    );

  it('answers questions from the real tool results', () => {
    expect(run('Wie habe ich mich diese Woche ernährt?')).toMatchObject({
      ok: true,
      reply: expect.stringContaining('an 2 von 7 Tagen'),
    });
    expect(run('Wie war mein Training?')).toMatchObject({
      ok: true,
      reply: expect.stringContaining('1 Trainingseinheiten mit zusammen 45 Minuten'),
    });
  });

  it('proposes entries at the named time and a recipe', () => {
    const log = run('Ich hatte um 8:15 zwei Eier und ein Brot');
    expect(log.ok && log.proposals[0]).toMatchObject({ type: 'log', time: '08:15', date: TODAY });
    expect(log.ok && log.proposals[0]!.items.map((i) => i.name_de)).toEqual([
      'Ei, gekocht',
      'Roggenbrot',
    ]);
    const recipe = run('Ich will heute Abend kochen, hast du ein Rezept?');
    expect(recipe.ok && recipe.proposals[0]).toMatchObject({
      type: 'recipe',
      name: 'Linsen-Curry',
      servings: 2,
    });
    expect(recipe.ok && recipe.reply).toMatch(/Rezept unten/);
  });

  it('simulates errors via the scenario header', () => {
    const send = chat.createChatMockSend(TODAY, 'rate_limited');
    expect(
      chat.runChat(input('x'), { send, sleep: () => {}, retryBaseMs: 0 }, makeCtx()),
    ).toMatchObject({
      ok: false,
      error: { code: 'rate_limited' },
    });
  });
});
