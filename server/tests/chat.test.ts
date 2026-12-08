// Unit tests for server/pb_hooks/lib/chat.js (ADR-0076): request validation, the Gemini
// function-calling loop with a scripted transport, the tools over fake data and the mock.
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

type Json = Record<string, unknown>;
type Req = { url: string; body: string; headers: Record<string, string> };
type Res = { statusCode: number; headers: Record<string, string[]>; json: unknown };
type Proposal = {
  type: 'log' | 'recipe' | 'weight' | 'recipe_portion' | 'delete' | 'update';
  date?: string;
  time?: string;
  name?: string;
  servings?: number;
  items: { name_de: string; grams: number; matched_food_id?: string }[];
  [key: string]: unknown;
};
type ChatResult =
  | { ok: true; reply: string; proposals: Proposal[]; attempts: number; rounds: number }
  | { ok: false; error: { code: string; status: number }; detail: string; attempts: number };
type ChatLib = {
  MAX_TOOL_ROUNDS: number;
  CHAT_BUDGET_MS: number;
  FINAL_ROUND_MS: number;
  validateChatRequest(body: unknown): { ok: true; value: Json } | { ok: false; code: string };
  buildSnapshot(ctx: Ctx): unknown;
  proposalReply(proposals: Proposal[], noNumbers: boolean): string;
  buildSystemPrompt(c: { today: string; time?: string; noNumbers?: boolean }): string;
  toolDeclarations(): { name: string }[];
  rangeArgs(args: Json, today: string, max: number): { from: string; to: string; note: string };
  executeTool(name: string, args: Json, ctx: Ctx): Json;
  runChat(
    input: { messages: { role: string; text: string }[]; today: string; time: string },
    deps: {
      send: (r: Req) => Res;
      sleep: (ms: number) => void;
      retryBaseMs?: number;
      now?: () => number;
    },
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
      id: 'e-muesli',
      date: '2026-12-06',
      logged_at: at('2026-12-06', '08:00'),
      name: 'Müsli',
      grams: 80,
      nutrients: n(300, 10),
    },
    {
      id: 'e-pasta',
      date: '2026-12-06',
      logged_at: at('2026-12-06', '19:00'),
      name: 'Pasta',
      grams: 250,
      nutrients: n(700, 25),
    },
    {
      id: 'e-quark',
      date: '2026-12-07',
      logged_at: at('2026-12-07', '07:30'),
      name: 'Quark',
      grams: 250,
      nutrients: n(170, 30),
    },
    {
      id: 'e-alt',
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
      id: 'r-chili',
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
      'propose_weight',
      'propose_recipe_portion',
      'propose_delete_entries',
      'propose_update_entries',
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

describe('proposal tools for weight, recipe portions and corrections', () => {
  it('propose_weight checks the value and the date', () => {
    const ctx = makeCtx();
    expect(chat.executeTool('propose_weight', { weight_kg: 5 }, ctx)).toHaveProperty('error');
    expect(
      chat.executeTool('propose_weight', { weight_kg: '81.46', date: '2020-01-01' }, ctx),
    ).toMatchObject({ weight_kg: 81.5, date: TODAY, time: '12:34' });
    expect(ctx.proposals).toEqual([
      { type: 'weight', date: TODAY, time: '12:34', weight_kg: 81.5 },
    ]);
  });

  it('propose_recipe_portion needs a known recipe id and computes kcal', () => {
    const ctx = makeCtx();
    expect(
      chat.executeTool('propose_recipe_portion', { recipe_id: 'x', servings: 1 }, ctx),
    ).toHaveProperty('error');
    expect(
      chat.executeTool('propose_recipe_portion', { recipe_id: 'r-chili', servings: 0 }, ctx),
    ).toHaveProperty('error');
    expect(
      chat.executeTool(
        'propose_recipe_portion',
        { recipe_id: 'r-chili', servings: 1.5, time: '19:30' },
        ctx,
      ),
    ).toMatchObject({ recipe: 'Chili', kcal: 780 });
    expect(ctx.proposals[0]).toEqual({
      type: 'recipe_portion',
      date: TODAY,
      time: '19:30',
      recipe_id: 'r-chili',
      recipe_name: 'Chili',
      servings: 1.5,
      kcal: 780,
    });
  });

  it('get_day and list_recipes expose the ids the proposals need', () => {
    const day = chat.executeTool('get_day', { date: '2026-12-06' }, makeCtx()) as {
      entries: Json[];
    };
    expect(day.entries.map((e) => e.id)).toEqual(['e-muesli', 'e-pasta']);
    const recipes = chat.executeTool('list_recipes', {}, makeCtx()) as { recipes: Json[] };
    expect(recipes.recipes[0]!.id).toBe('r-chili');
  });

  it('propose_delete_entries only takes live entries of that day', () => {
    const ctx = makeCtx();
    expect(
      chat.executeTool(
        'propose_delete_entries',
        { date: TODAY, entry_ids: ['e-alt', 'e-pasta'] },
        ctx,
      ),
    ).toHaveProperty('error');
    expect(
      chat.executeTool(
        'propose_delete_entries',
        { date: '2026-12-06', entry_ids: ['e-pasta', 'e-pasta', 'nope'] },
        ctx,
      ),
    ).toMatchObject({ entries: ['Pasta'] });
    expect(ctx.proposals[0]).toEqual({
      type: 'delete',
      date: '2026-12-06',
      entries: [{ id: 'e-pasta', name: 'Pasta', time: '19:00', grams: 250, kcal: 700 }],
    });
  });

  it('propose_update_entries scales kcal to the new amount', () => {
    const ctx = makeCtx();
    expect(
      chat.executeTool(
        'propose_update_entries',
        { date: '2026-12-06', changes: [{ entry_id: 'e-pasta', grams: -5 }] },
        ctx,
      ),
    ).toHaveProperty('error');
    expect(
      chat.executeTool(
        'propose_update_entries',
        { date: '2026-12-06', changes: [{ entry_id: 'e-pasta', grams: 125 }] },
        ctx,
      ),
    ).toMatchObject({ changes: [{ name: 'Pasta', grams: 125, kcal: 350 }] });
    expect(ctx.proposals[0]).toMatchObject({
      type: 'update',
      date: '2026-12-06',
      changes: [{ id: 'e-pasta', grams: 250, kcal: 700, new_grams: 125, new_kcal: 350 }],
    });
  });

  it('limits the number of proposals per answer', () => {
    const ctx = makeCtx();
    for (let i = 0; i < 5; i++) chat.executeTool('propose_weight', { weight_kg: 80 + i }, ctx);
    expect(chat.executeTool('propose_weight', { weight_kg: 90 }, ctx)).toHaveProperty('error');
    expect(ctx.proposals).toHaveLength(5);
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

  it('forces an answer without tools in the last round', () => {
    const t = scripted([call('get_profile', {})]);
    const r = chat.runChat(input('Endlos'), t.deps, makeCtx());
    // a model that still only calls tools has no answer at the end
    expect(r).toMatchObject({
      ok: false,
      error: { code: 'invalid_output' },
      detail: 'no answer in the final round',
    });
    expect(t.requests).toHaveLength(chat.MAX_TOOL_ROUNDS + 1);
    const modes = (t.bodies() as { toolConfig: { functionCallingConfig: { mode: string } } }[]).map(
      (b) => b.toolConfig.functionCallingConfig.mode,
    );
    expect(modes.slice(0, -1).every((m) => m === 'AUTO')).toBe(true);
    expect(modes.at(-1)).toBe('NONE');

    const answers = scripted([call('get_profile', {}), call('get_profile', {}), text('Fertig.')]);
    expect(chat.runChat(input('x'), answers.deps, makeCtx())).toMatchObject({
      ok: true,
      reply: 'Fertig.',
    });
  });

  it('keeps within the time budget: short timeouts, no late retries, a final answer', () => {
    let clock = 0;
    const sent: Req[] = [];
    const replies = [call('get_profile', {}), text('Kurz und knapp.')];
    const deps = {
      now: () => clock,
      sleep: (ms: number) => {
        clock += ms;
      },
      retryBaseMs: 1000,
      send: (r: Req) => {
        sent.push(r);
        clock += 30_000; // a slow model
        return replies.shift()!;
      },
    };
    const r = chat.runChat(input('Wie war meine Woche?'), deps, makeCtx());
    expect(r).toMatchObject({ ok: true, reply: 'Kurz und knapp.' });
    const timeouts = sent.map((q) => (q as Req & { timeout: number }).timeout);
    expect(timeouts[0]).toBeLessThanOrEqual(55);
    expect(timeouts[1]).toBeLessThanOrEqual((chat.CHAT_BUDGET_MS - 30_000) / 1000);
    // 40 s left: tools are still allowed
    const mode = (q: Req) =>
      (JSON.parse(q.body) as { toolConfig: { functionCallingConfig: { mode: string } } }).toolConfig
        .functionCallingConfig.mode;
    expect(sent.map(mode)).toEqual(['AUTO', 'AUTO']);

    // a very slow first call leaves less than FINAL_ROUND_MS: the next one must answer
    clock = 0;
    sent.length = 0;
    replies.push(call('get_profile', {}), text('Antwort.'));
    deps.send = (q: Req) => {
      sent.push(q);
      clock += chat.CHAT_BUDGET_MS - chat.FINAL_ROUND_MS + 1000;
      return replies.shift()!;
    };
    expect(chat.runChat(input('x'), deps, makeCtx())).toMatchObject({ ok: true });
    expect(sent.map(mode)).toEqual(['AUTO', 'NONE']);

    // timeouts eat the budget: no new attempt once it is spent
    clock = 0;
    let calls = 0;
    const slow = {
      now: () => clock,
      sleep: (ms: number) => {
        clock += ms;
      },
      retryBaseMs: 1000,
      send: (q: Req & { timeout: number }) => {
        calls += 1;
        clock += q.timeout * 1000;
        throw new Error('context deadline exceeded');
      },
    };
    const failed = chat.runChat(input('x'), slow as never, makeCtx());
    expect(failed).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(clock).toBeLessThanOrEqual(chat.CHAT_BUDGET_MS);
    // a timed-out call is not retried: the retry would only get the rest of the budget
    expect(calls).toBe(1);
    expect(failed).toMatchObject({ detail: expect.stringContaining('deadline exceeded') });

    // quick server errors are still retried
    const flaky = scripted([{ statusCode: 503, headers: {}, json: {} }, text('Da bin ich.')]);
    expect(chat.runChat(input('x'), flaky.deps, makeCtx())).toMatchObject({
      ok: true,
      reply: 'Da bin ich.',
      attempts: 2,
    });
  });

  it('thinks "minimal" and falls back to "low" when the model does not support it', () => {
    const level = (q: Req) =>
      (JSON.parse(q.body) as { generationConfig: { thinkingConfig: { thinkingLevel: string } } })
        .generationConfig.thinkingConfig.thinkingLevel;
    const ok = scripted([text('Hallo!')]);
    chat.runChat(input('Hi'), ok.deps, makeCtx());
    expect(ok.requests.map(level)).toEqual(['minimal']);

    const unsupported = scripted([
      {
        statusCode: 400,
        headers: {},
        json: { error: { message: 'Thinking level MINIMAL is not supported for this model.' } },
      },
      text('Hallo!'),
    ]);
    expect(chat.runChat(input('Hi'), unsupported.deps, makeCtx())).toMatchObject({
      ok: true,
      reply: 'Hallo!',
      thinkingLevel: 'low',
    });
    expect(unsupported.requests.map(level)).toEqual(['minimal', 'low']);

    // other 400s are not retried
    const bad = scripted([
      { statusCode: 400, headers: {}, json: { error: { message: 'Invalid argument' } } },
    ]);
    expect(chat.runChat(input('Hi'), bad.deps, makeCtx())).toMatchObject({
      ok: false,
      error: { code: 'rejected' },
    });
    expect(bad.requests).toHaveLength(1);
  });

  it('finishes right after accepted proposals, without another model round', () => {
    const withText = call('propose_weight', { weight_kg: 80.2 });
    (
      withText.json as { candidates: { content: { parts: Json[] } }[] }
    ).candidates[0]!.content.parts.unshift({ text: 'Gut gemacht! Prüfe den Wert unten.' });
    const t = scripted([withText]);
    expect(chat.runChat(input('Ich wiege 80,2'), t.deps, makeCtx())).toMatchObject({
      ok: true,
      reply: 'Gut gemacht! Prüfe den Wert unten.',
      proposals: [{ type: 'weight', weight_kg: 80.2 }],
      rounds: 1,
    });
    expect(t.requests).toHaveLength(1);

    // without text the answer is written from the proposals
    const bare = scripted([call('propose_weight', { weight_kg: 80.2 })]);
    expect(chat.runChat(input('x'), bare.deps, makeCtx())).toMatchObject({
      ok: true,
      reply: 'Ich habe 80,2 kg zum Eintragen vorbereitet. Bestätige unten.',
    });

    // a rejected proposal goes back to the model so it can fix it
    const retry = scripted([
      call('propose_weight', { weight_kg: 5 }),
      text('Das Gewicht ist unplausibel.'),
    ]);
    expect(chat.runChat(input('x'), retry.deps, makeCtx())).toMatchObject({
      ok: true,
      reply: 'Das Gewicht ist unplausibel.',
      proposals: [],
    });
    expect(retry.requests).toHaveLength(2);
  });

  it('writes a German answer for every kind of proposal', () => {
    expect(
      chat.proposalReply(
        [
          { type: 'recipe', name: 'Dal', servings: 2, items: [] },
          { type: 'delete', date: TODAY, entries: [{ name: 'Kuchen' }, { name: 'Tee' }] },
        ] as never,
        false,
      ),
    ).toBe(
      'Hier ist mein Vorschlag für „Dal“ (2 Portionen). Speichere das Rezept unten, wenn es dir gefällt. Soll ich Kuchen, Tee löschen? Bestätige unten.',
    );
    expect(
      chat.proposalReply(
        [{ type: 'weight', weight_kg: 80, date: TODAY, time: '07:00' }] as never,
        true,
      ),
    ).not.toMatch(/\d/);
  });

  it('sends the current data along, so most questions need one call', () => {
    const snapshot = chat.buildSnapshot(makeCtx()) as Record<string, Json>;
    expect(Object.keys(snapshot)).toEqual([
      'heute',
      'letzte_7_tage',
      'aktivitaet_7_tage',
      'gewicht',
      'profil',
      'rezepte',
    ]);
    expect((snapshot.heute!.entries as Json[]).map((e) => e.id)).toEqual(['e-quark']);
    expect(snapshot.letzte_7_tage).toMatchObject({ days_with_entries: 2 });
    expect(snapshot.gewicht).toMatchObject({ latest: { weight_kg: 79.6 } });
    expect(snapshot.rezepte).toEqual([
      { id: 'r-chili', name: 'Chili', servings: 4, kcal_per_serving: 520 },
    ]);
    const prompt = chat.buildSystemPrompt({ today: TODAY, snapshot } as never);
    expect(prompt).toContain('"id":"e-quark"');
    expect(prompt).toContain('ohne Werkzeuge');

    // a broken loader only drops its part
    const ctx = makeCtx();
    ctx.load.recipes = () => {
      throw new Error('db');
    };
    const partial = chat.buildSnapshot(ctx) as Record<string, unknown>;
    expect(partial.rezepte).toBeUndefined();
    expect(partial.heute).toBeDefined();
  });

  it('returns proposals already made when a later call fails', () => {
    // a proposal together with a read tool: the loop continues, then the API fails
    const both = call('propose_weight', { weight_kg: 80.2 });
    (
      both.json as { candidates: { content: { parts: Json[] } }[] }
    ).candidates[0]!.content.parts.push({ functionCall: { name: 'get_profile', args: {} } });
    const t = scripted([both, { statusCode: 503, headers: {}, json: {} }]);
    const r = chat.runChat(input('Ich wiege 80,2'), t.deps, makeCtx());
    expect(r).toMatchObject({ ok: true, proposals: [{ type: 'weight', weight_kg: 80.2 }] });
    expect(r.ok && r.reply).toMatch(/Vorschlag/);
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

  it('proposes a weight, a recipe portion, a deletion and a correction', () => {
    expect(run('Ich wiege heute 81,4 kg')).toMatchObject({
      ok: true,
      proposals: [{ type: 'weight', weight_kg: 81.4 }],
    });
    expect(run('Ich hatte eine Portion von meinem Chili')).toMatchObject({
      ok: true,
      proposals: [{ type: 'recipe_portion', recipe_id: 'r-chili', servings: 1 }],
    });
    expect(run('Lösch bitte den Quark von heute')).toMatchObject({
      ok: true,
      proposals: [{ type: 'delete', entries: [{ id: 'e-quark' }] }],
    });
    expect(run('Korrigier den Quark, das waren nur 125 g')).toMatchObject({
      ok: true,
      proposals: [{ type: 'update', changes: [{ id: 'e-quark', new_grams: 125 }] }],
    });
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
