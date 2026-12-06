// pnpm eval:photos and its Node driver, tested against a local fake Gemini server.
import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { geminiRequest } from '../../scripts/eval-photos-lib.mjs';
import { envelope, loadFixtures } from './gemini-lib';

const run = promisify(execFile);
const script = join(import.meta.dirname, '..', '..', 'scripts', 'eval-photos.mjs');
const plate = loadFixtures().photo[0]!.result;

type Seen = {
  url: string;
  key: string | undefined;
  body: { contents: { parts: { inline_data?: { data: string } }[] }[] };
};
let server: Server;
let apiBase = '';
const seen: Seen[] = [];
let failNext = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c.toString()));
    req.on('end', () => {
      seen.push({
        url: req.url ?? '',
        key: req.headers['x-goog-api-key'] as string,
        body: JSON.parse(raw),
      });
      if (failNext > 0) {
        failNext -= 1;
        res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '0' });
        res.end('{"error":{"code":429}}');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(envelope(JSON.stringify(plate))));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  apiBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1beta`;
});
afterAll(() => {
  server.close();
});

describe('Node Gemini driver', () => {
  it('sends the key as header, retries 429 and validates the answer', async () => {
    seen.length = 0;
    failNext = 1;
    const sleeps: number[] = [];
    const r = await geminiRequest(
      'text',
      { text: 'Brot mit Ei' },
      {
        apiKey: 'test-key',
        apiBase,
        model: 'test-flash',
        sleep: async (ms) => void sleeps.push(ms),
      },
    );
    expect(r.ok).toBe(true);
    expect(r.attempts).toBe(2);
    expect(sleeps).toEqual([0]);
    expect(seen[0]!.url).toBe('/v1beta/models/test-flash:generateContent');
    expect(seen[0]!.key).toBe('test-key');
  });

  it('maps network errors to "unavailable"', async () => {
    const r = await geminiRequest(
      'text',
      { text: 'x' },
      { apiKey: 'k', apiBase: 'http://127.0.0.1:1/v1beta', sleep: async () => {} },
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('unavailable');
  });
});

describe('pnpm eval:photos', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'sumlife-eval-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const env = (extra: Record<string, string>) => ({
    ...process.env,
    EVAL_DIR: dir,
    EVAL_DELAY_MS: '0',
    GEMINI_MOCK: '',
    GEMINI_API_KEY: '',
    ...extra,
  });

  it('explains and exits 0 without a key', async () => {
    const { stdout } = await run('node', [script], { env: env({ GEMINI_MOCK: '1' }) });
    expect(stdout).toMatch(/kein GEMINI_API_KEY/);
  });

  it('explains and exits 0 without photos', async () => {
    const { stdout } = await run('node', [script], {
      env: env({ GEMINI_API_KEY: 'test-key', GEMINI_API_BASE: apiBase }),
    });
    expect(stdout).toMatch(/keine Fotos/);
  });

  it('runs all photos and writes eval/report.md with items, grams, kcal and latency', async () => {
    const photos = join(dir, 'photos');
    mkdirSync(photos, { recursive: true });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    writeFileSync(join(photos, 'a-fruehstueck.jpg'), jpeg);
    writeFileSync(join(photos, 'b-kaputt.jpg'), Buffer.from('not an image'));
    writeFileSync(
      join(photos, 'expected.json'),
      JSON.stringify({
        'a-fruehstueck.jpg': { kcal: 600, items: [{ name_de: 'Roggenbrot', grams: 100 }] },
      }),
    );
    seen.length = 0;
    const { stdout } = await run('node', [script], {
      env: env({ GEMINI_API_KEY: 'test-key', GEMINI_API_BASE: apiBase }),
    });
    expect(stdout).toMatch(/Bericht geschrieben/);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.body.contents[0]!.parts[1]!.inline_data!.data).toBe(jpeg.toString('base64'));
    const report = readFileSync(join(dir, 'report.md'), 'utf8');
    expect(report).toMatch(/# Gemini photo evaluation/);
    expect(report).toMatch(/\| a-fruehstueck\.jpg \| 5 \| /);
    expect(report).toMatch(/Roggenbrot \| 90 \| 259 \| 233 \| high \| 100 \|/);
    expect(report).toMatch(/b-kaputt\.jpg \| Fehler: kein unterstütztes Bildformat/);
    expect(report).toMatch(/Mean latency: \d+ ms/);
    expect(report).toMatch(/Mean absolute kcal deviation: \d+ %/);
  });
});
