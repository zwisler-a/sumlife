// SSRF protection of Web Push (lib/push.js, ADR-0043): subscription endpoints must point at a
// known browser push service, and stored subscriptions with any other host are never contacted.
// The JSVM globals ($os, $http, $security, __hooks) are stubbed on globalThis.
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

type Sub = { endpoint: string; keys: { p256dh: string; auth: string }; tz?: string };
type PushLib = {
  isAllowedEndpoint: (endpoint: unknown, testMode: boolean) => boolean;
  validateSubscription: (body: unknown) => { value?: Sub; error?: string };
  sendToSubscription: (
    app: unknown,
    record: unknown,
    payload: unknown,
    vapid: unknown,
    nowMs: number,
  ) => { ok: boolean; status: number; gone: boolean; error?: string };
  vapidConfig: () => { enabled: boolean };
};

const require = createRequire(import.meta.url);
const hooksDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../pb_hooks');
const push = require('../pb_hooks/lib/push.js') as PushLib;

const ALLOWED = [
  'https://fcm.googleapis.com/fcm/send/abc:APA91b',
  'https://fcm.googleapis.com:443/wp/abc',
  'https://updates.push.services.mozilla.com/wpush/v2/gAAAA',
  'https://wns2-par02p.notify.windows.com/w/?token=BQYAAA%3d',
  'https://web.push.apple.com/QGuQyavXutnMH',
  'https://FCM.GoogleAPIs.com/fcm/send/x',
];

const BLOCKED = [
  'https://10.0.0.5/push',
  'https://127.0.0.1/push',
  'https://127.0.0.1.nip.io:8443/push',
  'https://localhost/push',
  'https://[::1]/push',
  'https://fcm.googleapis.com:8443/x', // other port
  'https://fcm.googleapis.com.evil.example/x', // allowlisted name as prefix
  'https://evilfcm.googleapis.com/x',
  'https://xpush.services.mozilla.com/x', // suffix without label boundary
  'https://push.services.mozilla.com.10.0.0.5.nip.io/x',
  'https://fcm.googleapis.com@10.0.0.5/x', // user info
  'https://user@fcm.googleapis.com/x',
  'https://web.push.apple.com./x', // trailing dot
  'https://notify.windows.com/x', // bare suffix
  'http://fcm.googleapis.com/x', // plain http
  'https://fcm.googleapis.com', // no path
  'https://fcm.googleapis.com/a b',
  `https://fcm.googleapis.com/${'a'.repeat(2000)}`,
  '',
];

function keys() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: crypto.randomBytes(16).toString('base64url'),
  };
}

type Globals = Record<string, unknown>;
const g = globalThis as Globals;
let env: Record<string, string> = {};
let sends: { url: string }[] = [];

beforeEach(() => {
  env = {};
  sends = [];
  g.__hooks = hooksDir;
  g.$os = { getenv: (k: string) => env[k] ?? '' };
  g.$security = {
    randomStringWithAlphabet: (n: number, alphabet: string) =>
      Array.from(crypto.randomBytes(n), (b) => alphabet[b % alphabet.length]).join(''),
  };
  g.$http = {
    send: (req: { url: string }) => {
      sends.push({ url: req.url });
      return { statusCode: 201 };
    },
  };
});

afterEach(() => {
  for (const k of ['__hooks', '$os', '$security', '$http']) delete g[k];
});

describe('push endpoint allowlist', () => {
  it('accepts the browser push services', () => {
    for (const u of ALLOWED) expect(push.isAllowedEndpoint(u, false), u).toBe(true);
  });

  it('refuses internal hosts, other ports, look-alike names and user info', () => {
    for (const u of BLOCKED) expect(push.isAllowedEndpoint(u, false), u).toBe(false);
    expect(push.isAllowedEndpoint(undefined, false)).toBe(false);
  });

  it('test mode (PUSH_ALLOW_HTTP=1) accepts a local mock service', () => {
    expect(push.isAllowedEndpoint('http://127.0.0.1:9123/push/1', true)).toBe(true);
    expect(push.isAllowedEndpoint('not a url', true)).toBe(false);
  });

  it('subscribe rejects internal endpoints unless PUSH_ALLOW_HTTP=1', () => {
    const body = { endpoint: 'https://10.0.0.5/push/1', keys: keys(), tz: 'UTC' };
    expect(push.validateSubscription(body)).toEqual({ error: 'invalid_endpoint' });
    const ok = push.validateSubscription({ ...body, endpoint: ALLOWED[0] });
    expect(ok.error).toBeUndefined();
    expect(ok.value?.endpoint).toBe(ALLOWED[0]);
    env.PUSH_ALLOW_HTTP = '1';
    expect(push.validateSubscription(body).error).toBeUndefined();
  });
});

describe('sending', () => {
  function vapid() {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    env.VAPID_PUBLIC_KEY = ecdh.getPublicKey().toString('base64url');
    env.VAPID_PRIVATE_KEY = ecdh.getPrivateKey().toString('base64url');
    const config = push.vapidConfig();
    expect(config.enabled).toBe(true);
    return config;
  }

  function fakeApp() {
    const deleted: unknown[] = [];
    return { deleted, app: { delete: (r: unknown) => deleted.push(r) } };
  }

  it('never contacts a stored subscription with a non-allowlisted host and drops it', () => {
    const config = vapid();
    const { app, deleted } = fakeApp();
    const record = { endpoint: 'https://127.0.0.1.nip.io:8443/push', keys: keys() };
    const result = push.sendToSubscription(app, record, { title: 't' }, config, Date.now());
    expect(result).toMatchObject({ ok: false, gone: true });
    expect(sends).toEqual([]);
    expect(deleted).toEqual([record]);
  });

  it('sends to an allowlisted push service', () => {
    const config = vapid();
    const { app, deleted } = fakeApp();
    const record = { endpoint: ALLOWED[2], keys: keys() };
    const result = push.sendToSubscription(app, record, { title: 't' }, config, Date.now());
    expect(result).toEqual({ ok: true, status: 201, gone: false });
    expect(sends).toEqual([{ url: ALLOWED[2] }]);
    expect(deleted).toEqual([]);
  });
});
