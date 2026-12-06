// Route tests for POST /api/sumlife/ai/{photo,label,text} (T05) in Gemini mock mode, plus the
// live code path ($http.send, base64, retries) against a local fake Gemini server.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  AI_IMAGE_MAX_EDGE_PX,
  aiLabelResultSchema,
  aiFoodsResultSchema,
  completeEnergy,
} from '@sumlife/shared';
import {
  api,
  createUser,
  externalBaseUrl,
  newId,
  pocketbaseUrl,
  portBase,
  seedFoods,
  type TestUser,
} from './fixtures';

type Endpoint = 'photo' | 'label' | 'text';
type AiResponse = { status: number; headers: Headers; body: Record<string, unknown> };

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2]);

/** Calls an AI route. Image routes send multipart `image`, text sends JSON. */
async function ai(
  endpoint: Endpoint,
  options: {
    token?: string;
    image?: Uint8Array | null;
    text?: unknown;
    scenario?: string;
    fixture?: string;
    base?: string;
  } = {},
): Promise<AiResponse> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = options.token;
  if (options.scenario) headers['X-Sumlife-Mock-Scenario'] = options.scenario;
  if (options.fixture) headers['X-Sumlife-Mock-Fixture'] = options.fixture;
  let body: BodyInit;
  if (endpoint === 'text') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({ text: options.text ?? '2 Eier und eine Scheibe Roggenbrot' });
  } else {
    const form = new FormData();
    const image = options.image === undefined ? JPEG : options.image;
    if (image)
      form.append('image', new Blob([image as BlobPart], { type: 'image/jpeg' }), 'essen.jpg');
    else form.append('other', 'x');
    body = form;
  }
  const res = await fetch(`${options.base ?? pocketbaseUrl}/api/sumlife/ai/${endpoint}`, {
    method: 'POST',
    headers,
    body,
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : {} };
}

function expectGermanError(res: AiResponse, status: number, code: string, pattern: RegExp) {
  expect(res.status).toBe(status);
  expect(res.body.status).toBe(status);
  expect(res.body.message).toMatch(pattern);
  expect((res.body.data as { code: string }).code).toBe(code);
}

test.beforeAll(async () => {
  await seedFoods();
});

/** Name and owner of a matched food (ids are not compared: parallel workers may seed twice). */
async function food(id: string | undefined, token: string) {
  expect(id, 'matched_food_id').toBeTruthy();
  const res = await api<{ name_de: string; owner: string }>(
    `/api/collections/foods/records/${id}`,
    {
      token,
    },
  );
  expect(res.status).toBe(200);
  return { name_de: res.body.name_de, owner: res.body.owner };
}

test.describe('AI routes (Gemini mock)', () => {
  let user: TestUser;
  test.beforeEach(async () => {
    user = await createUser();
  });

  test('all three routes require auth', async () => {
    for (const endpoint of ['photo', 'label', 'text'] as const) {
      expect((await ai(endpoint)).status).toBe(401);
    }
  });

  test('text → AiFoodsResult from the matching fixture, items matched to the catalog', async () => {
    const res = await ai('text', { token: user.token, text: '2 Eier und eine Scheibe Roggenbrot' });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-sumlife-ai-mock')).toBe('1');
    const result = aiFoodsResultSchema.parse(res.body);
    expect(result.items.map((i) => [i.name_de, i.grams])).toEqual([
      ['Ei, gekocht', 116],
      ['Roggenbrot', 45],
    ]);
    expect(await food(result.items[0]!.matched_food_id, user.token)).toEqual({
      name_de: 'Ei, gekocht',
      owner: '',
    });
    expect((await food(result.items[1]!.matched_food_id, user.token)).name_de).toBe('Roggenbrot');
    // kJ is derived server-side from kcal
    expect(result.items[1]!.nutrients_per_100.kj).toBe(Math.round(259 * 4.184));
  });

  test('text: other inputs pick other fixtures; unmatched items have no matched_food_id', async () => {
    const res = await ai('text', { token: user.token, text: 'Eine halbe Pizza und eine Cola' });
    expect(res.status).toBe(200);
    const result = aiFoodsResultSchema.parse(res.body);
    expect(result.items[0]!.name_de).toBe('Pizza Margherita');
    expect(result.items[0]!.matched_food_id).toBeUndefined();
    // the USDA generic-food seed (T04) contains "Cola", so the drink is matched
    expect(await food(result.items[1]!.matched_food_id, user.token)).toEqual({
      name_de: 'Cola',
      owner: '',
    });
    expect(result.notes).toMatch(/Pizza/);
  });

  test('text: validation errors are German', async () => {
    expectGermanError(
      await ai('text', { token: user.token, text: '   ' }),
      400,
      'empty_text',
      /beschreibe/,
    );
    expectGermanError(
      await ai('text', { token: user.token, text: 42 }),
      400,
      'empty_text',
      /beschreibe/,
    );
    expectGermanError(
      await ai('text', { token: user.token, text: 'Apfel '.repeat(400) }),
      400,
      'text_too_long',
      /zu lang/,
    );
  });

  test('photo → AiFoodsResult; named fixture matches catalog foods', async () => {
    const res = await ai('photo', { token: user.token });
    expect(res.status).toBe(200);
    expect(aiFoodsResultSchema.parse(res.body).items.length).toBeGreaterThan(0);

    const named = await ai('photo', {
      token: user.token,
      fixture: 'photo-03-haehnchen-reis-brokkoli',
    });
    expect(named.status).toBe(200);
    const result = aiFoodsResultSchema.parse(named.body);
    const matched: Record<string, string> = {};
    for (const item of result.items) {
      matched[item.name_de] = (await food(item.matched_food_id, user.token)).name_de;
    }
    expect(matched).toEqual({
      // exact USDA seed entry (T04) beats the shorter e2e test food "Hähnchenbrust"
      'Hähnchenbrust, gebraten': 'Hähnchenbrust, gebraten',
      'Reis, gekocht': 'Reis, gekocht',
      'Brokkoli, gedünstet': 'Brokkoli',
      Olivenöl: 'Olivenöl',
    });
  });

  test('photo: the same image always gives the same mock result', async () => {
    const a = await ai('photo', { token: user.token, image: new Uint8Array([...JPEG, 7, 7, 7]) });
    const b = await ai('photo', { token: user.token, image: new Uint8Array([...JPEG, 7, 7, 7]) });
    expect(a.body).toEqual(b.body);
  });

  test('own custom food wins the catalog match', async () => {
    const own = await api<{ id: string }>('/api/collections/foods/records', {
      token: user.token,
      body: {
        id: newId(),
        owner: user.id,
        modified_at: Date.now(),
        deleted: false,
        source: 'user',
        source_id: '',
        name_de: 'Roggenbrot',
        base_unit: 'g',
        nutrients_per_100: completeEnergy({
          kcal: 240,
          kj: 0,
          protein_g: 7,
          carbs_g: 45,
          sugar_g: 3,
          fat_g: 2,
          sat_fat_g: 0.4,
          fibre_g: 7,
          salt_g: 1.2,
        }),
        servings: [],
        allergens: [],
        diet_flags: [],
        search_text: 'roggenbrot',
      },
    });
    expect(own.status).toBe(200);
    const res = await ai('text', { token: user.token, text: '2 Eier und eine Scheibe Roggenbrot' });
    const result = aiFoodsResultSchema.parse(res.body);
    expect(result.items[1]!.matched_food_id).toBe(own.body.id);

    // another user still gets the catalog food
    const other = await createUser();
    const res2 = await ai('text', {
      token: other.token,
      text: '2 Eier und eine Scheibe Roggenbrot',
    });
    const otherMatch = aiFoodsResultSchema.parse(res2.body).items[1]!.matched_food_id;
    expect(otherMatch).not.toBe(own.body.id);
    expect(await food(otherMatch, other.token)).toEqual({ name_de: 'Roggenbrot', owner: '' });
  });

  test('label → AiLabelResult', async () => {
    const res = await ai('label', { token: user.token, fixture: 'label-haferdrink' });
    expect(res.status).toBe(200);
    const label = aiLabelResultSchema.parse(res.body);
    expect(label).toMatchObject({ name_de: 'Haferdrink Barista', base_unit: 'ml' });
    expect(label.nutrients_per_100).toMatchObject({ kcal: 59, kj: 247 });
    expect(label.servings).toEqual([{ label: '1 Glas', grams: 200 }]);
    const other = await ai('label', { token: user.token, fixture: 'label-vollmilchschokolade' });
    expect(aiLabelResultSchema.parse(other.body).base_unit).toBe('g');
  });

  test('image validation: missing, wrong type, too large (with downscale hint)', async () => {
    for (const endpoint of ['photo', 'label'] as const) {
      expectGermanError(
        await ai(endpoint, { token: user.token, image: null }),
        400,
        'no_image',
        /Bitte lade ein Foto hoch/,
      );
      expectGermanError(
        await ai(endpoint, { token: user.token, image: new TextEncoder().encode('kein Bild') }),
        415,
        'unsupported_image',
        /Bildformat/,
      );
    }
    const big = new Uint8Array(9 * 1024 * 1024);
    big.set(JPEG);
    const res = await ai('photo', { token: user.token, image: big });
    expectGermanError(res, 413, 'image_too_large', /zu groß/);
    expect(res.body.data).toMatchObject({ max_edge_px: AI_IMAGE_MAX_EDGE_PX });
  });

  test('malformed Gemini output → 502 after one retry, for all endpoints', async () => {
    for (const endpoint of ['photo', 'label', 'text'] as const) {
      for (const scenario of ['malformed', 'invalid']) {
        const res = await ai(endpoint, { token: user.token, scenario });
        expectGermanError(res, 502, 'invalid_output', /unvollständig/);
        expect(res.headers.get('x-sumlife-ai-attempts')).toBe('2');
      }
    }
  });

  test('malformed once → retried and succeeds', async () => {
    const res = await ai('text', { token: user.token, scenario: 'malformed_once' });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-sumlife-ai-attempts')).toBe('2');
    aiFoodsResultSchema.parse(res.body);
  });

  test('Gemini 429 → retries with backoff, then German 429 with Retry-After, for all endpoints', async () => {
    for (const endpoint of ['photo', 'label', 'text'] as const) {
      const res = await ai(endpoint, { token: user.token, scenario: 'rate_limit' });
      expectGermanError(res, 429, 'rate_limited', /ausgelastet/);
      expect(res.headers.get('x-sumlife-ai-attempts')).toBe('3');
      expect(res.headers.get('retry-after')).toBe('60');
    }
  });

  test('Gemini 429 once → retried and succeeds', async () => {
    for (const endpoint of ['photo', 'label', 'text'] as const) {
      const res = await ai(endpoint, { token: user.token, scenario: 'rate_limit_once' });
      expect(res.status).toBe(200);
      expect(res.headers.get('x-sumlife-ai-attempts')).toBe('2');
    }
  });

  test('Gemini unavailable / safety block map to German errors', async () => {
    expectGermanError(
      await ai('text', { token: user.token, scenario: 'server_error' }),
      503,
      'unavailable',
      /nicht erreichbar/,
    );
    expectGermanError(
      await ai('photo', { token: user.token, scenario: 'blocked' }),
      422,
      'blocked',
      /nicht verarbeiten/,
    );
  });

  test('per-user rate limit: 10 requests per minute, then German 429', async () => {
    for (let i = 0; i < 10; i++) {
      expect((await ai('text', { token: user.token, text: `Apfel ${i}` })).status).toBe(200);
    }
    const blocked = await ai('text', { token: user.token, text: 'Apfel' });
    expectGermanError(blocked, 429, 'local_rate_limit', /Zu viele KI-Anfragen/);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    // other users are not affected
    const other = await createUser();
    expect((await ai('text', { token: other.token })).status).toBe(200);
  });
});

// ---------------------------------------------------------------- live path with a fake Gemini

test.describe('AI routes (live code path against a fake Gemini server)', () => {
  test.skip(!!externalBaseUrl, 'needs a local PocketBase binary');
  // one PocketBase + fake server shared by the tests below
  test.describe.configure({ mode: 'serial' });

  const port = portBase + 8; // base+7 is used by startIsolatedPocketBase (auth.spec)
  const base = `http://127.0.0.1:${port}`;
  const root = new URL('..', import.meta.url).pathname;
  const bin = join(root, 'server', 'bin', 'pocketbase');
  let dataDir = '';
  let pb: ChildProcess | undefined;
  let fake: Server;
  let respond: (body: Record<string, unknown>) => { status: number; json: unknown };
  const seen: { url: string; key: string; body: Record<string, unknown> }[] = [];
  const result = {
    items: [
      {
        name_de: 'Roggenbrot',
        grams: 90,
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
  const SU_EMAIL = 'live-admin@sumlife.invalid';
  const SU_PASSWORD = 'live-admin-password';
  const okEnvelope = (result: unknown) => ({
    status: 200,
    json: {
      candidates: [
        { content: { parts: [{ text: JSON.stringify(result) }] }, finishReason: 'STOP' },
      ],
    },
  });

  test.beforeAll(async () => {
    fake = createServer((req, res) => {
      let raw = '';
      req.on('data', (c: Buffer) => (raw += c.toString()));
      req.on('end', () => {
        const body = JSON.parse(raw) as Record<string, unknown>;
        seen.push({ url: req.url ?? '', key: String(req.headers['x-goog-api-key']), body });
        const r = respond(body);
        res.writeHead(r.status, { 'content-type': 'application/json', 'retry-after': '0' });
        res.end(JSON.stringify(r.json));
      });
    });
    await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve));
    const fakeBase = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/v1beta`;

    dataDir = mkdtempSync(join(tmpdir(), 'sumlife-e2e-live-'));
    const dirs = [
      `--dir=${dataDir}`,
      `--migrationsDir=${join(root, 'server', 'pb_migrations')}`,
      `--hooksDir=${join(root, 'server', 'pb_hooks')}`,
    ];
    const env = {
      ...process.env,
      GEMINI_MOCK: '',
      GEMINI_API_KEY: 'fake-test-key',
      GEMINI_MODEL: 'fake-flash',
      GEMINI_API_BASE: fakeBase,
    };
    spawnSync(bin, ['migrate', 'up', ...dirs], { env });
    spawnSync(bin, ['superuser', 'upsert', SU_EMAIL, SU_PASSWORD, ...dirs], { env });
    pb = spawn(bin, ['serve', `--http=127.0.0.1:${port}`, ...dirs], { env, stdio: 'ignore' });
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(`${base}/api/health`)).ok) break;
      } catch {
        // not up yet
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  });

  test.afterAll(async () => {
    pb?.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    fake?.close();
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  async function liveUser(): Promise<string> {
    const email = `live-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@sumlife.invalid`;
    const suLogin = await (
      await fetch(`${base}/api/collections/_superusers/auth-with-password`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ identity: SU_EMAIL, password: SU_PASSWORD }),
      })
    ).json();
    const created = await fetch(`${base}/api/collections/users/records`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: suLogin.token },
      body: JSON.stringify({
        email,
        password: 'pw-12345678',
        passwordConfirm: 'pw-12345678',
        name: 'Live',
        role: 'member',
        verified: true,
      }),
    });
    expect(created.status).toBe(200);
    const login = await (
      await fetch(`${base}/api/collections/users/auth-with-password`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ identity: email, password: 'pw-12345678' }),
      })
    ).json();
    return login.token as string;
  }

  test('photo: image is base64-encoded inline, key sent as header, result validated', async () => {
    const token = await liveUser();
    seen.length = 0;
    respond = () => okEnvelope(result);
    const image = new Uint8Array(200_003);
    image.set(JPEG);
    for (let i = JPEG.length; i < image.length; i++) image[i] = (i * 31) & 0xff;
    const res = await ai('photo', { token, image, base });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-sumlife-ai-mock')).toBeNull();
    expect(aiFoodsResultSchema.parse(res.body).items[0]!.grams).toBe(90);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe('/v1beta/models/fake-flash:generateContent');
    expect(seen[0]!.key).toBe('fake-test-key');
    const body = seen[0]!.body as {
      contents: { parts: { inline_data?: { mime_type: string; data: string } }[] }[];
      generationConfig: { responseMimeType: string };
    };
    const inline = body.contents[0]!.parts[1]!.inline_data!;
    expect(inline.mime_type).toBe('image/jpeg');
    expect(inline.data).toBe(Buffer.from(image).toString('base64'));
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    // nothing was stored: no uploaded files in the data dir
    expect(readdirSync(dataDir).filter((f) => f === 'storage')).toEqual([]);
  });

  test('429 from Gemini is retried with backoff, then succeeds', async () => {
    const token = await liveUser();
    seen.length = 0;
    let calls = 0;
    respond = () =>
      ++calls === 1 ? { status: 429, json: { error: { code: 429 } } } : okEnvelope(result);
    const res = await ai('text', { token, base });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-sumlife-ai-attempts')).toBe('2');
    expect(seen).toHaveLength(2);
  });

  test('persistent 429 and malformed output map to German errors', async () => {
    const token = await liveUser();
    respond = () => ({ status: 429, json: { error: { code: 429 } } });
    expectGermanError(await ai('label', { token, base }), 429, 'rate_limited', /ausgelastet/);
    respond = () => ({
      status: 200,
      json: { candidates: [{ content: { parts: [{ text: '{"items": [' }] } }] },
    });
    expectGermanError(await ai('text', { token, base }), 502, 'invalid_output', /unvollständig/);
    respond = () => ({ status: 403, json: { error: { code: 403 } } });
    expectGermanError(await ai('text', { token, base }), 500, 'misconfigured', /API-Schlüssel/);
  });
});
