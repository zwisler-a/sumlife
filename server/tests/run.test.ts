import { describe, expect, it } from 'vitest';
import { envelope, gemini, type HttpRequest, type HttpResponse } from './gemini-lib';

const validFoods = {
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
const ok = (body: unknown = validFoods): HttpResponse => ({
  statusCode: 200,
  json: envelope(typeof body === 'string' ? body : JSON.stringify(body)),
  headers: {},
});
const status = (code: number, headers: Record<string, string[]> = {}): HttpResponse => ({
  statusCode: code,
  json: { error: { code } },
  headers,
});

/** Scripted transport: returns the given responses in order (Error → thrown). */
function scripted(responses: (HttpResponse | Error)[]) {
  const requests: HttpRequest[] = [];
  const sleeps: number[] = [];
  const deps = {
    apiKey: 'k',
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

describe('runGemini', () => {
  it('returns the validated result on the first try', () => {
    const t = scripted([ok()]);
    const r = gemini.runGemini('text', { text: 'Roggenbrot' }, t.deps);
    expect(r).toMatchObject({ ok: true, attempts: 1 });
    expect(r.ok && 'items' in r.value && r.value.items[0]!.nutrients_per_100.kj).toBe(1084);
    expect(t.sleeps).toEqual([]);
  });

  it('retries 429 with exponential backoff and succeeds', () => {
    const t = scripted([status(429), status(429), ok()]);
    const r = gemini.runGemini('text', { text: 'x' }, t.deps);
    expect(r).toMatchObject({ ok: true, attempts: 3 });
    expect(t.sleeps).toEqual([1000, 2000]);
  });

  it('honours Retry-After', () => {
    const t = scripted([status(429, { 'retry-after': ['3'] }), ok()]);
    gemini.runGemini('text', { text: 'x' }, t.deps);
    expect(t.sleeps).toEqual([3000]);
  });

  it('gives up after 3 attempts on persistent 429 with a German message', () => {
    const t = scripted([status(429)]);
    const r = gemini.runGemini('photo', { imageBase64: 'AA', mimeType: 'image/jpeg' }, t.deps);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.attempts).toBe(gemini.MAX_ATTEMPTS);
    expect(r.error).toMatchObject({ code: 'rate_limited', status: 429 });
    expect(r.error.message).toMatch(/ausgelastet/);
    expect(t.requests).toHaveLength(3);
  });

  it('maps persistent 5xx and network errors to 503 "nicht erreichbar"', () => {
    const t = scripted([status(500), new Error('timeout'), status(503)]);
    const r = gemini.runGemini('text', { text: 'x' }, t.deps);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatchObject({ code: 'unavailable', status: 503 });
    expect(r.error.message).toMatch(/nicht erreichbar/);
    expect(r.detail).toBe('http 503');
    const net = scripted([new Error('connection refused')]);
    const r2 = gemini.runGemini('text', { text: 'x' }, net.deps);
    expect(!r2.ok && r2.detail).toMatch(/connection refused/);
  });

  it('retries a malformed answer once', () => {
    const t = scripted([ok('Hier ist dein Essen: {"items": ['), ok()]);
    const r = gemini.runGemini('text', { text: 'x' }, t.deps);
    expect(r).toMatchObject({ ok: true, attempts: 2 });
    expect(t.sleeps).toEqual([]);
  });

  it('fails with invalid_output (502) when the model keeps answering garbage', () => {
    const t = scripted([ok({ items: [{ name_de: 'Pizza', grams: -1 }] })]);
    const r = gemini.runGemini('text', { text: 'x' }, t.deps);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.attempts).toBe(2);
    expect(r.error).toMatchObject({ code: 'invalid_output', status: 502 });
    expect(r.error.message).toMatch(/unvollständig/);
  });

  it('does not retry 400 (rejected) or 401/403 (key problem)', () => {
    const bad = scripted([status(400)]);
    const r = gemini.runGemini('label', { imageBase64: 'AA', mimeType: 'image/png' }, bad.deps);
    expect(!r.ok && r.error.code).toBe('rejected');
    expect(bad.requests).toHaveLength(1);
    const key = scripted([status(403)]);
    const r2 = gemini.runGemini('text', { text: 'x' }, key.deps);
    expect(!r2.ok && r2.error).toMatchObject({ code: 'misconfigured', status: 500 });
  });

  it("puts Google's error message into the detail (e.g. a 404 for a retired model)", () => {
    const t = scripted([
      {
        statusCode: 404,
        json: {
          error: {
            code: 404,
            message: 'models/gemini-old is not found for API version v1beta.',
            status: 'NOT_FOUND',
          },
        },
        headers: {},
      },
    ]);
    const r = gemini.runGemini('text', { text: 'x' }, t.deps);
    expect(!r.ok && r.error.code).toBe('rejected');
    expect(!r.ok && r.detail).toBe(
      'http 404: models/gemini-old is not found for API version v1beta.',
    );
    const long = scripted([
      { statusCode: 400, json: { error: { message: 'x'.repeat(1000) } }, headers: {} },
    ]);
    const r2 = gemini.runGemini('text', { text: 'x' }, long.deps);
    expect(!r2.ok && r2.detail.length).toBeLessThan(320);
  });

  it('defaults to a current Flash model', () => {
    const t = scripted([ok()]);
    gemini.runGemini('text', { text: 'x' }, t.deps);
    expect(t.requests[0]?.url).toContain('/models/gemini-3.6-flash:generateContent');
  });

  it('reports safety blocks without retrying', () => {
    const t = scripted([
      { statusCode: 200, json: { promptFeedback: { blockReason: 'SAFETY' } }, headers: {} },
    ]);
    const r = gemini.runGemini('photo', { imageBase64: 'AA', mimeType: 'image/jpeg' }, t.deps);
    expect(!r.ok && r.error).toMatchObject({ code: 'blocked', status: 422 });
    expect(t.requests).toHaveLength(1);
  });

  it('validates label answers with the label rules', () => {
    const label = {
      base_unit: 'ml',
      nutrients_per_100: {
        kcal: 59,
        kj: 247,
        protein_g: 1,
        carbs_g: 6.6,
        sugar_g: 3.4,
        fat_g: 3,
        sat_fat_g: 0.3,
        fibre_g: 0.8,
        salt_g: 0.1,
      },
    };
    const r = gemini.runGemini(
      'label',
      { imageBase64: 'AA', mimeType: 'image/jpeg' },
      scripted([ok(label)]).deps,
    );
    expect(r.ok && r.value).toMatchObject({ base_unit: 'ml' });
  });
});

describe('retryDelayMs', () => {
  it('grows exponentially and is capped', () => {
    expect([1, 2, 3, 4, 5].map((a) => gemini.retryDelayMs(a, undefined))).toEqual([
      1000, 2000, 4000, 8000, 8000,
    ]);
    expect(gemini.retryDelayMs(2, undefined, 0)).toBe(0);
    expect(gemini.retryDelayMs(1, ['2'])).toBe(2000);
    expect(gemini.retryDelayMs(1, '120')).toBe(8000);
    expect(gemini.retryDelayMs(1, 'Wed, 21 Oct 2026 07:28:00 GMT')).toBe(1000);
  });
});

describe('rateLimitStep', () => {
  it('allows `limit` requests per window, then blocks until the window ends', () => {
    let state = '';
    const t0 = 1_000_000;
    for (let i = 0; i < 3; i++) {
      const s = gemini.rateLimitStep(state, t0 + i * 1000, 3, 60000);
      expect(s.allowed).toBe(true);
      state = s.state;
    }
    const blocked = gemini.rateLimitStep(state, t0 + 10_000, 3, 60000);
    expect(blocked).toMatchObject({ allowed: false, retryAfterSeconds: 50 });
    const next = gemini.rateLimitStep(blocked.state, t0 + 60_000, 3, 60000);
    expect(next).toMatchObject({ allowed: true, state: `${t0 + 60_000}|1` });
    expect(gemini.rateLimitStep('garbage', t0, 1).allowed).toBe(true);
  });
});
