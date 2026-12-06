// Unit tests for server/pb_hooks/lib/share.js and lib/recipeImport.js (T16).
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { shareReportSchema } from '@sumlife/shared';

type Row = Record<string, unknown>;
type ShareLib = {
  validateCreate: (
    body: unknown,
  ) =>
    | { ok: true; value: { from_date: string; to_date: string; days_valid: number; tz: string } }
    | { ok: false; code: string; field: string };
  expiresAt: (now: number, days: number) => string;
  isExpired: (expires: string, now: number) => boolean;
  shareUrl: (origin: string, token: string) => string;
  dayTypeFor: (date: string, profile: Row | null, workoutDates: Record<string, boolean>) => string;
  buildReport: (input: Row) => Row & {
    days: { date: string; day_type: string; nutrients: Row; target: Row | null; entries: Row[] }[];
    weights: Row[];
    targets: Row[];
  };
  activityBonusKcal: (activeKcal: unknown, adjust: unknown) => number;
  activityByDate: (days: Row[], preferred?: string) => Record<string, Row>;
  dayTargetsKcal: (input: Row) => Record<string, number | null>;
  averageTargetKcal: (dates: string[], byDate: Record<string, number | null>) => number;
  TOKEN_LENGTH: number;
  TOKEN_ALPHABET: string;
};
type ImportLib = {
  checkUrl: (url: unknown, allowPrivate: boolean) => { ok: boolean; code?: string; url?: string };
  cleanText: (v: unknown) => string;
  extractJsonLd: (html: string) => unknown[];
  parseYield: (v: unknown) => number;
  recipeFromHtml: (html: string, url: string) => Row | null;
};

const require = createRequire(import.meta.url);
const share = require('../pb_hooks/lib/share.js') as ShareLib;
const recipeImport = require('../pb_hooks/lib/recipeImport.js') as ImportLib;

const utcDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

describe('share links', () => {
  it('validates create requests', () => {
    expect(
      share.validateCreate({ from_date: '2026-03-01', to_date: '2026-03-07', days_valid: 7 }),
    ).toEqual({
      ok: true,
      value: { from_date: '2026-03-01', to_date: '2026-03-07', days_valid: 7, tz: '' },
    });
    const bad = [
      { from_date: '2026-03-08', to_date: '2026-03-07', days_valid: 7 },
      { from_date: '2026-02-30', to_date: '2026-03-07', days_valid: 7 },
      { from_date: '2025-01-01', to_date: '2026-03-07', days_valid: 7 },
      { from_date: '2026-03-01', to_date: '2026-03-07', days_valid: 0 },
      { from_date: '2026-03-01', to_date: '2026-03-07', days_valid: 366 },
      { from_date: '2026-03-01', to_date: '2026-03-07', days_valid: 1.5 },
      null,
    ];
    expect(bad.map((b) => share.validateCreate(b)).map((r) => (r.ok ? 'ok' : r.code))).toEqual([
      'invalid_range',
      'invalid_range',
      'invalid_range',
      'invalid_validity',
      'invalid_validity',
      'invalid_validity',
      'invalid_range',
    ]);
  });

  it('computes expiry, URL and token parameters', () => {
    const now = Date.UTC(2026, 2, 1, 12);
    const exp = share.expiresAt(now, 7);
    expect(exp).toBe('2026-03-08 12:00:00.000Z');
    expect(share.isExpired(exp, now)).toBe(false);
    expect(share.isExpired(exp, Date.UTC(2026, 2, 8, 12))).toBe(true);
    expect(share.isExpired('', now)).toBe(true);
    expect(share.shareUrl('https://x.example/', 'abc')).toBe('https://x.example/share/abc');
    expect(share.TOKEN_LENGTH).toBeGreaterThanOrEqual(32);
    expect(share.TOKEN_ALPHABET).toMatch(/^[A-Za-z0-9]+$/);
  });

  it('builds a report with daily totals, day-type targets, weights and target versions', () => {
    const n = (kcal: number, protein_g = 0) => ({
      kcal,
      kj: kcal * 4.184,
      protein_g,
      carbs_g: 1,
      sugar_g: 0,
      fat_g: 2,
      sat_fat_g: 0,
      fibre_g: 3,
      salt_g: 0.1,
    });
    const t = (valid_from: string, kcal: number, day_type = 'all', extra: Row = {}) => ({
      valid_from,
      kcal,
      day_type,
      protein_g: 100,
      carbs_g: 200,
      fat_g: 60,
      fibre_g: 30,
      modified_at: 1,
      deleted: false,
      ...extra,
    });
    const report = share.buildReport({
      link: { from_date: '2026-03-01', to_date: '2026-03-03', expires_at: '2026-03-10 00:00:00Z' },
      ownerName: 'Anna',
      entries: [
        {
          date: '2026-03-01',
          name: 'Reis',
          quantity: 150,
          unit: 'g',
          grams: 150,
          logged_at: Date.UTC(2026, 2, 1, 12, 30),
          nutrients: n(200, 4),
        },
        {
          date: '2026-03-01',
          name: 'Ei',
          quantity: 1,
          unit: 'piece',
          grams: 60,
          logged_at: Date.UTC(2026, 2, 1, 7, 5),
          nutrients: n(90, 7),
        },
        { date: '2026-03-02', name: 'Gelöscht', nutrients: n(999), deleted: true },
        { date: '2026-02-28', name: 'Vorher', nutrients: n(500) },
      ],
      weights: [
        { measured_at: Date.UTC(2026, 2, 2, 7), weight_kg: 80.2, body_fat_pct: 20 },
        { measured_at: Date.UTC(2026, 2, 1, 7), weight_kg: 80.5, body_fat_pct: 0 },
        { measured_at: Date.UTC(2026, 2, 5, 7), weight_kg: 79, body_fat_pct: 0 },
      ],
      targets: [
        t('2026-01-01', 2000),
        t('2026-02-01', 1900),
        t('2026-03-02', 2100),
        t('2026-01-01', 2500, 'training'),
        t('2026-01-01', 1700, 'rest', { deleted: true }),
      ],
      workouts: [{ start: Date.UTC(2026, 2, 3, 17), deleted: false }],
      profile: { training_days: true, day_type_overrides: { '2026-03-01': 'training' } },
      now: Date.UTC(2026, 2, 4),
      localDate: utcDate,
      localTime: (ms: number) => new Date(ms).toISOString().slice(11, 16),
    });
    expect(() => shareReportSchema.parse(report)).not.toThrow();
    expect(report.owner_name).toBe('Anna');
    expect(report.days.map((d) => [d.date, d.day_type, d.nutrients.kcal, d.target?.kcal])).toEqual([
      ['2026-03-01', 'training', 290, 2500], // override
      ['2026-03-02', 'rest', 0, 2100], // no rest target → general one
      ['2026-03-03', 'training', 0, 2500], // workout
    ]);
    expect(report.days[0]!.nutrients).toMatchObject({ protein_g: 11, fibre_g: 6, salt_g: 0.2 });
    expect(report.days[0]!.entries.map((e) => [e.time, e.name])).toEqual([
      ['07:05', 'Ei'],
      ['12:30', 'Reis'],
    ]);
    expect(report.weights.map((w) => w.weight_kg)).toEqual([80.5, 80.2]);
    expect(report.targets.map((x) => [x.valid_from, x.day_type, x.kcal])).toEqual([
      ['2026-01-01', 'training', 2500],
      ['2026-02-01', 'all', 1900],
      ['2026-03-02', 'all', 2100],
    ]);
  });

  it('uses the general target and day type "all" when training days are off', () => {
    expect(share.dayTypeFor('2026-03-01', null, {})).toBe('all');
    expect(share.dayTypeFor('2026-03-01', { training_days: false }, { '2026-03-01': true })).toBe(
      'all',
    );
    expect(share.dayTypeFor('2026-03-01', { training_days: true }, {})).toBe('rest');
  });
});

describe('per-day targets for the weekly push (INT-4, NUT-9)', () => {
  const t = (valid_from: string, kcal: number, day_type = 'all', extra: Row = {}) => ({
    valid_from,
    kcal,
    day_type,
    deleted: false,
    modified_at: 1,
    ...extra,
  });
  const targets = [
    t('2026-01-01', 2000),
    t('2026-03-05', 1800), // general target changes on Thursday
    t('2026-01-01', 2600, 'training'),
    t('2026-01-01', 1700, 'rest'),
    t('2026-01-01', 9999, 'all', { deleted: true, modified_at: 5 }),
  ];
  const dates = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06'];

  it('activity bonus and source choice match @sumlife/shared', () => {
    expect(share.activityBonusKcal(333, 'half')).toBe(167);
    expect(share.activityBonusKcal(333, 'full')).toBe(333);
    expect(share.activityBonusKcal(333, '')).toBe(0);
    expect(share.activityBonusKcal(-5, 'full')).toBe(0);
    const days = [
      { date: 'd', source: 'manual', active_kcal: 1, modified_at: 9 },
      { date: 'd', source: 'health_connect', active_kcal: 2, modified_at: 1 },
      { date: 'd', source: 'health_connect', active_kcal: 3, modified_at: 2 },
      { date: 'd', source: 'garmin', active_kcal: 4, modified_at: 99, deleted: true },
    ];
    expect(share.activityByDate(days)['d']!.active_kcal).toBe(1);
    expect(share.activityByDate(days, 'health_connect')['d']!.active_kcal).toBe(3);
  });

  it('uses the version valid on each day, the general target when training days are off', () => {
    const byDate = share.dayTargetsKcal({ dates, targets, profile: null, workoutDates: {} });
    expect(dates.map((d) => byDate[d])).toEqual([2000, 2000, 2000, 1800, 1800]);
    expect(share.averageTargetKcal(dates, byDate)).toBe(1920);
  });

  it('uses training/rest targets and adds the activity bonus like Heute', () => {
    const byDate = share.dayTargetsKcal({
      dates,
      targets,
      profile: {
        training_days: true,
        day_type_overrides: { '2026-03-04': 'training' },
        activity_adjust: 'half',
        sources: { activity: 'health_connect' },
      },
      workoutDates: { '2026-03-02': true },
      activityDays: [
        { date: '2026-03-02', source: 'health_connect', active_kcal: 600, modified_at: 1 },
        { date: '2026-03-02', source: 'manual', active_kcal: 2000, modified_at: 2 },
        { date: '2026-03-05', source: 'health_connect', active_kcal: 201, modified_at: 1 },
      ],
    });
    // Mon training (workout) + 300, Tue rest, Wed training (override), Thu rest + 101, Fri rest
    expect(dates.map((d) => byDate[d])).toEqual([2900, 1700, 2600, 1801, 1700]);
    expect(share.averageTargetKcal(['2026-03-02', '2026-03-03'], byDate)).toBe(2300);
  });

  it('days without any target are left out of the average', () => {
    const byDate = share.dayTargetsKcal({
      dates: ['2025-12-31', '2026-01-01'],
      targets,
      profile: { activity_adjust: 'full' },
      activityDays: [{ date: '2025-12-31', active_kcal: 500, source: 'manual' }],
    });
    expect(byDate).toEqual({ '2025-12-31': null, '2026-01-01': 2000 });
    expect(share.averageTargetKcal(['2025-12-31', '2026-01-01'], byDate)).toBe(2000);
    expect(share.averageTargetKcal(['2025-12-31'], byDate)).toBe(0);
  });
});

describe('recipe import', () => {
  it('accepts http(s) URLs and blocks local hosts unless allowed', () => {
    expect(recipeImport.checkUrl('https://www.chefkoch.de/rezepte/1', false)).toMatchObject({
      ok: true,
    });
    const codes = [
      'ftp://example.com/x',
      'kein link',
      'http://localhost:8090/x',
      'http://127.0.0.1/x',
      'http://192.168.1.10/x',
      'http://10.0.0.1/',
      'http://172.20.0.1/',
      'http://169.254.169.254/latest',
      'http://[::1]/',
      'http://nas/',
      'http://drucker.local/',
    ].map((u) => recipeImport.checkUrl(u, false).code);
    expect(codes).toEqual([
      'invalid_url',
      'invalid_url',
      'blocked_url',
      'blocked_url',
      'blocked_url',
      'blocked_url',
      'blocked_url',
      'blocked_url',
      'blocked_url',
      'blocked_url',
      'blocked_url',
    ]);
    expect(recipeImport.checkUrl('http://127.0.0.1:9000/r.html', true).ok).toBe(true);
    expect(recipeImport.checkUrl('http://172.32.0.1/', false).ok).toBe(true);
  });

  it('cleans text and parses yields', () => {
    expect(recipeImport.cleanText(' <b>K&auml;se</b>&nbsp;&amp; Brot &#8211; x ')).toBe(
      'Käse & Brot – x',
    );
    expect(recipeImport.parseYield(4)).toBe(4);
    expect(recipeImport.parseYield('4 Portionen')).toBe(4);
    expect(recipeImport.parseYield(['6', '6 servings'])).toBe(6);
    expect(recipeImport.parseYield('eine Form')).toBe(1);
    expect(recipeImport.parseYield(undefined)).toBe(1);
    expect(recipeImport.parseYield(500)).toBe(100);
  });

  it('finds a Recipe in @graph, arrays and type lists and maps it', () => {
    const graph = {
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebPage', name: 'Seite' },
        {
          '@type': ['Recipe', 'NewsArticle'],
          name: 'Pfannkuchen &amp; Sirup',
          recipeYield: ['4', '4 Portionen'],
          recipeIngredient: ['200 g Mehl', ' 3 Eier ', '', '500 ml Milch'],
          image: [{ '@type': 'ImageObject', url: 'https://img.example/p.jpg' }],
        },
      ],
    };
    const html = `<html><head>
      <script type="application/ld+json">{ broken json </script>
      <script type='application/ld+json'>${JSON.stringify({ '@type': 'Organization' })}</script>
      <script type="application/ld+json">
        ${JSON.stringify(graph)}
      </script></head><body></body></html>`;
    expect(recipeImport.extractJsonLd(html)).toHaveLength(2);
    expect(recipeImport.recipeFromHtml(html, 'https://r.example/p')).toEqual({
      name: 'Pfannkuchen & Sirup',
      yield_servings: 4,
      ingredients: ['200 g Mehl', '3 Eier', '500 ml Milch'],
      source_url: 'https://r.example/p',
      image_url: 'https://img.example/p.jpg',
    });
    const list = `<script type="application/ld+json">[{"@type":"BreadcrumbList"},{"@type":"http://schema.org/Recipe","name":"Suppe","recipeYield":2,"recipeIngredient":["1 l Brühe"]}]</script>`;
    expect(recipeImport.recipeFromHtml(list, 'u')).toMatchObject({
      name: 'Suppe',
      yield_servings: 2,
      ingredients: ['1 l Brühe'],
      image_url: '',
    });
    expect(recipeImport.recipeFromHtml('<html>kein Rezept</html>', 'u')).toBeNull();
  });
});
