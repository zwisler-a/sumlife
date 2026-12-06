// ACC-1 / ADR-0036: optional Google sign-in. Off by default; switched on by GOOGLE_CLIENT_ID +
// GOOGLE_CLIENT_SECRET. New Google accounts follow the invite and household rules.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import {
  api,
  externalBaseUrl,
  startIsolatedPocketBase,
  superuser,
  superuserToken,
  type IsolatedPocketBase,
} from './fixtures';

type AuthMethods = { oauth2: { enabled: boolean; providers: { name: string }[] } };
type OAuthBody = {
  token: string;
  meta: { isNew: boolean };
  record: { id: string; role: string; household: string; email: string; name: string };
};
type ErrorBody = { message: string; data: Record<string, { code: string; message: string }> };

test.describe('Google sign-in is off by default', () => {
  test('auth methods list no OAuth2 provider', async () => {
    const res = await api<AuthMethods>('/api/collections/users/auth-methods');
    expect(res.status).toBe(200);
    expect(res.body.oauth2.enabled).toBe(false);
    expect(res.body.oauth2.providers).toEqual([]);
  });

  test('enabling it in the dashboard has no effect without the environment variables', async () => {
    const token = await superuserToken();
    const res = await api<{ oauth2: { enabled: boolean } }>('/api/collections/users', {
      method: 'PATCH',
      token,
      body: {
        oauth2: {
          enabled: true,
          providers: [
            { name: 'google', clientId: 'dashboard-id', clientSecret: 'dashboard-secret' },
          ],
        },
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.oauth2.enabled).toBe(false);
    const methods = await api<AuthMethods>('/api/collections/users/auth-methods');
    expect(methods.body.oauth2.enabled).toBe(false);
  });

  test('login and registration pages show no Google button', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { level: 1, name: 'Anmelden' })).toBeVisible();
    await page.goto('/registrieren');
    await expect(page.getByRole('heading', { level: 1, name: 'Registrieren' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Google/ })).toHaveCount(0);
  });
});

test.describe('Google sign-in when configured (mock provider)', () => {
  test.skip(!!externalBaseUrl, 'needs a fresh PocketBase with OAuth settings');
  test.describe.configure({ mode: 'serial' });

  let provider: Server;
  let pb: IsolatedPocketBase;

  test.beforeAll(async () => {
    // Minimal Google stand-in: the code is the local part of the email address.
    provider = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if (req.url?.startsWith('/token')) {
          const code = new URLSearchParams(body).get('code') ?? '';
          res.end(JSON.stringify({ access_token: `tok-${code}`, token_type: 'Bearer' }));
          return;
        }
        if (req.url?.startsWith('/userinfo')) {
          const who = (req.headers.authorization ?? '').replace('Bearer tok-', '');
          res.end(
            JSON.stringify({
              sub: `google-${who}`,
              name: `Google ${who}`,
              email: `${who}@sumlife.invalid`,
              email_verified: true,
              picture: '',
            }),
          );
          return;
        }
        res.statusCode = 404;
        res.end('{}');
      });
    });
    await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
    pb = await startIsolatedPocketBase(9, {
      GOOGLE_CLIENT_ID: 'e2e-client',
      GOOGLE_CLIENT_SECRET: 'e2e-secret',
      GOOGLE_AUTH_URL: `${base}/auth`,
      GOOGLE_TOKEN_URL: `${base}/token`,
      GOOGLE_USERINFO_URL: `${base}/userinfo`,
    });
  });

  test.afterAll(async () => {
    await pb?.stop();
    await new Promise((resolve) => provider?.close(resolve));
  });

  const google = (who: string, createData?: Record<string, string>) =>
    pb.api<OAuthBody & ErrorBody>('/api/collections/users/auth-with-oauth2', {
      body: {
        provider: 'google',
        code: who,
        codeVerifier: 'v'.repeat(50),
        redirectURL: 'http://127.0.0.1/api/oauth2-redirect',
        ...(createData ? { createData } : {}),
      },
    });

  async function userCount(email: string): Promise<number> {
    const auth = await pb.api<{ token: string }>(
      '/api/collections/_superusers/auth-with-password',
      {
        body: { identity: superuser.email, password: superuser.password },
      },
    );
    const list = await pb.api<{ totalItems: number }>(
      `/api/collections/users/records?filter=${encodeURIComponent(`email="${email}"`)}`,
      { token: auth.body.token },
    );
    return list.body.totalItems;
  }

  test('lists Google as sign-in method', async () => {
    const res = await pb.api<AuthMethods>('/api/collections/users/auth-methods');
    expect(res.body.oauth2.enabled).toBe(true);
    expect(res.body.oauth2.providers.map((p) => p.name)).toEqual(['google']);
  });

  test('applies the invite and household rules to new Google accounts', async () => {
    // first user on the server → admin with a new household, no invite needed
    const anna = await google('anna');
    expect(anna.status).toBe(200);
    expect(anna.body.meta.isNew).toBe(true);
    expect(anna.body.record.role).toBe('admin');
    expect(anna.body.record.household).toMatch(/^[a-z0-9]{15}$/);
    expect(anna.body.record.name).toBe('Google anna');

    // later users need an invite; nothing is created without one
    const noInvite = await google('ben');
    expect(noInvite.status).toBe(400);
    expect(noInvite.body.data.invite_code?.message).toBe(
      'Für die Registrierung brauchst du einen Einladungscode.',
    );
    const wrong = await google('ben', { invite_code: 'FALSCH1234' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.data.invite_code?.code).toBe('invalid');
    expect(await userCount('ben@sumlife.invalid')).toBe(0);

    // with an invite → member of the inviter's household, name from the form
    const invite = await pb.api<{ code: string }>('/api/sumlife/invites', {
      method: 'POST',
      token: anna.body.token,
    });
    expect(invite.status).toBe(200);
    const ben = await google('ben', { invite_code: invite.body.code.toLowerCase(), name: 'Ben' });
    expect(ben.status).toBe(200);
    expect(ben.body.meta.isNew).toBe(true);
    expect(ben.body.record.role).toBe('member');
    expect(ben.body.record.household).toBe(anna.body.record.household);
    expect(ben.body.record.name).toBe('Ben');

    // the invite is used up
    const carl = await google('carl', { invite_code: invite.body.code });
    expect(carl.status).toBe(400);
    expect(carl.body.data.invite_code?.code).toBe('used');

    // signing in again finds the same account
    const again = await google('ben');
    expect(again.status).toBe(200);
    expect(again.body.meta.isNew).toBe(false);
    expect(again.body.record.id).toBe(ben.body.record.id);
  });

  test('links Google to an existing email/password account', async () => {
    const admin = await google('anna');
    const invite = await pb.api<{ code: string }>('/api/sumlife/invites', {
      method: 'POST',
      token: admin.body.token,
    });
    const registered = await pb.api<OAuthBody>('/api/sumlife/register', {
      body: {
        email: 'dora@sumlife.invalid',
        password: 'sicheres-passwort-1',
        name: 'Dora',
        invite_code: invite.body.code,
      },
    });
    expect(registered.status).toBe(200);
    const dora = await google('dora');
    expect(dora.status).toBe(200);
    expect(dora.body.meta.isNew).toBe(false);
    expect(dora.body.record.id).toBe(registered.body.record.id);
    expect(dora.body.record.role).toBe('member');
    expect(dora.body.record.household).toBe(admin.body.record.household);
  });
});
