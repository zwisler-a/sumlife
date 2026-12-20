// SSO via a generic OpenID Connect provider (e.g. Authelia) and the PASSWORD_LOGIN switch.
// Off by default; switched on by OIDC_CLIENT_ID / OIDC_CLIENT_SECRET / OIDC_AUTH_URL /
// OIDC_TOKEN_URL / OIDC_USERINFO_URL. With OIDC_AUTO_JOIN new SSO accounts join the household of
// the oldest admin without an invite; PASSWORD_LOGIN=false leaves SSO as the only way in.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import {
  api,
  externalBaseUrl,
  startIsolatedPocketBase,
  superuser,
  type IsolatedPocketBase,
} from './fixtures';

type Provider = { name: string; displayName: string; codeChallengeMethod: string };
type AuthMethods = {
  password: { enabled: boolean };
  oauth2: { enabled: boolean; providers: Provider[] };
};
type OAuthBody = {
  token: string;
  meta: { isNew: boolean };
  record: { id: string; role: string; household: string; email: string; name: string };
};
type ErrorBody = { message: string; data: Record<string, { code: string; message: string }> };

test.describe('OIDC sign-in is off by default', () => {
  test('auth methods offer password sign-in and no OIDC provider', async () => {
    const res = await api<AuthMethods>('/api/collections/users/auth-methods');
    expect(res.status).toBe(200);
    expect(res.body.password.enabled).toBe(true);
    expect(res.body.oauth2.providers.map((p) => p.name)).not.toContain('oidc');
  });
});

test.describe('OIDC sign-in with password login off (mock provider)', () => {
  test.skip(!!externalBaseUrl, 'needs a fresh PocketBase with OIDC settings');
  test.describe.configure({ mode: 'serial' });

  let provider: Server;
  let pb: IsolatedPocketBase;
  const tokenRequests: { authorization: string; params: URLSearchParams }[] = [];

  test.beforeAll(async () => {
    // Minimal OIDC stand-in: the code is the local part of the email address. "unverified"
    // gets email_verified=false.
    provider = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if (req.url?.startsWith('/token')) {
          const params = new URLSearchParams(body);
          tokenRequests.push({ authorization: req.headers.authorization ?? '', params });
          const code = params.get('code') ?? '';
          res.end(JSON.stringify({ access_token: `tok-${code}`, token_type: 'Bearer' }));
          return;
        }
        if (req.url?.startsWith('/userinfo')) {
          const who = (req.headers.authorization ?? '').replace('Bearer tok-', '');
          res.end(
            JSON.stringify({
              sub: `sub-${who}`,
              name: `SSO ${who}`,
              preferred_username: who,
              email: `${who}@sumlife.invalid`,
              email_verified: who !== 'unverified',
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
    pb = await startIsolatedPocketBase(11, {
      OIDC_CLIENT_ID: 'sumlife',
      OIDC_CLIENT_SECRET: 'e2e-secret',
      OIDC_AUTH_URL: `${base}/authorization`,
      OIDC_TOKEN_URL: `${base}/token`,
      OIDC_USERINFO_URL: `${base}/userinfo`,
      OIDC_DISPLAY_NAME: 'Authelia',
      OIDC_AUTO_JOIN: 'true',
      PASSWORD_LOGIN: 'false',
    });
  });

  test.afterAll(async () => {
    await pb?.stop();
    await new Promise((resolve) => provider?.close(resolve));
  });

  const oidc = (who: string) =>
    pb.api<OAuthBody & ErrorBody>('/api/collections/users/auth-with-oauth2', {
      body: {
        provider: 'oidc',
        code: who,
        codeVerifier: 'v'.repeat(50),
        redirectURL: `${pb.url}/api/oauth2-redirect`,
      },
    });

  async function superToken(): Promise<string> {
    const auth = await pb.api<{ token: string }>(
      '/api/collections/_superusers/auth-with-password',
      { body: { identity: superuser.email, password: superuser.password } },
    );
    expect(auth.status).toBe(200);
    return auth.body.token;
  }

  test('lists only the OIDC provider (PKCE, display name) and no password sign-in', async () => {
    const res = await pb.api<AuthMethods>('/api/collections/users/auth-methods');
    expect(res.body.password.enabled).toBe(false);
    expect(res.body.oauth2.enabled).toBe(true);
    expect(res.body.oauth2.providers).toHaveLength(1);
    expect(res.body.oauth2.providers[0]).toMatchObject({
      name: 'oidc',
      displayName: 'Authelia',
      codeChallengeMethod: 'S256',
    });
  });

  test('the dashboard cannot switch password sign-in back on', async () => {
    const token = await superToken();
    const res = await pb.api<{ passwordAuth: { enabled: boolean } }>('/api/collections/users', {
      method: 'PATCH',
      token,
      body: { passwordAuth: { enabled: true } },
    });
    expect(res.status).toBe(200);
    expect(res.body.passwordAuth.enabled).toBe(false);
  });

  test('registration with a password is refused', async () => {
    const res = await pb.api<ErrorBody>('/api/sumlife/register', {
      body: { email: 'pw@sumlife.invalid', password: 'sicheres-passwort-1', name: 'Pw' },
    });
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('Auf diesem Server meldest du dich nur über Single Sign-on an.');
  });

  test('first SSO user becomes admin, later ones join that household without invite', async () => {
    const anna = await oidc('anna');
    expect(anna.status).toBe(200);
    expect(anna.body.meta.isNew).toBe(true);
    expect(anna.body.record.role).toBe('admin');
    expect(anna.body.record.household).toMatch(/^[a-z0-9]{15}$/);
    expect(anna.body.record.name).toBe('SSO anna');
    expect(anna.body.record.email).toBe('anna@sumlife.invalid');

    // client_secret_basic + PKCE towards the provider
    const last = tokenRequests.at(-1)!;
    expect(last.authorization).toBe(
      `Basic ${Buffer.from('sumlife:e2e-secret').toString('base64')}`,
    );
    expect(last.params.get('code_verifier')).toBe('v'.repeat(50));
    expect(last.params.get('redirect_uri')).toBe(`${pb.url}/api/oauth2-redirect`);

    const ben = await oidc('ben');
    expect(ben.status).toBe(200);
    expect(ben.body.meta.isNew).toBe(true);
    expect(ben.body.record.role).toBe('member');
    expect(ben.body.record.household).toBe(anna.body.record.household);

    // signing in again finds the same account
    const again = await oidc('ben');
    expect(again.status).toBe(200);
    expect(again.body.meta.isNew).toBe(false);
    expect(again.body.record.id).toBe(ben.body.record.id);
  });

  test('links SSO to an existing account with the same email', async () => {
    const token = await superToken();
    const admin = await oidc('anna');
    const created = await pb.api<{ id: string }>('/api/collections/users/records', {
      token,
      body: {
        email: 'dora@sumlife.invalid',
        password: 'sicheres-passwort-1',
        passwordConfirm: 'sicheres-passwort-1',
        verified: true,
        name: 'Dora',
        role: 'member',
        household: admin.body.record.household,
      },
    });
    expect(created.status).toBe(200);
    const dora = await oidc('dora');
    expect(dora.status).toBe(200);
    expect(dora.body.meta.isNew).toBe(false);
    expect(dora.body.record.id).toBe(created.body.id);
    expect(dora.body.record.name).toBe('Dora');
  });

  test('password sign-in is refused, also for existing accounts', async () => {
    const res = await pb.api('/api/collections/users/auth-with-password', {
      body: { identity: 'dora@sumlife.invalid', password: 'sicheres-passwort-1' },
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    // superusers (dashboard) are unaffected
    expect(await superToken()).toBeTruthy();
  });

  test('refuses an account without a verified email', async () => {
    const res = await oidc('unverified');
    expect(res.status).toBe(400);
    expect(res.body.data.email?.message).toBe(
      'Dein Authelia-Konto hat keine bestätigte E-Mail-Adresse. Bitte wende dich an die Verwaltung der Anmeldung.',
    );
  });
});

test.describe('Login page with SSO only', () => {
  // The app talks to the shared e2e server; its sign-in options are replaced in the browser.
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/collections/users/auth-methods*', (route) =>
      route.fulfill({
        json: {
          mfa: { enabled: false, duration: 0 },
          otp: { enabled: false, duration: 0 },
          password: { enabled: false, identityFields: ['email'] },
          oauth2: {
            enabled: true,
            providers: [
              {
                name: 'oidc',
                displayName: 'Authelia',
                state: 's',
                authURL: 'http://127.0.0.1:9/authorization?state=s&redirect_uri=',
                codeVerifier: 'v',
                codeChallenge: 'c',
                codeChallengeMethod: 'S256',
              },
            ],
          },
        },
      }),
    );
  });

  test('shows only the SSO button, no password or registration form', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('button', { name: 'Mit Authelia anmelden' })).toBeVisible();
    await expect(page.getByLabel('Passwort')).toHaveCount(0);
    await expect(page.getByLabel('E-Mail-Adresse')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Registrieren' })).toHaveCount(0);

    await page.goto('/registrieren?code=ABCDEFGH23');
    await expect(page.getByRole('button', { name: 'Mit Authelia registrieren' })).toBeVisible();
    await expect(page.getByLabel('Passwort')).toHaveCount(0);
    await expect(page.getByLabel('Name')).toHaveCount(0);
  });
});
