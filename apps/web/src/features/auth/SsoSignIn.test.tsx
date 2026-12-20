// SSO via a generic OIDC provider (e.g. Authelia) and SSO-only servers (PASSWORD_LOGIN=false).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { ClientResponseError, type AuthMethodsList, type RecordAuthResponse } from 'pocketbase';
import { AppProviders } from '../../app/providers';
import { routeTree } from '../../app/router';
import { pb } from '../../api/pocketbase';
import { fakeToken, mockNoProfile, resetSession } from '../../test/auth';
import { cachedSignInOptions, fetchSignInOptions, ssoError } from './session';

function renderAt(path: string) {
  const router = createMemoryRouter(routeTree, { initialEntries: [path] });
  render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return router;
}

function provider(name: string, displayName: string) {
  return {
    name,
    displayName,
    state: 's',
    authURL: `https://${name}.invalid/auth`,
    codeVerifier: 'v',
    codeChallenge: 'c',
    codeChallengeMethod: 'S256',
  };
}

function authMethods(password: boolean, providers: { name: string; displayName: string }[]) {
  const list: AuthMethodsList = {
    mfa: { enabled: false, duration: 0 },
    otp: { enabled: false, duration: 0 },
    password: { enabled: password, identityFields: ['email'] },
    oauth2: {
      enabled: providers.length > 0,
      providers: providers.map((p) => provider(p.name, p.displayName)),
    },
  };
  return vi.spyOn(pb.collection('users'), 'listAuthMethods').mockResolvedValue(list);
}

const AUTHELIA = { name: 'oidc', displayName: 'Authelia' };
const GOOGLE = { name: 'google', displayName: 'Google' };

/** Simulates a successful popup flow: saves the session like the SDK does. */
function mockOAuthSuccess(isNew: boolean) {
  return vi.spyOn(pb.collection('users'), 'authWithOAuth2').mockImplementation(async () => {
    const record = {
      id: 'ssouser00000001',
      collectionId: '_pb_users_auth_',
      collectionName: 'users',
      email: 'sso@sumlife.invalid',
      name: 'S',
      role: 'member',
      household: 'household000001',
    };
    const token = fakeToken(record.id);
    pb.authStore.save(token, record);
    return { token, record, meta: { isNew } } as RecordAuthResponse;
  });
}

afterEach(() => {
  resetSession();
});

describe('OIDC button next to the password form', () => {
  it('shows "Mit Authelia anmelden" beside Google and the password form', async () => {
    authMethods(true, [GOOGLE, AUTHELIA]);
    renderAt('/login');
    expect(await screen.findByRole('button', { name: 'Mit Authelia anmelden' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Mit Google anmelden' })).toBeVisible();
    expect(screen.getByLabelText('Passwort')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Registrieren' })).toBeInTheDocument();
  });

  it('signs in with the oidc provider and goes to the requested page', async () => {
    authMethods(true, [AUTHELIA]);
    mockNoProfile();
    const oauth = mockOAuthSuccess(false);
    const router = renderAt('/login?next=%2Ffortschritt');
    await userEvent.click(await screen.findByRole('button', { name: 'Mit Authelia anmelden' }));
    expect(oauth).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'oidc', createData: {}, requestKey: 'sumlife-oidc' }),
    );
    await screen.findByRole('heading', { level: 1, name: 'Willkommen bei Sumlife' });
    expect(router.state.location.pathname).toBe('/onboarding');
  });

  it('shows "Mit Authelia registrieren" on the registration page with invite code and name', async () => {
    authMethods(true, [AUTHELIA]);
    mockNoProfile();
    const oauth = mockOAuthSuccess(true);
    renderAt('/registrieren?code=ABCDEFGH23');
    await userEvent.type(await screen.findByLabelText('Name'), 'Ben');
    await userEvent.click(screen.getByRole('button', { name: 'Mit Authelia registrieren' }));
    expect(oauth).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'oidc',
        createData: { invite_code: 'ABCDEFGH23', name: 'Ben' },
      }),
    );
    await screen.findByRole('heading', { level: 1, name: 'Willkommen bei Sumlife' });
  });

  it('shows the German failure message with the provider name', async () => {
    authMethods(true, [AUTHELIA]);
    vi.spyOn(pb.collection('users'), 'authWithOAuth2').mockRejectedValue(
      new ClientResponseError({ status: 400, response: { message: 'x', data: {} } }),
    );
    renderAt('/login');
    await userEvent.click(await screen.findByRole('button', { name: 'Mit Authelia anmelden' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Die Anmeldung mit Authelia hat nicht geklappt. Bitte versuche es erneut.',
    );
  });
});

describe('SSO only (PASSWORD_LOGIN=false)', () => {
  it('login page shows only the SSO button, no password form and no registration link', async () => {
    authMethods(false, [AUTHELIA]);
    renderAt('/login');
    expect(await screen.findByRole('button', { name: 'Mit Authelia anmelden' })).toBeVisible();
    expect(screen.getByText('Melde dich über die zentrale Anmeldung an.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Passwort')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('E-Mail-Adresse')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Anmelden' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Registrieren' })).not.toBeInTheDocument();
    expect(screen.queryByText('oder')).not.toBeInTheDocument();
  });

  it('registration page has no form and sends the invite code from the link', async () => {
    authMethods(false, [AUTHELIA]);
    mockNoProfile();
    const oauth = mockOAuthSuccess(true);
    const router = renderAt('/registrieren?code=ABCDEFGH23');
    await userEvent.click(await screen.findByRole('button', { name: 'Mit Authelia registrieren' }));
    expect(screen.queryByLabelText('Passwort')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Einladungscode')).not.toBeInTheDocument();
    expect(oauth).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'oidc', createData: { invite_code: 'ABCDEFGH23' } }),
    );
    await screen.findByRole('heading', { level: 1, name: 'Willkommen bei Sumlife' });
    expect(router.state.location.pathname).toBe('/onboarding');
  });

  it('remembers the options, so the next visit starts without the password form', async () => {
    authMethods(false, [AUTHELIA]);
    expect(await fetchSignInOptions()).toEqual({
      password: false,
      providers: [{ name: 'oidc', displayName: 'Authelia' }],
    });
    vi.restoreAllMocks();
    vi.spyOn(pb.collection('users'), 'listAuthMethods').mockRejectedValue(
      new ClientResponseError({ status: 0, response: {} }),
    );
    renderAt('/login');
    expect(await screen.findByRole('button', { name: 'Mit Authelia anmelden' })).toBeVisible();
    expect(screen.queryByLabelText('Passwort')).not.toBeInTheDocument();
  });
});

describe('sign-in options', () => {
  it('fall back to the password form when the server cannot be asked', async () => {
    vi.spyOn(pb.collection('users'), 'listAuthMethods').mockRejectedValue(
      new ClientResponseError({ status: 0, response: {} }),
    );
    expect(await fetchSignInOptions()).toBeNull();
    expect(cachedSignInOptions()).toEqual({ password: true, providers: [] });
  });

  it('never hide the password form without an SSO provider', async () => {
    authMethods(false, []);
    expect(await fetchSignInOptions()).toEqual({ password: true, providers: [] });
    localStorage.setItem('sumlife.signInOptions', '{"password":false,"providers":[]}');
    expect(cachedSignInOptions()).toEqual({ password: true, providers: [] });
    localStorage.setItem('sumlife.signInOptions', 'kaputt');
    expect(cachedSignInOptions()).toEqual({ password: true, providers: [] });
  });

  it('ignore unknown OAuth2 providers and default the OIDC label', async () => {
    authMethods(true, [
      { name: 'github', displayName: 'GitHub' },
      { name: 'oidc', displayName: '' },
    ]);
    expect((await fetchSignInOptions())?.providers).toEqual([{ name: 'oidc', displayName: 'SSO' }]);
  });
});

describe('ssoError', () => {
  it('maps errors to German messages with the provider name', () => {
    const authelia = { name: 'oidc' as const, displayName: 'Authelia' };
    expect(ssoError(new ClientResponseError({ isAbort: true }), authelia)).toBe('');
    expect(ssoError(new ClientResponseError({ status: 0, response: {} }), authelia)).toBe(
      'Keine Verbindung zum Server. Bitte prüfe deine Internetverbindung.',
    );
    expect(ssoError(new ClientResponseError({ status: 429, response: {} }), authelia)).toBe(
      'Zu viele Versuche. Bitte warte kurz und versuche es erneut.',
    );
    const noEmail = 'Dein Authelia-Konto hat keine bestätigte E-Mail-Adresse.';
    expect(
      ssoError(
        new ClientResponseError({
          status: 400,
          response: { data: { email: { code: 'invalid', message: noEmail } } },
        }),
        authelia,
      ),
    ).toBe(noEmail);
    expect(ssoError(new Error('x'), authelia)).toBe(
      'Die Anmeldung mit Authelia hat nicht geklappt. Bitte versuche es erneut.',
    );
  });
});
