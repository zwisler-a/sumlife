// Unit tests for the Hermes provider (lib/hermes.js, lib/config.js resolveAiSettings and the
// transport hook in lib/gemini.js): provider selection, request building, lenient response
// parsing, finish_reason/HTTP error mapping and the fixture mock in chat-completion format.
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { gemini, loadFixtures, type HttpRequest, type HttpResponse } from './gemini-lib';

const require = createRequire(import.meta.url);

type Json = Record<string, unknown>;
type Extracted = { ok: true; text: string } | { ok: false; code: string; detail?: string };
type Transport = { name: string };
type HermesLib = {
  DEFAULT_HERMES_MODEL: string;
  DEFAULT_HERMES_TIMEOUT_SECONDS: number;
  HERMES_TRANSPORT: Transport;
  toJsonSchema(schema: unknown): Json;
  buildHermesMessages(
    kind: string,
    input: Json,
  ): { role: string; content: string | { type: string; text?: string; image_url?: Json }[] }[];
  buildChatCompletionRequest(messages: unknown[], options: Json): HttpRequest;
  buildHermesHttpRequest(kind: string, input: Json, options: Json): HttpRequest;
  newSessionId(random?: () => number): string;
  extractCompletionText(json: unknown): Extracted;
  parseLenientJson(text: string): unknown;
  completion(text: string, finishReason?: string): Json;
  createHermesMockSend(send: (r: HttpRequest) => HttpResponse): (r: HttpRequest) => HttpResponse;
};
type Settings = {
  provider: string;
  invalidProvider: string;
  mock: boolean;
  apiUrl?: string;
  apiKey?: string;
  model?: string;
  timeoutSeconds?: number;
};
const hermes = require('../pb_hooks/lib/hermes.js') as HermesLib;
const config = require('../pb_hooks/lib/config.js') as {
  resolveAiSettings(getenv: (name: string) => string | undefined): Settings;
};
type RunGemini = (
  kind: 'photo' | 'label' | 'text',
  input: Json,
  deps: Json,
) =>
  | { ok: true; value: { items?: { name_de: string }[] }; attempts: number }
  | { ok: false; error: { code: string; status: number }; attempts: number; detail: string };
const runGemini = gemini.runGemini as unknown as RunGemini;

const URL = 'http://hermes.test:8642/p/sumlife/v1/';
const KEY = 'test-key-not-real';

const foods = {
  items: [
    {
      name_de: 'Roggenbrot',
      grams: 45,
      confidence: 'high',
      nutrients_per_100: {
        kcal: 259,
        protein_g: 8.5,
        carbs_g: 48,
        sugar_g: 3.9,
        fat_g: 3.3,
        sat_fat_g: 0.6,
        fibre_g: 5.8,
        salt_g: 1.5,
      },
    },
  ],
};

const completion = (text: string, finish = 'stop'): HttpResponse => ({
  statusCode: 200,
  headers: {},
  json: hermes.completion(text, finish),
});
const status = (code: number, headers: Record<string, string[]> = {}): HttpResponse => ({
  statusCode: code,
  json: { error: { message: 'error ' + code } },
  headers,
});

function scripted(responses: (HttpResponse | Error)[]) {
  const requests: HttpRequest[] = [];
  const sleeps: number[] = [];
  let session = 0;
  const deps = {
    transport: hermes.HERMES_TRANSPORT,
    apiKey: KEY,
    apiUrl: URL,
    newSessionId: () => 'sumlife-test-' + ++session,
    send: (req: HttpRequest) => {
      requests.push(req);
      const next = responses[Math.min(requests.length - 1, responses.length - 1)]!;
      if (next instanceof Error) throw next;
      return next;
    },
    sleep: (ms: number) => {
      sleeps.push(ms);
    },
  };
  return { deps, requests, sleeps };
}

describe('provider selection (resolveAiSettings)', () => {
  const env = (vars: Record<string, string>) => (name: string) => vars[name];

  it('defaults to gemini and keeps the old mock rule (no key → mock)', () => {
    expect(config.resolveAiSettings(env({}))).toEqual({
      provider: 'gemini',
      invalidProvider: '',
      mock: true,
    });
    expect(config.resolveAiSettings(env({ GEMINI_API_KEY: 'k' })).mock).toBe(false);
    expect(config.resolveAiSettings(env({ GEMINI_API_KEY: 'k', GEMINI_MOCK: '1' })).mock).toBe(
      true,
    );
  });

  it('selects hermes with URL, key, model and timeout', () => {
    const s = config.resolveAiSettings(
      env({
        AI_PROVIDER: ' Hermes ',
        HERMES_API_URL: URL,
        HERMES_API_KEY: KEY,
        HERMES_TIMEOUT_SECONDS: '90',
      }),
    );
    expect(s).toEqual({
      provider: 'hermes',
      invalidProvider: '',
      mock: false,
      apiUrl: URL,
      apiKey: KEY,
      model: 'sumlife',
      timeoutSeconds: 90,
    });
    // a Gemini key does not matter for hermes
    expect(
      config.resolveAiSettings(
        env({ AI_PROVIDER: 'hermes', HERMES_API_URL: URL, HERMES_API_KEY: KEY, HERMES_MODEL: 'x' }),
      ),
    ).toMatchObject({ model: 'x', timeoutSeconds: 120, mock: false });
  });

  it('mocks hermes without URL or key, or with AI_MOCK / GEMINI_MOCK', () => {
    const base = { AI_PROVIDER: 'hermes', HERMES_API_URL: URL, HERMES_API_KEY: KEY };
    expect(config.resolveAiSettings(env({ ...base, HERMES_API_KEY: '' })).mock).toBe(true);
    expect(config.resolveAiSettings(env({ ...base, HERMES_API_URL: '' })).mock).toBe(true);
    expect(config.resolveAiSettings(env({ ...base, AI_MOCK: '1' })).mock).toBe(true);
    expect(config.resolveAiSettings(env({ ...base, GEMINI_MOCK: '1' })).mock).toBe(true);
    expect(config.resolveAiSettings(env({ ...base, HERMES_TIMEOUT_SECONDS: 'abc' }))).toMatchObject(
      { timeoutSeconds: 120 },
    );
  });

  it('falls back to gemini for unknown providers and reports the value', () => {
    expect(config.resolveAiSettings(env({ AI_PROVIDER: 'openai' }))).toMatchObject({
      provider: 'gemini',
      invalidProvider: 'openai',
    });
  });
});

describe('request building', () => {
  it('sends the shared prompts as OpenAI messages to /chat/completions', () => {
    const req = hermes.buildHermesHttpRequest(
      'text',
      { text: '2 Eier' },
      { apiUrl: URL, apiKey: KEY, sessionId: 'sumlife-abc' },
    );
    expect(req.url).toBe('http://hermes.test:8642/p/sumlife/v1/chat/completions');
    expect(req.method).toBe('POST');
    expect(req.timeout).toBe(120);
    expect(req.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + KEY,
      'X-Hermes-Session-Id': 'sumlife-abc',
    });
    expect(req.url).not.toContain(KEY);
    const body = JSON.parse(req.body) as {
      model: string;
      stream: boolean;
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe('sumlife');
    expect(body.stream).toBe(false);
    expect(body).not.toHaveProperty('tools');
    expect(body.messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(body.messages[0]!.content.startsWith(gemini.SYSTEM_PROMPT)).toBe(true);
    expect(body.messages[0]!.content).toContain('ausschließlich mit einem einzigen JSON-Objekt');
    expect(body.messages[1]!.content).toBe(gemini.buildTextPrompt('2 Eier'));
  });

  it('describes the response schema as plain JSON Schema (no Gemini-only keys)', () => {
    const system = hermes.buildHermesMessages('label', {
      imageBase64: 'AA',
      mimeType: 'image/png',
    })[0]!.content as string;
    const schema = JSON.parse(system.slice(system.indexOf('{'))) as Json;
    expect(schema).toEqual(hermes.toJsonSchema(gemini.LABEL_RESPONSE_SCHEMA));
    expect(JSON.stringify(schema)).not.toMatch(/propertyOrdering|"OBJECT"|"NUMBER"/);
    expect(schema).toMatchObject({ type: 'object', required: ['base_unit', 'nutrients_per_100'] });
  });

  it('sends images as a data URL next to the prompt', () => {
    const [, user] = hermes.buildHermesMessages('photo', {
      imageBase64: 'QUJD',
      mimeType: 'image/jpeg',
    });
    expect(user!.content).toEqual([
      { type: 'text', text: gemini.buildPhotoPrompt() },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } },
    ]);
  });

  it('uses HERMES_MODEL, the timeout and a random session id per request', () => {
    const req = hermes.buildChatCompletionRequest([], {
      apiUrl: URL,
      apiKey: KEY,
      model: 'other',
      timeoutSeconds: 30,
    });
    expect(JSON.parse(req.body)).toMatchObject({ model: 'other' });
    expect(req.timeout).toBe(30);
    expect(req.headers['X-Hermes-Session-Id']).toMatch(/^sumlife-[0-9a-f]{32}$/);
    expect(hermes.newSessionId()).not.toBe(hermes.newSessionId());
  });
});

describe('response parsing', () => {
  it('reads string and part-array content', () => {
    expect(hermes.extractCompletionText(hermes.completion('{"a":1}'))).toEqual({
      ok: true,
      text: '{"a":1}',
    });
    expect(
      hermes.extractCompletionText({
        choices: [
          {
            message: {
              content: [
                { type: 'text', text: '{"a":' },
                { type: 'text', text: '1}' },
              ],
            },
            finish_reason: 'stop',
          },
        ],
      }),
    ).toEqual({ ok: true, text: '{"a":1}' });
  });

  it('maps finish_reason error/cancelled → unavailable, length → invalid, filter → blocked', () => {
    const r = (reason: string, text = '{}') =>
      hermes.extractCompletionText(hermes.completion(text, reason));
    expect(r('error')).toMatchObject({
      ok: false,
      code: 'unavailable',
      detail: 'finish_reason error',
    });
    expect(r('cancelled')).toMatchObject({ ok: false, code: 'unavailable' });
    expect(r('length', '{"items": [')).toMatchObject({ ok: false, code: 'invalid_output' });
    expect(r('content_filter')).toMatchObject({ ok: false, code: 'blocked' });
    expect(r('stop', '  ')).toMatchObject({ ok: false, code: 'invalid_output' });
    expect(hermes.extractCompletionText({ choices: [] })).toMatchObject({ code: 'invalid_output' });
    expect(hermes.extractCompletionText(null)).toMatchObject({ code: 'invalid_output' });
  });

  it('parses JSON leniently: fences anywhere, prose around it; garbage → undefined', () => {
    expect(hermes.parseLenientJson('{"a":1}')).toEqual({ a: 1 });
    expect(hermes.parseLenientJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(hermes.parseLenientJson('Hier:\n```\n{"a":1}\n```\nFertig.')).toEqual({ a: 1 });
    expect(hermes.parseLenientJson('Klar! {"a": {"b": 2}} Guten Appetit.')).toEqual({
      a: { b: 2 },
    });
    expect(hermes.parseLenientJson('Hier ist die Mahlzeit: {"items": [')).toBeUndefined();
    expect(hermes.parseLenientJson('kein JSON')).toBeUndefined();
  });
});

describe('runGemini with the Hermes transport', () => {
  it('validates a fenced answer like a Gemini answer', () => {
    const t = scripted([completion('```json\n' + JSON.stringify(foods) + '\n```')]);
    const r = runGemini('text', { text: 'Roggenbrot' }, t.deps);
    expect(r).toMatchObject({ ok: true, attempts: 1 });
    expect(r.ok && r.value.items![0]!.name_de).toBe('Roggenbrot');
    expect(t.requests[0]!.url).toMatch(/\/chat\/completions$/);
  });

  it('retries invalid JSON once, each attempt in a new Hermes session', () => {
    const t = scripted([completion('Das war lecker'), completion(JSON.stringify(foods))]);
    const r = runGemini('text', { text: 'x' }, t.deps);
    expect(r).toMatchObject({ ok: true, attempts: 2 });
    expect(t.requests.map((q) => q.headers['X-Hermes-Session-Id'])).toEqual([
      'sumlife-test-1',
      'sumlife-test-2',
    ]);
    const bad = scripted([completion('{"items": [{"name_de": "Pizza", "grams": -1}]}')]);
    const r2 = runGemini('text', { text: 'x' }, bad.deps);
    expect(!r2.ok && r2.error).toMatchObject({ code: 'invalid_output', status: 502 });
    expect(bad.requests).toHaveLength(2);
  });

  it('treats finish_reason length as invalid output and error as unavailable (no retry)', () => {
    const cut = scripted([completion('{"items": [', 'length')]);
    const r = runGemini('text', { text: 'x' }, cut.deps);
    expect(!r.ok && r).toMatchObject({ error: { code: 'invalid_output' } });
    expect(!r.ok && r.detail).toMatch(/finish_reason length/);
    const failed = scripted([completion('', 'error')]);
    const r2 = runGemini('text', { text: 'x' }, failed.deps);
    expect(!r2.ok && r2).toMatchObject({
      error: { code: 'unavailable', status: 503 },
      attempts: 1,
    });
  });

  it('maps HTTP errors like Gemini: 401 misconfigured, 400 rejected, 429/5xx retried', () => {
    const key = scripted([status(401)]);
    const r = runGemini('text', { text: 'x' }, key.deps);
    expect(!r.ok && r).toMatchObject({
      error: { code: 'misconfigured', status: 500 },
      attempts: 1,
    });
    expect(!r.ok && r.detail).toBe('http 401: error 401');
    const bad = scripted([status(400)]);
    expect(runGemini('text', { text: 'x' }, bad.deps)).toMatchObject({
      ok: false,
      error: { code: 'rejected' },
    });
    const busy = scripted([status(429), status(429), completion(JSON.stringify(foods))]);
    expect(runGemini('text', { text: 'x' }, busy.deps)).toMatchObject({ ok: true, attempts: 3 });
    expect(busy.sleeps).toEqual([1000, 2000]);
    const down = scripted([status(503)]);
    expect(runGemini('text', { text: 'x' }, down.deps)).toMatchObject({
      ok: false,
      error: { code: 'unavailable' },
      attempts: gemini.MAX_ATTEMPTS,
    });
    const limit = scripted([status(429)]);
    expect(runGemini('text', { text: 'x' }, limit.deps)).toMatchObject({
      ok: false,
      error: { code: 'rate_limited', status: 429 },
    });
  });

  it('does not retry a timeout, but retries other network errors', () => {
    const slow = scripted([new Error('Post "…": context deadline exceeded'), status(200)]);
    const r = runGemini('photo', { imageBase64: 'AA', mimeType: 'image/jpeg' }, slow.deps);
    expect(!r.ok && r).toMatchObject({ error: { code: 'unavailable' }, attempts: 1 });
    expect(slow.requests).toHaveLength(1);
    const refused = scripted([new Error('connection refused'), completion(JSON.stringify(foods))]);
    expect(runGemini('text', { text: 'x' }, refused.deps)).toMatchObject({ ok: true, attempts: 2 });
  });
});

describe('mock mode in chat-completion format', () => {
  const fixtures = loadFixtures();

  it('serves the shared fixtures through the Hermes parser', () => {
    for (const kind of ['photo', 'label', 'text'] as const) {
      const input =
        kind === 'text'
          ? { text: '2 Eier und Roggenbrot' }
          : { imageBase64: '', mimeType: 'image/jpeg', fingerprint: 7 };
      const send = hermes.createHermesMockSend(gemini.createMockSend(kind, input, fixtures));
      const r = runGemini(kind, input, {
        transport: hermes.HERMES_TRANSPORT,
        send,
        sleep: () => {},
        retryBaseMs: 0,
      });
      expect(r.ok, kind).toBe(true);
    }
  });

  it('keeps the error scenarios (blocked, malformed, rate limit)', () => {
    const run = (scenario: string) =>
      runGemini(
        'text',
        { text: 'x' },
        {
          transport: hermes.HERMES_TRANSPORT,
          send: hermes.createHermesMockSend(
            gemini.createMockSend('text', { text: 'x' }, fixtures, scenario),
          ),
          sleep: () => {},
          retryBaseMs: 0,
        },
      );
    expect(run('blocked')).toMatchObject({ ok: false, error: { code: 'blocked' } });
    expect(run('malformed')).toMatchObject({ ok: false, error: { code: 'invalid_output' } });
    expect(run('rate_limit')).toMatchObject({ ok: false, error: { code: 'rate_limited' } });
    expect(run('malformed_once')).toMatchObject({ ok: true, attempts: 2 });
  });
});
