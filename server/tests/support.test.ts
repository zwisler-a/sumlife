import { aiLabelResultSchema, aiFoodsResultSchema } from '@sumlife/shared';
import { describe, expect, it } from 'vitest';
import { gemini, loadFixtures, type HttpRequest } from './gemini-lib';

const dummyRequest = {} as HttpRequest;

describe('images', () => {
  it('sniffs supported formats from magic bytes', () => {
    expect(gemini.sniffImageMime([0xff, 0xd8, 0xff, 0xe0, 0, 0])).toBe('image/jpeg');
    expect(gemini.sniffImageMime([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])).toBe('image/png');
    const webp = [...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBPVP8 ')];
    expect(gemini.sniffImageMime(webp)).toBe('image/webp');
    const heic = [0, 0, 0, 0x18, ...Buffer.from('ftypheic'), 0, 0];
    expect(gemini.sniffImageMime(heic)).toBe('image/heic');
    const heif = [0, 0, 0, 0x18, ...Buffer.from('ftypmif1'), 0, 0];
    expect(gemini.sniffImageMime(heif)).toBe('image/heif');
    expect(gemini.sniffImageMime(Buffer.from('GIF89a........'))).toBe('');
    expect(gemini.sniffImageMime(Buffer.from('hello world'))).toBe('');
    expect(gemini.sniffImageMime([])).toBe('');
  });

  it('base64-encodes like Buffer for every padding case and large inputs', () => {
    for (let len = 0; len < 10; len++) {
      const bytes = Array.from({ length: len }, (_, i) => (i * 97 + 13) & 0xff);
      expect(gemini.base64Encode(bytes)).toBe(Buffer.from(bytes).toString('base64'));
    }
    const big = Buffer.alloc(100_001);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31) & 0xff;
    expect(gemini.base64Encode(big)).toBe(big.toString('base64'));
  });

  it('fingerprints deterministically', () => {
    const a = Buffer.from('a'.repeat(1000));
    expect(gemini.fingerprint(a)).toBe(gemini.fingerprint(Buffer.from('a'.repeat(1000))));
    expect(gemini.fingerprint(a)).not.toBe(gemini.fingerprint(Buffer.from('b'.repeat(1000))));
  });
});

describe('catalog matching', () => {
  const catalog = [
    { id: 'apfel', name_de: 'Apfel', owner: '' },
    { id: 'ei', name_de: 'Ei, gekocht', owner: '' },
    { id: 'eiersalat', name_de: 'Eiersalat mit Schinken', owner: '' },
    { id: 'roggenbrot', name_de: 'Roggenbrot', owner: '' },
    { id: 'vollkornbrot', name_de: 'Vollkornbrot', owner: '' },
    { id: 'haehnchen', name_de: 'Hähnchenbrust', owner: '' },
    { id: 'reis', name_de: 'Reis, gekocht', owner: '' },
    { id: 'nudeln', name_de: 'Nudeln, gekocht', owner: '' },
    { id: 'milch', name_de: 'Milch 1,5 %', owner: '' },
    { id: 'walnuss', name_de: 'Walnüsse', owner: '' },
    { id: 'kartoffel', name_de: 'Kartoffeln, gekocht', owner: '' },
  ];

  it('folds umlauts like foods.search_text', () => {
    expect(gemini.foldText('Hähnchenbrust Öl Süß')).toBe('haehnchenbrust oel suess');
    expect(gemini.tokenize('2 Scheiben Roggenbrot mit Butter')).toEqual(['roggenbrot', 'butter']);
  });

  it('matches identical, plural and preparation variants', () => {
    expect(gemini.pickBestMatch('Apfel', catalog)).toBe('apfel');
    expect(gemini.pickBestMatch('Äpfel', catalog)).toBe('apfel');
    expect(gemini.pickBestMatch('Ei, gekocht', catalog)).toBe('ei');
    expect(gemini.pickBestMatch('Hähnchenbrust, gebraten', catalog)).toBe('haehnchen');
    expect(gemini.pickBestMatch('Reis, gekocht', catalog)).toBe('reis');
    expect(gemini.pickBestMatch('Milch 1,5 %', catalog)).toBe('milch');
    expect(gemini.pickBestMatch('Walnüsse', catalog)).toBe('walnuss');
    expect(gemini.pickBestMatch('Walnuss', catalog)).toBe('walnuss');
    expect(gemini.pickBestMatch('Kartoffeln, gekocht', catalog)).toBe('kartoffel');
  });

  it('does not match unrelated foods or share only a preparation word', () => {
    expect(gemini.pickBestMatch('Spaghetti, gekocht', catalog)).toBeUndefined();
    expect(gemini.pickBestMatch('Pizza Margherita', catalog)).toBeUndefined();
    expect(gemini.pickBestMatch('Bratwurst, gebraten', catalog)).toBeUndefined();
    expect(gemini.pickBestMatch('', catalog)).toBeUndefined();
    expect(gemini.matchScore('Ei', 'Eiersalat mit Schinken')).toBeLessThan(0.6);
  });

  it('prefers the own custom food on equal names', () => {
    const list = [
      { id: 'catalog', name_de: 'Müsli', owner: '' },
      { id: 'own', name_de: 'Müsli', owner: 'user1' },
    ];
    expect(gemini.pickBestMatch('Müsli', list)).toBe('own');
  });

  it('builds folded candidate prefixes incl. umlaut-free and compound tails', () => {
    expect(gemini.candidatePrefixes('Äpfel')).toEqual(['aepfe', 'apfel']);
    expect(gemini.candidatePrefixes('Vollkornbrot, gebacken')).toEqual(['vollk', 'brot']);
    expect(gemini.candidatePrefixes('Ei')).toEqual([]);
  });
});

describe('mock fixtures', () => {
  const fixtures = loadFixtures();

  it('has at least 5 plate photos, 2 labels and 3 text inputs', () => {
    expect(fixtures.photo.length).toBeGreaterThanOrEqual(5);
    expect(fixtures.label.length).toBeGreaterThanOrEqual(2);
    expect(fixtures.text.length).toBeGreaterThanOrEqual(3);
    for (const f of fixtures.text) expect(f.input).toBeTruthy();
  });

  it('every fixture passes validation and the shared zod contract', () => {
    for (const f of [...fixtures.photo, ...fixtures.text]) {
      const r = gemini.validateFoodsResult(f.result);
      expect(r.ok, f.name).toBe(true);
      if (!r.ok) continue;
      expect(r.dropped, f.name).toEqual([]);
      expect(r.value.items.length, f.name).toBeGreaterThan(0);
      aiFoodsResultSchema.parse(r.value);
    }
    for (const f of fixtures.label) {
      const r = gemini.validateLabelResult(f.result);
      expect(r.ok, f.name).toBe(true);
      if (r.ok) aiLabelResultSchema.parse(r.value);
    }
  });

  it('picks text fixtures by content, photos by fingerprint, or by name', () => {
    expect(
      gemini.selectFixture('text', { text: '2 Eier und eine Scheibe Roggenbrot' }, fixtures)?.name,
    ).toBe('text-eier-roggenbrot');
    expect(gemini.selectFixture('text', { text: 'halbe Pizza' }, fixtures)?.name).toBe(
      'text-pizza-cola',
    );
    const unknown = gemini.selectFixture('text', { text: 'qqq zzz' }, fixtures);
    expect(fixtures.text).toContain(unknown);
    expect(gemini.selectFixture('photo', { fingerprint: 0 }, fixtures)).toBe(fixtures.photo[0]);
    expect(gemini.selectFixture('photo', { fingerprint: 1 }, fixtures)).toBe(fixtures.photo[1]);
    expect(
      gemini.selectFixture('label', { fingerprint: 7 }, fixtures, 'label-haferdrink')?.name,
    ).toBe('label-haferdrink');
    expect(
      gemini.selectFixture('label', { fingerprint: 0 }, { photo: [], text: [], label: [] }),
    ).toBeUndefined();
  });

  it('mock transport drives the real flow for every scenario', () => {
    const input = { text: '2 Eier' };
    const run = (scenario?: string) =>
      gemini.runGemini('text', input, {
        apiKey: '',
        send: gemini.createMockSend('text', input, fixtures, scenario),
        sleep: () => {},
        retryBaseMs: 0,
      });
    expect(run()).toMatchObject({ ok: true, attempts: 1 });
    expect(run('malformed_once')).toMatchObject({ ok: true, attempts: 2 });
    expect(run('rate_limit_once')).toMatchObject({ ok: true, attempts: 2 });
    expect(run('malformed')).toMatchObject({ ok: false, error: { code: 'invalid_output' } });
    expect(run('invalid')).toMatchObject({ ok: false, error: { code: 'invalid_output' } });
    expect(run('rate_limit')).toMatchObject({
      ok: false,
      attempts: 3,
      error: { code: 'rate_limited' },
    });
    expect(run('server_error')).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(run('blocked')).toMatchObject({ ok: false, error: { code: 'blocked' } });
    for (const s of gemini.MOCK_SCENARIOS) expect(run(s).attempts).toBeGreaterThan(0);
    const empty = gemini.createMockSend('text', input, { photo: [], label: [], text: [] });
    expect(empty(dummyRequest).statusCode).toBe(200);
  });

  it('groupFixtures ignores unrelated files and sorts by name', () => {
    const g = gemini.groupFixtures([
      { file: 'photo-b.json', data: { result: {} } },
      { file: 'photo-a.json', data: { result: {} } },
      { file: 'README.json', data: {} },
    ]);
    expect(g.photo.map((f) => f.name)).toEqual(['photo-a', 'photo-b']);
    expect(g.label).toEqual([]);
  });
});
