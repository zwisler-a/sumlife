// Unit tests for the chat assistant with AI_PROVIDER=hermes (lib/chat.js runHermesChat): one
// call without tools, a bounded data snapshot in the system prompt and the JSON reply protocol
// { reply, proposals } validated by the same propose_* code as the Gemini tools.
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

type Json = Record<string, unknown>;
type Req = { url: string; body: string; headers: Record<string, string>; timeout: number };
type Res = { statusCode: number; headers: Record<string, string[]>; json: unknown };
type Proposal = { type: string; [key: string]: unknown };
type ChatResult =
  | { ok: true; reply: string; proposals: Proposal[]; attempts: number; detail?: string }
  | { ok: false; error: { code: string; status: number }; detail: string; attempts: number };
type ChatLib = {
  MAX_HERMES_SNAPSHOT_CHARS: number;
  buildHermesSnapshot(ctx: Ctx): Json;
  trimSnapshot(snapshot: Json, max: number): Json;
  buildHermesSystemPrompt(c: Json): string;
  parseHermesChatReply(text: string): { reply: string; proposals: unknown[] } | undefined;
  runChat(input: Json, deps: Json, ctx: Ctx): ChatResult;
  createHermesChatMockSend(today: string, scenario?: string | null): (r: Req) => Res;
};
const chat = require('../pb_hooks/lib/chat.js') as ChatLib;
const hermes = require('../pb_hooks/lib/hermes.js') as {
  HERMES_TRANSPORT: Json;
  completion(text: string, finish?: string): Json;
};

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
function makeCtx(opts: { weights?: Json[] } = {}) {
  const entries: Json[] = [
    {
      id: 'e-old',
      date: '2026-11-20',
      logged_at: at('2026-11-20', '12:00'),
      name: 'Suppe',
      grams: 300,
      nutrients: n(240, 9),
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
      date: TODAY,
      logged_at: at(TODAY, '07:30'),
      name: 'Quark',
      grams: 250,
      nutrients: n(170, 30),
    },
  ];
  const weights = opts.weights ?? [
    { measured_at: at('2026-10-01', '07:00'), weight_kg: 82.0 },
    { measured_at: at(TODAY, '07:00'), weight_kg: 79.6 },
  ];
  return {
    proposals: [] as Proposal[],
    today: TODAY,
    time: '12:34',
    nowMs: at(TODAY, '12:34'),
    localDate: (ms: number) => new Date(ms).toISOString().slice(0, 10),
    localTime: (ms: number) => new Date(ms).toISOString().slice(11, 16),
    matchItems: (items: { name_de: string; matched_food_id?: string }[]) => {
      for (const i of items) if (i.name_de === 'Roggenbrot') i.matched_food_id = 'food-roggen';
      return items;
    },
    load: {
      entries: (from: string, to: string) =>
        entries.filter((e) => (e.date as string) >= from && (e.date as string) <= to),
      targets: () => [
        {
          valid_from: '2026-01-01',
          day_type: 'all',
          kcal: 2000,
          protein_g: 120,
          carbs_g: 230,
          fat_g: 67,
          fibre_g: 30,
        },
      ],
      profile: () => ({ goal: 'lose' }),
      weights: (a: number, b: number) =>
        weights.filter((w) => (w.measured_at as number) >= a && (w.measured_at as number) <= b),
      workouts: () => [],
      activityDays: () => [],
      searchFoods: () => [],
    },
  };
}

const item = (name: string, grams: number) => ({
  name_de: name,
  grams,
  confidence: 'high',
  nutrients_per_100: n(250, 8),
});

function scripted(responses: (Res | Error)[]) {
  const requests: Req[] = [];
  return {
    requests,
    deps: {
      transport: hermes.HERMES_TRANSPORT,
      apiUrl: 'http://hermes.test/v1',
      apiKey: 'k',
      timeoutSeconds: 120,
      send: (r: Req) => {
        requests.push(r);
        const next = responses[Math.min(requests.length - 1, responses.length - 1)]!;
        if (next instanceof Error) throw next;
        return next;
      },
      sleep: () => {},
      retryBaseMs: 0,
    },
  };
}
const answer = (value: unknown, finish = 'stop'): Res => ({
  statusCode: 200,
  headers: {},
  json: hermes.completion(typeof value === 'string' ? value : JSON.stringify(value), finish),
});
const input = (text: string, ctx: Ctx, extra: Json = {}) => ({
  messages: [
    { role: 'user', text: 'Hallo' },
    { role: 'assistant', text: 'Hi!' },
    { role: 'user', text },
  ],
  today: TODAY,
  time: '12:34',
  snapshot: chat.buildHermesSnapshot(ctx),
  ...extra,
});

describe('Hermes snapshot', () => {
  it('adds previous days with ids, 30 days of totals and weights, no recipes', () => {
    const s = chat.buildHermesSnapshot(makeCtx()) as {
      heute: { entries: { id: string }[] };
      eintraege_vortage: { date: string; entries: { id: string }[] }[];
      naehrwerte_30_tage: { days: unknown[][]; days_with_entries: number };
      gewicht: { messungen_90_tage: { date: string }[] };
      letzte_7_tage: unknown;
    };
    expect(s.heute.entries.map((e) => e.id)).toEqual(['e-quark']);
    expect(s.eintraege_vortage.map((d) => d.date)).toEqual(['2026-12-06', '2026-12-05']);
    expect(s.eintraege_vortage[0]!.entries.map((e) => e.id)).toEqual(['e-pasta']);
    expect(s.naehrwerte_30_tage.days_with_entries).toBe(3);
    expect(s.naehrwerte_30_tage.days[0]).toEqual(['2026-11-20', 240, 9, 10, 5, 2000]);
    expect(s.gewicht.messungen_90_tage.map((w) => w.date)).toEqual(['2026-10-01', TODAY]);
    expect(s).not.toHaveProperty('rezepte');
    expect(s.letzte_7_tage).toBeTruthy();
  });

  it('stays below the size limit by trimming optional parts', () => {
    const weights = Array.from({ length: 90 }, (_, i) => ({
      measured_at: at(TODAY, '07:00') - i * 86400000,
      weight_kg: 80 + i / 10,
    }));
    const s = chat.buildHermesSnapshot(makeCtx({ weights }));
    expect(JSON.stringify(s).length).toBeLessThanOrEqual(chat.MAX_HERMES_SNAPSHOT_CHARS);
    expect(s.heute).toBeTruthy();
    // an oversized part is dropped, today's data stays
    const big = {
      ...s,
      naehrwerte_30_tage: { days: Array.from({ length: 3000 }, (_, i) => ['2026-01-01', i]) },
    };
    const fitted = chat.trimSnapshot(big, chat.MAX_HERMES_SNAPSHOT_CHARS);
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(chat.MAX_HERMES_SNAPSHOT_CHARS);
    expect(fitted).not.toHaveProperty('naehrwerte_30_tage');
    expect(fitted).toHaveProperty('heute');
    const trimmed = chat.trimSnapshot({ heute: { x: 'y'.repeat(50) } }, 10);
    expect(trimmed).toHaveProperty('heute');
  });
});

describe('Hermes chat prompt', () => {
  it('describes the JSON protocol and the data, never tools', () => {
    const p = chat.buildHermesSystemPrompt({ today: TODAY, time: '12:34', snapshot: { a: 1 } });
    expect(p).toContain('Heute ist Montag, der 2026-12-07, 12:34 Uhr');
    expect(p).toContain('{"reply":');
    for (const type of ['log', 'weight', 'delete', 'update']) {
      expect(p).toContain(`"type": "${type}"`);
    }
    // no recipe proposals any more (ADR-0086)
    expect(p).not.toMatch(/"type": "recipe|rezept/i);
    expect(p).toContain('{"a":1}');
    expect(p).not.toMatch(/propose_|get_day|list_recipes/);
    expect(p).not.toContain('Keine Zahlen');
    expect(chat.buildHermesSystemPrompt({ today: TODAY, noNumbers: true })).toContain(
      '„Keine Zahlen“',
    );
  });
});

describe('parseHermesChatReply', () => {
  it('accepts JSON, fenced JSON and plain prose; rejects broken JSON', () => {
    expect(chat.parseHermesChatReply('{"reply": "Hi", "proposals": []}')).toEqual({
      reply: 'Hi',
      proposals: [],
    });
    expect(chat.parseHermesChatReply('```json\n{"reply": "Hi"}\n```')).toEqual({
      reply: 'Hi',
      proposals: [],
    });
    expect(chat.parseHermesChatReply('Du hast heute 170 kcal gegessen.')).toEqual({
      reply: 'Du hast heute 170 kcal gegessen.',
      proposals: [],
    });
    expect(chat.parseHermesChatReply('{"reply": "Hal')).toBeUndefined();
    expect(chat.parseHermesChatReply('Antwort: {"reply": "abgeschnitten')).toBeUndefined();
    expect(chat.parseHermesChatReply('{"foo": 1}')).toBeUndefined();
  });
});

describe('runChat with the Hermes transport', () => {
  it('sends one request with system prompt and history, no tools', () => {
    const ctx = makeCtx();
    const t = scripted([answer({ reply: 'Heute hattest du Quark.', proposals: [] })]);
    const r = chat.runChat(input('Was habe ich heute gegessen?', ctx), t.deps, ctx);
    expect(r).toMatchObject({ ok: true, reply: 'Heute hattest du Quark.', proposals: [] });
    expect(t.requests).toHaveLength(1);
    const body = JSON.parse(t.requests[0]!.body) as {
      messages: { role: string; content: string }[];
      tools?: unknown;
    };
    expect(body.tools).toBeUndefined();
    expect(body.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(body.messages[0]!.content).toContain('"e-quark"');
    expect(t.requests[0]!.headers['X-Hermes-Session-Id']).toMatch(/^sumlife-/);
    // the chat budget caps the generous Hermes timeout
    expect(t.requests[0]!.timeout).toBeLessThanOrEqual(70);
  });

  it('turns JSON proposals into the same shapes as the Gemini tools', () => {
    const ctx = makeCtx();
    const t = scripted([
      answer(
        '```json\n' +
          JSON.stringify({
            reply: 'Ich habe alles vorbereitet.',
            proposals: [
              { type: 'log', time: '08:15', items: [item('Roggenbrot', 45)] },
              { type: 'weight', weight_kg: 81.4 },
              { type: 'delete', date: '2026-12-06', entry_ids: ['e-pasta'] },
              { type: 'update', date: TODAY, changes: [{ entry_id: 'e-quark', grams: 125 }] },
            ],
          }) +
          '\n```',
      ),
    ]);
    const r = chat.runChat(input('Trag das ein', ctx), t.deps, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.reply).toBe('Ich habe alles vorbereitet.');
    expect(r.proposals.map((p) => p.type)).toEqual(['log', 'weight', 'delete', 'update']);
    expect(r.proposals[0]).toMatchObject({
      date: TODAY,
      time: '08:15',
      items: [{ name_de: 'Roggenbrot', grams: 45, matched_food_id: 'food-roggen' }],
    });
    expect(r.proposals[1]).toMatchObject({ weight_kg: 81.4, date: TODAY, time: '12:34' });
    expect(r.proposals[2]).toMatchObject({ entries: [{ id: 'e-pasta', name: 'Pasta' }] });
    expect(r.proposals[3]).toMatchObject({
      changes: [{ id: 'e-quark', new_grams: 125, new_kcal: 85 }],
    });
  });

  it('validates a targets proposal like propose_targets and explains it in the prompt', () => {
    const ctx = makeCtx();
    expect(chat.buildHermesSystemPrompt({ today: TODAY })).toContain('"type": "targets"');
    const t = scripted([
      answer({
        reply: '',
        proposals: [
          { type: 'targets', kcal: 1900, protein_g: 140 },
          { type: 'targets', kcal: 100 },
        ],
      }),
    ]);
    const r = chat.runChat(input('Setz mein Kalorienziel auf 1900', ctx), t.deps, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposals).toMatchObject([
      { type: 'targets', profile: {}, targets: { kcal: 1900, protein_g: 140 } },
    ]);
    expect(r.reply).toContain('neuen Ziele');
    expect(r.detail).toBe('rejected proposals: 1');
  });

  it('drops invalid proposals with a note and writes a reply when the model wrote none', () => {
    const ctx = makeCtx();
    const t = scripted([
      answer({
        reply: '',
        proposals: [
          { type: 'weight', weight_kg: 81 },
          { type: 'delete', date: TODAY, entry_ids: ['erfunden'] },
          { type: 'save_everything' },
        ],
      }),
    ]);
    const r = chat.runChat(input('Ich wiege 81 kg', ctx), t.deps, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposals.map((p) => p.type)).toEqual(['weight']);
    expect(r.reply).toContain('81 kg');
    expect(r.reply).toContain('Einen Vorschlag konnte ich nicht vorbereiten');
    expect(r.detail).toBe('rejected proposals: 2');
  });

  it('rejects the removed recipe proposal types (ADR-0086)', () => {
    const ctx = makeCtx();
    const t = scripted([
      answer({
        reply: 'Hier ist ein Rezept.',
        proposals: [
          { type: 'recipe', name: 'Dal', servings: 2, items: [item('Linsen', 150)] },
          { type: 'recipe_portion', recipe_id: 'r-chili', servings: 1 },
          { type: 'weight', weight_kg: 81 },
        ],
      }),
    ]);
    const r = chat.runChat(input('Rezept bitte', ctx), t.deps, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposals.map((p) => p.type)).toEqual(['weight']);
    expect(r.detail).toBe('rejected proposals: 2');
  });

  it('fails with invalid_output on broken JSON, empty answers or only invalid proposals', () => {
    for (const res of [
      answer('{"reply": "Hal'),
      answer('   '),
      answer({ reply: '', proposals: [{ type: 'weight', weight_kg: 5 }] }),
    ]) {
      const ctx = makeCtx();
      const r = chat.runChat(input('Hallo', ctx), scripted([res]).deps, ctx);
      expect(r).toMatchObject({ ok: false, error: { code: 'invalid_output', status: 502 } });
    }
  });

  it('maps finish_reason and HTTP errors; does not retry a timeout', () => {
    const run = (responses: (Res | Error)[]) => {
      const ctx = makeCtx();
      const t = scripted(responses);
      return { r: chat.runChat(input('Hallo', ctx), t.deps, ctx), t };
    };
    expect(run([answer('', 'error')]).r).toMatchObject({
      ok: false,
      error: { code: 'unavailable' },
    });
    expect(run([answer('{"reply": "Hal', 'length')]).r).toMatchObject({
      ok: false,
      error: { code: 'invalid_output' },
    });
    const unauthorized = { statusCode: 401, headers: {}, json: { error: { message: 'bad key' } } };
    expect(run([unauthorized]).r).toMatchObject({ ok: false, error: { code: 'misconfigured' } });
    const busy = { statusCode: 429, headers: {}, json: {} };
    const retried = run([busy, answer({ reply: 'Jetzt geht es.' })]);
    expect(retried.r).toMatchObject({ ok: true, reply: 'Jetzt geht es.', attempts: 2 });
    // a retry gets its own Hermes session
    const sessions = retried.t.requests.map((q) => q.headers['X-Hermes-Session-Id']);
    expect(new Set(sessions).size).toBe(2);
    const slow = run([new Error('context deadline exceeded'), answer({ reply: 'zu spät' })]);
    expect(slow.r).toMatchObject({ ok: false, error: { code: 'unavailable' }, attempts: 1 });
  });
});

describe('Hermes chat mock', () => {
  const run = (text: string, scenario?: string) => {
    const ctx = makeCtx();
    const deps = {
      transport: hermes.HERMES_TRANSPORT,
      send: chat.createHermesChatMockSend(TODAY, scenario),
      sleep: () => {},
      retryBaseMs: 0,
    };
    return chat.runChat(input(text, ctx), deps, ctx);
  };

  it('answers questions from the snapshot and proposes entries and corrections', () => {
    expect(run('Wie war meine Woche?')).toMatchObject({
      ok: true,
      reply: expect.stringMatching(/an 2 von 7 Tagen/),
    });
    const log = run('Ich hatte um 8:15 zwei Eier und Roggenbrot');
    expect(log.ok && log.proposals[0]).toMatchObject({ type: 'log', time: '08:15' });
    expect(run('Schlag mir ein Rezept zum Kochen vor')).toMatchObject({ ok: true, proposals: [] });
    expect(run('Lösch den Quark')).toMatchObject({ ok: true, proposals: [{ type: 'delete' }] });
    expect(run('Ich wiege 81,4 kg')).toMatchObject({ ok: true, proposals: [{ weight_kg: 81.4 }] });
    expect(run('Stell mein Kalorienziel auf 1800 kcal')).toMatchObject({
      ok: true,
      proposals: [{ type: 'targets', targets: { kcal: 1800 } }],
    });
  });

  it('supports the error scenarios', () => {
    expect(run('Hallo', 'unavailable')).toMatchObject({
      ok: false,
      error: { code: 'unavailable' },
    });
    expect(run('Hallo', 'rate_limited')).toMatchObject({
      ok: false,
      error: { code: 'rate_limited' },
    });
    expect(run('Hallo', 'malformed')).toMatchObject({
      ok: false,
      error: { code: 'invalid_output' },
    });
  });
});
