// Login brute force protection (ADR-0041): PocketBase rate limits are switched on by
// server/pb_migrations/1797000000_t18_rate_limits.js. The shared e2e server switches them off
// (the suite logs in far more often from 127.0.0.1), so this spec starts its own PocketBase with
// the production settings.
import { expect, test } from '@playwright/test';
import {
  externalBaseUrl,
  startIsolatedPocketBase,
  superuser,
  type IsolatedPocketBase,
} from './fixtures';

type RateLimits = {
  enabled: boolean;
  rules: { label: string; maxRequests: number; duration: number; audience: string }[];
};

const password = 'sicheres-passwort-1';

test.describe('rate limits (production settings)', () => {
  test.skip(!!externalBaseUrl, 'needs its own PocketBase (smoke-tested by scripts/docker-test.sh)');
  test.describe.configure({ mode: 'serial' });

  let pb: IsolatedPocketBase;
  test.beforeAll(async () => {
    pb = await startIsolatedPocketBase(10, { E2E_RATE_LIMITS: 'prod' });
  });
  test.afterAll(async () => {
    await pb?.stop();
  });

  test('the migration enables the limiter for logins, registration and share links', async () => {
    const login = await pb.api<{ token: string }>(
      '/api/collections/_superusers/auth-with-password',
      { body: { identity: superuser.email, password: superuser.password } },
    );
    expect(login.status).toBe(200);
    const settings = await pb.api<{ rateLimits: RateLimits }>('/api/settings', {
      token: login.body.token,
    });
    expect(settings.status).toBe(200);
    const { enabled, rules } = settings.body.rateLimits;
    expect(enabled).toBe(true);
    const byLabel = new Map(rules.map((r) => [r.label, r]));
    expect(byLabel.get('*:auth')).toMatchObject({ maxRequests: 10, duration: 60 });
    expect(byLabel.get('/api/sumlife/register')).toMatchObject({ maxRequests: 10, duration: 60 });
    expect(byLabel.get('/api/sumlife/share/')).toMatchObject({ maxRequests: 30, duration: 60 });
    // PocketBase's catch-all defaults would throttle sync and shadow the share rule
    expect(byLabel.has('/api/')).toBe(false);
    expect(byLabel.has('*:create')).toBe(false);
  });

  test('password guessing on the user login is throttled, even for the right password', async () => {
    const reg = await pb.api('/api/sumlife/register', {
      body: { email: 'anna@sumlife.invalid', password, name: 'Anna' },
    });
    expect(reg.status).toBe(200);

    const statuses: number[] = [];
    for (let i = 0; i < 30; i++) {
      const res = await pb.api('/api/collections/users/auth-with-password', {
        body: { identity: 'anna@sumlife.invalid', password: `falsch-${i}` },
      });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(400));
    expect(statuses.slice(10)).toEqual(Array(20).fill(429));

    // the attacker cannot tell a hit from a miss while throttled
    const right = await pb.api('/api/collections/users/auth-with-password', {
      body: { identity: 'anna@sumlife.invalid', password },
    });
    expect(right.status).toBe(429);
  });

  test('password guessing on the superuser (dashboard) login is throttled', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await pb.api('/api/collections/_superusers/auth-with-password', {
        body: { identity: superuser.email, password: `falsch-${i}` },
      });
      statuses.push(res.status);
    }
    // one successful superuser login already counted in the first test
    expect(statuses).toContain(400);
    expect(statuses.slice(-2)).toEqual([429, 429]);
    const right = await pb.api('/api/collections/_superusers/auth-with-password', {
      body: { identity: superuser.email, password: superuser.password },
    });
    expect(right.status).toBe(429);
  });

  test('invite code guessing on registration is throttled', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await pb.api('/api/sumlife/register', {
        body: { email: `gast${i}@sumlife.invalid`, password, name: 'Gast', invite: `CODE${i}` },
      });
      statuses.push(res.status);
    }
    // the first registration above counted, so at most 9 guesses get an answer
    expect(statuses.filter((s) => s !== 429).length).toBeLessThanOrEqual(9);
    expect(statuses.slice(-2)).toEqual([429, 429]);
  });

  test('share token guessing is throttled', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 32; i++) {
      const res = await fetch(`${pb.url}/api/sumlife/share/raten${i}xxxxxxxxxx`);
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 30)).not.toContain(429);
    expect(statuses.slice(30)).toEqual([429, 429]);
  });
});
