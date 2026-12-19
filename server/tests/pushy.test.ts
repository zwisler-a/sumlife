// Pushy reminder channel (lib/pushy.js, ADR pending-pushy-channel): topic validation and
// defaults, the request sent to Pushy, and the schedule run fanning out to Web Push and Pushy.
// The JSVM globals ($os, $http, $security, __hooks) are stubbed on globalThis, PocketBase's app
// and records are small fakes.
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

type Payload = { title: string; body: string; url: string; tag: string };
type Notification = Record<string, unknown>;
type PushyLib = {
  TOPIC_MAX: number;
  TOPIC_PATTERN: string;
  TIMEOUT_SECONDS: number;
  pushyUrl: (env?: string) => string;
  pushyConfig: () => { enabled: boolean; url: string };
  slugify: (v: unknown) => string;
  defaultTopic: (name: unknown, email: unknown) => string;
  isValidTopic: (t: unknown) => boolean;
  normalizeTopic: (t: unknown) => { value?: string; error?: string };
  appUrl: (app: unknown, path: string) => string;
  buildNotification: (topic: string, p: Payload, kind: string, base: string) => Notification;
  send: (url: string, n: Notification) => { ok: boolean; status: number; error?: string };
  userSettings: (user: FakeRecord) => Record<string, unknown>;
  validateSettings: (body: unknown, user: FakeRecord) => { value?: unknown; error?: string };
  saveSettings: (app: unknown, user: FakeRecord, value: unknown) => FakeRecord;
};
type Report = {
  enabled: boolean;
  subscriptions: number;
  sent: { subscription: string; key: string }[];
  failed: unknown[];
  pushy: {
    enabled: boolean;
    users: number;
    sent: { user: string; key: string }[];
    failed: { user: string; key: string; error: string }[];
  };
};
type PushLib = {
  runSchedule: (app: unknown, nowMs: number, owner?: string) => Report;
  sendTest: (app: unknown, userId: string, nowMs: number) => Record<string, unknown>;
};
type MessagesLib = { logReminder: (l: string, k: string) => Payload; testMessage: () => Payload };

const require = createRequire(import.meta.url);
const hooksDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../pb_hooks');
const pushy = require('../pb_hooks/lib/pushy.js') as PushyLib;
const push = require('../pb_hooks/lib/push.js') as PushLib;
const messages = require('../pb_hooks/lib/pushMessages.js') as MessagesLib;

type Globals = Record<string, unknown>;
const g = globalThis as Globals;
let env: Record<string, string> = {};
type Sent = { url: string; method: string; headers: Record<string, string>; body: unknown };
let sends: Sent[] = [];
/** Answer of the stubbed $http.send per request; throw to simulate a network error. */
let respond: (req: Sent) => { statusCode: number } = () => ({ statusCode: 200 });

beforeEach(() => {
  env = {};
  sends = [];
  respond = () => ({ statusCode: 200 });
  g.__hooks = hooksDir;
  g.$os = { getenv: (k: string) => env[k] ?? '' };
  g.$security = {
    randomStringWithAlphabet: (n: number, alphabet: string) =>
      Array.from(crypto.randomBytes(n), (b) => alphabet[b % alphabet.length]).join(''),
  };
  g.$http = {
    send: (req: Sent & { timeout: number }) => {
      const body =
        typeof req.body === 'string' ? (JSON.parse(req.body) as unknown) : '<binary web push>';
      const entry = { url: req.url, method: req.method, headers: req.headers, body };
      sends.push(entry);
      if (req.url.includes('/api/admin/notify')) {
        expect(req.timeout).toBe(pushy.TIMEOUT_SECONDS);
      }
      return respond(entry);
    },
  };
});

afterEach(() => {
  for (const k of ['__hooks', '$os', '$security', '$http']) delete g[k];
});

// ---------------------------------------------------------------- fakes

/** Like a PocketBase record: hidden fields are left out of its JSON form. */
class FakeRecord {
  constructor(
    public collection: string,
    public id: string,
    public data: Record<string, unknown>,
    private hidden: string[] = [],
  ) {}
  getString(k: string): string {
    const v = this.data[k];
    if (v === undefined || v === null) return '';
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
  getBool(k: string): boolean {
    return this.data[k] === true;
  }
  getFloat(k: string): number {
    return Number(this.data[k]) || 0;
  }
  set(k: string, v: unknown) {
    this.data[k] = v;
  }
  toJSON() {
    const out: Record<string, unknown> = { id: this.id };
    for (const [k, v] of Object.entries(this.data)) if (!this.hidden.includes(k)) out[k] = v;
    return out;
  }
}

const HIDDEN = ['pushy_enabled', 'pushy_topic', 'pushy_tz', 'pushy_last_sent'];

function user(id: string, data: Record<string, unknown>) {
  return new FakeRecord('users', id, { name: '', email: `${id}@example.com`, ...data }, HIDDEN);
}

function fakeApp(records: FakeRecord[], appURL = '') {
  const warnings: unknown[][] = [];
  const app = {
    warnings,
    records,
    settings: () => ({ meta: { appURL } }),
    logger: () => ({ warn: (...a: unknown[]) => warnings.push(a), info: () => {} }),
    runInTransaction: (fn: (tx: unknown) => void) => fn(app),
    save: () => {},
    delete: (r: FakeRecord) => records.splice(records.indexOf(r), 1),
    findRecordById: (collection: string, id: string) => {
      const r = records.find((x) => x.collection === collection && x.id === id);
      if (!r) throw new Error('not found');
      return r;
    },
    findRecordsByFilter: (
      collection: string,
      filter: string,
      _sort: string,
      _limit: number,
      offset: number,
      params: Record<string, unknown>,
    ) => {
      if (offset > 0) return [];
      const of = records.filter((r) => r.collection === collection);
      if (collection === 'users') {
        expect(filter).toContain('pushy_enabled = true');
        return of.filter(
          (r) =>
            r.data.pushy_enabled === true &&
            r.data.pushy_topic !== '' &&
            (!params.o || r.id === params.o),
        );
      }
      if (collection === 'reminders') {
        return of.filter(
          (r) => r.data.owner === params.o && r.data.enabled === true && !r.data.deleted,
        );
      }
      if (collection === 'push_subscriptions') {
        return of.filter((r) => !params.o || r.data.owner === params.o);
      }
      return [];
    },
  };
  return app;
}

function webPushSub(id: string, owner: string) {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return new FakeRecord('push_subscriptions', id, {
    owner,
    endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
    keys: {
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: crypto.randomBytes(16).toString('base64url'),
    },
    tz: 'Europe/Berlin',
    last_sent: {},
  });
}

function reminder(id: string, owner: string, localTime: string, label = '') {
  return new FakeRecord('reminders', id, {
    owner,
    local_time: localTime,
    label,
    enabled: true,
    deleted: false,
  });
}

function setVapid() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  env.VAPID_PUBLIC_KEY = ecdh.getPublicKey().toString('base64url');
  env.VAPID_PRIVATE_KEY = ecdh.getPrivateKey().toString('base64url');
}

// Thursday 17 Dec 2026, 12:00 in Berlin (11:00 UTC) — not the Monday summary slot.
const NOW = Date.parse('2026-12-17T11:00:00Z');
const PUSHY = 'http://pushy:3000';
const notifies = () => sends.filter((s) => s.url === `${PUSHY}/api/admin/notify`);
const webPushes = () => sends.filter((s) => s.url.startsWith('https://fcm.googleapis.com/'));

// ---------------------------------------------------------------- topics

describe('Pushy topics', () => {
  it('derives a safe default topic from the name, else the e-mail local part', () => {
    expect(pushy.defaultTopic('Änna Müller', 'a@example.com')).toBe('/sumlife/aenna-mueller');
    expect(pushy.defaultTopic('  Groß  ', '')).toBe('/sumlife/gross');
    expect(pushy.defaultTopic('', 'Max.Power+tag@example.com')).toBe('/sumlife/max-power-tag');
    expect(pushy.defaultTopic('***', '@example.com')).toBe('/sumlife/user');
    expect(pushy.defaultTopic(undefined, undefined)).toBe('/sumlife/user');
    const long = pushy.defaultTopic('a'.repeat(30) + ' ' + 'b'.repeat(30), '');
    expect(long.length).toBeLessThanOrEqual('/sumlife/'.length + 40);
    expect(long).not.toMatch(/-$/);
    for (const t of ['/sumlife/aenna-mueller', long, '/sumlife/user']) {
      expect(pushy.isValidTopic(t), t).toBe(true);
    }
  });

  it('accepts topics with a leading slash and a safe charset, up to 255 characters', () => {
    for (const t of ['/a', '/sumlife/anna', '/x/y.z_1-2', '/A/B', `/${'a'.repeat(254)}`]) {
      expect(pushy.normalizeTopic(t), t).toEqual({ value: t });
    }
    expect(pushy.normalizeTopic('  /sumlife/anna  ')).toEqual({ value: '/sumlife/anna' });
  });

  it('rejects anything else', () => {
    const bad = [
      '',
      'sumlife/anna', // no leading slash
      '/',
      '//a',
      '/a/',
      '/a//b',
      '/a b',
      '/a*', // Pushy wildcard
      '/*',
      '/ä',
      '/a?b',
      '/a\nb',
      `/${'a'.repeat(255)}`, // 256 characters
      42,
      null,
    ];
    for (const t of bad) {
      expect(pushy.normalizeTopic(t), String(t)).toEqual({ error: 'invalid_topic' });
    }
  });

  it('the migration stores topics with the same pattern and length', () => {
    const migration = readFileSync(
      path.join(hooksDir, '../pb_migrations/1797200000_pushy.js'),
      'utf8',
    );
    expect(migration).toContain(`const TOPIC_PATTERN = '${pushy.TOPIC_PATTERN}'`);
    expect(migration).toContain('max: 255');
    expect(pushy.TOPIC_MAX).toBe(255);
  });

  it('settings: empty topic means the default; enabling needs PUSHY_URL', () => {
    const u = user('u1', { name: 'Anna' });
    expect(pushy.validateSettings({ enabled: true, topic: '' }, u)).toEqual({
      error: 'not_configured',
    });
    env.PUSHY_URL = PUSHY;
    expect(pushy.validateSettings({ enabled: true, topic: '', tz: 'Europe/Berlin' }, u)).toEqual({
      value: { enabled: true, topic: '/sumlife/anna', tz: 'Europe/Berlin' },
    });
    expect(pushy.validateSettings({ enabled: true, topic: '/a*' }, u)).toEqual({
      error: 'invalid_topic',
    });
    expect(pushy.validateSettings({ enabled: true, tz: 'Mars/Olympus' }, u)).toEqual({
      error: 'invalid_tz',
    });
    // switching off works without the server switch, too
    delete env.PUSHY_URL;
    expect(pushy.validateSettings({ enabled: false }, u).value).toMatchObject({ enabled: false });
  });

  it('stores settings and starts a fresh last_sent when the topic changes', () => {
    env.PUSHY_URL = PUSHY;
    const u = user('u1', {
      name: 'Anna',
      pushy_topic: '/old',
      pushy_last_sent: { 'reminder:r1': '2026-12-17' },
    });
    const app = fakeApp([u]);
    pushy.saveSettings(app, u, { enabled: true, topic: '/old', tz: 'Europe/Berlin' });
    expect(u.data.pushy_last_sent).toEqual({ 'reminder:r1': '2026-12-17' });
    pushy.saveSettings(app, u, { enabled: true, topic: '/new', tz: '' });
    expect(u.data).toMatchObject({
      pushy_enabled: true,
      pushy_topic: '/new',
      pushy_tz: 'Europe/Berlin',
      pushy_last_sent: {},
    });
    expect(pushy.userSettings(u)).toEqual({
      available: true,
      enabled: true,
      topic: '/new',
      default_topic: '/sumlife/anna',
      tz: 'Europe/Berlin',
    });
  });
});

// ---------------------------------------------------------------- delivery request

describe('Pushy delivery', () => {
  it('is switched on by PUSHY_URL; plain http is allowed for the admin-set URL', () => {
    expect(pushy.pushyConfig()).toEqual({ enabled: false, url: '' });
    env.PUSHY_URL = ' http://pushy:3000/ ';
    expect(pushy.pushyConfig()).toEqual({ enabled: true, url: 'http://pushy:3000' });
    expect(pushy.pushyUrl('https://push.example/base/')).toBe('https://push.example/base');
    for (const bad of ['ftp://pushy', 'pushy:3000', 'http://user:pw@pushy:3000', 'http://']) {
      expect(pushy.pushyUrl(bad), bad).toBe('');
    }
  });

  it('builds the notify request: topic, texts, tag per reminder, priority, symbol, colour', () => {
    const payload = messages.logReminder('Kaffee', 'r1');
    expect(pushy.buildNotification('/sumlife/anna', payload, 'reminder', '')).toEqual({
      topic: '/sumlife/anna',
      title: 'Kaffee',
      body: 'Tippe hier, um dein Essen zu erfassen.',
      tag: 'sumlife-reminder-r1',
      ttl: 7200,
      priority: 'default',
      symbol: 'alarm',
      color: '#15803d',
    });
    const withUrl = pushy.buildNotification('/t', payload, 'reminder', 'https://sumlife.example/');
    expect(withUrl.url).toBe('https://sumlife.example/');
    const test = pushy.buildNotification('/t', messages.testMessage(), 'test', 'https://s.example');
    expect(test).toMatchObject({
      tag: 'sumlife-test',
      symbol: 'check',
      url: 'https://s.example/einstellungen/erinnerungen',
    });
    // Pushy only accepts https links
    expect(
      pushy.buildNotification('/t', payload, 'reminder', 'http://sumlife.lan'),
    ).not.toHaveProperty('url');
  });

  it('links to the app only when PocketBase’s application URL is https', () => {
    expect(pushy.appUrl(fakeApp([], 'https://sumlife.example/'), '/')).toBe(
      'https://sumlife.example/',
    );
    expect(pushy.appUrl(fakeApp([], 'http://localhost:8090'), '/')).toBe('');
    expect(pushy.appUrl(fakeApp([], ''), '/')).toBe('');
  });

  it('POSTs JSON to {PUSHY_URL}/api/admin/notify without auth, with a short timeout', () => {
    const n = pushy.buildNotification('/t', messages.testMessage(), 'test', '');
    expect(pushy.send(PUSHY, n)).toEqual({ ok: true, status: 200 });
    expect(sends).toEqual([
      {
        url: `${PUSHY}/api/admin/notify`,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: n,
      },
    ]);
    expect(pushy.TIMEOUT_SECONDS).toBeLessThanOrEqual(10);
  });

  it('reports failures instead of throwing', () => {
    respond = () => ({ statusCode: 500 });
    expect(pushy.send(PUSHY, { topic: '/t' })).toEqual({
      ok: false,
      status: 500,
      error: 'status 500',
    });
    respond = () => {
      throw new Error('dial tcp: connection refused\nmore');
    };
    expect(pushy.send(PUSHY, { topic: '/t' })).toEqual({
      ok: false,
      status: 0,
      error: 'send: Error: dial tcp: connection refused',
    });
  });
});

// ---------------------------------------------------------------- schedule fan-out

describe('schedule run fans out to Web Push and Pushy', () => {
  it('sends a due reminder to both channels, once per local day', () => {
    setVapid();
    env.PUSHY_URL = PUSHY;
    const anna = user('anna', {
      pushy_enabled: true,
      pushy_topic: '/sumlife/anna',
      pushy_tz: 'Europe/Berlin',
      pushy_last_sent: {},
    });
    const app = fakeApp([
      anna,
      webPushSub('s1', 'anna'),
      reminder('r1', 'anna', '12:00', 'Mittag'),
      reminder('r2', 'anna', '18:00'),
    ]);
    const report = push.runSchedule(app, NOW);
    expect(report.enabled).toBe(true);
    expect(report.sent).toEqual([{ subscription: 's1', key: 'reminder:r1' }]);
    expect(report.pushy).toEqual({
      enabled: true,
      users: 1,
      sent: [{ user: 'anna', key: 'reminder:r1' }],
      failed: [],
    });
    expect(webPushes()).toHaveLength(1);
    expect(notifies().map((s) => s.body)).toEqual([
      expect.objectContaining({
        topic: '/sumlife/anna',
        title: 'Mittag',
        tag: 'sumlife-reminder-r1',
      }),
    ]);
    expect(anna.data.pushy_last_sent).toEqual({ 'reminder:r1': '2026-12-17' });

    // the hidden last_sent field is honoured: a second run in the same minute sends nothing
    sends = [];
    const again = push.runSchedule(app, NOW + 60_000);
    expect(again.sent).toEqual([]);
    expect(again.pushy.sent).toEqual([]);
    expect(sends).toEqual([]);
  });

  it('works with Pushy only (no VAPID keys) and in the user’s stored time zone', () => {
    env.PUSHY_URL = PUSHY;
    const app = fakeApp(
      [
        user('ny', {
          pushy_enabled: true,
          pushy_topic: '/sumlife/ny',
          pushy_tz: 'America/New_York',
        }),
        user('off', { pushy_enabled: false, pushy_topic: '/sumlife/off' }),
        reminder('r1', 'ny', '06:00'), // 11:00 UTC = 06:00 in New York
        reminder('r2', 'off', '12:00'),
      ],
      'https://sumlife.example',
    );
    const report = push.runSchedule(app, NOW);
    expect(report.enabled).toBe(false);
    expect(report.subscriptions).toBe(0);
    expect(report.pushy.sent).toEqual([{ user: 'ny', key: 'reminder:r1' }]);
    expect(notifies().map((s) => s.body)).toEqual([
      expect.objectContaining({ topic: '/sumlife/ny', url: 'https://sumlife.example/' }),
    ]);
  });

  it('without PUSHY_URL nothing goes to Pushy, even for opted-in users', () => {
    setVapid();
    const app = fakeApp([
      user('anna', { pushy_enabled: true, pushy_topic: '/sumlife/anna', pushy_tz: 'UTC' }),
      reminder('r1', 'anna', '11:00'),
    ]);
    const report = push.runSchedule(app, NOW);
    expect(report.pushy).toEqual({ enabled: false, users: 0, sent: [], failed: [] });
    expect(notifies()).toEqual([]);
  });

  it('a failing user is logged and retried later; other users still get theirs', () => {
    env.PUSHY_URL = PUSHY;
    const bad = user('bad', { pushy_enabled: true, pushy_topic: '/fail', pushy_tz: 'UTC' });
    const good = user('good', { pushy_enabled: true, pushy_topic: '/ok', pushy_tz: 'UTC' });
    const app = fakeApp([
      bad,
      good,
      reminder('r1', 'bad', '11:00'),
      reminder('r2', 'good', '11:00'),
    ]);
    respond = (req) =>
      (req.body as Notification).topic === '/fail' ? { statusCode: 502 } : { statusCode: 200 };
    const report = push.runSchedule(app, NOW);
    expect(report.pushy.sent).toEqual([{ user: 'good', key: 'reminder:r2' }]);
    expect(report.pushy.failed).toEqual([{ user: 'bad', key: 'reminder:r1', error: 'status 502' }]);
    expect(app.warnings).toEqual([['Pushy failed', 'user', 'bad', 'error', 'status 502']]);
    // 5xx → released, so the next run retries; the good user is not sent twice
    expect(bad.data.pushy_last_sent).toEqual({});
    respond = () => ({ statusCode: 200 });
    sends = [];
    const retry = push.runSchedule(app, NOW + 60_000);
    expect(retry.pushy.sent).toEqual([{ user: 'bad', key: 'reminder:r1' }]);
  });

  it('a client error (4xx) is not retried', () => {
    env.PUSHY_URL = PUSHY;
    const u = user('u', { pushy_enabled: true, pushy_topic: '/t', pushy_tz: 'UTC' });
    const app = fakeApp([u, reminder('r1', 'u', '11:00')]);
    respond = () => ({ statusCode: 400 });
    push.runSchedule(app, NOW);
    expect(u.data.pushy_last_sent).toEqual({ 'reminder:r1': '2026-12-17' });
  });

  it('when Pushy is unreachable the rest of the run skips it; Web Push is unaffected', () => {
    setVapid();
    env.PUSHY_URL = PUSHY;
    const a = user('a', { pushy_enabled: true, pushy_topic: '/a', pushy_tz: 'UTC' });
    const b = user('b', { pushy_enabled: true, pushy_topic: '/b', pushy_tz: 'UTC' });
    const app = fakeApp([
      a,
      b,
      webPushSub('s1', 'b'),
      reminder('r1', 'a', '11:00'),
      reminder('r2', 'a', '11:00'),
      reminder('r3', 'b', '11:00'),
    ]);
    respond = (req) => {
      if (req.url.startsWith(PUSHY)) throw new Error('i/o timeout');
      return { statusCode: 201 };
    };
    const report = push.runSchedule(app, NOW);
    expect(report.sent).toEqual([{ subscription: 's1', key: 'reminder:r3' }]);
    expect(report.pushy.sent).toEqual([]);
    expect(report.pushy.failed).toHaveLength(1);
    expect(notifies()).toHaveLength(1); // one attempt, then the run stops trying
    expect(a.data.pushy_last_sent).toEqual({}); // released for the next run
    expect(b.data.pushy_last_sent ?? {}).toEqual({});
  });
});

describe('test message', () => {
  it('goes to Web Push subscriptions and the Pushy topic when enabled', () => {
    setVapid();
    env.PUSHY_URL = PUSHY;
    const app = fakeApp([
      user('anna', { pushy_enabled: true, pushy_topic: '/sumlife/anna' }),
      webPushSub('s1', 'anna'),
    ]);
    expect(push.sendTest(app, 'anna', NOW)).toEqual({ sent: 2, failed: 0, pushy: 'sent' });
    expect(notifies()[0]!.body).toMatchObject({ topic: '/sumlife/anna', tag: 'sumlife-test' });
  });

  it('works with Pushy only, reports Pushy failures and the off state', () => {
    env.PUSHY_URL = PUSHY;
    const anna = user('anna', { pushy_enabled: true, pushy_topic: '/sumlife/anna' });
    const app = fakeApp([anna]);
    respond = () => ({ statusCode: 503 });
    expect(push.sendTest(app, 'anna', NOW)).toEqual({ sent: 0, failed: 1, pushy: 'failed' });
    anna.data.pushy_enabled = false;
    expect(push.sendTest(app, 'anna', NOW)).toEqual({ sent: 0, failed: 0, pushy: 'off' });
  });

  it('without VAPID keys and PUSHY_URL there is no channel', () => {
    expect(push.sendTest(fakeApp([user('anna', {})]), 'anna', NOW)).toEqual({
      error: 'no_channel',
    });
  });
});
