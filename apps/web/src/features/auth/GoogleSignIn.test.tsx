// ACC-1 / ADR-0036: optional Google sign-in on the login and registration pages.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { ClientResponseError, type AuthMethodsList, type RecordAuthResponse } from 'pocketbase';
import { AppProviders } from '../../app/providers';
import { routeTree } from '../../app/router';
import { pb } from '../../api/pocketbase';
import { fakeToken, mockNoProfile, resetSession } from '../../test/auth';
import { googleError, googleSignInAvailable } from './session';

function renderAt(path: string) {
  const router = createMemoryRouter(routeTree, { initialEntries: [path] });
  render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return router;
}

function authMethods(google: boolean): AuthMethodsList {
  return {
    mfa: { enabled: false, duration: 0 },
    otp: { enabled: false, duration: 0 },
    password: { enabled: true, identityFields: ['email'] },
    oauth2: {
      enabled: google,
      providers: google
        ? [
            {
              name: 'google',
              displayName: 'Google',
              state: 's',
              authURL: 'https://accounts.google.invalid/auth',
              codeVerifier: 'v',
              codeChallenge: 'c',
              codeChallengeMethod: 'S256',
            },
          ]
        : [],
    },
  };
}

function mockAuthMethods(google: boolean) {
  return vi.spyOn(pb.collection('users'), 'listAuthMethods').mockResolvedValue(authMethods(google));
}

/** Simulates a successful Google popup flow: saves the session like the SDK does. */
function mockGoogleSuccess(isNew: boolean) {
  return vi.spyOn(pb.collection('users'), 'authWithOAuth2').mockImplementation(async () => {
    const record = {
      id: 'googleuser00001',
      collectionId: '_pb_users_auth_',
      collectionName: 'users',
      email: 'g@sumlife.invalid',
      name: 'G',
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

describe('Google sign-in button', () => {
  it('is hidden when the server does not offer Google (default)', async () => {
    const methods = mockAuthMethods(false);
    renderAt('/login');
    expect(await screen.findByRole('heading', { level: 1, name: 'Anmelden' })).toBeInTheDocument();
    await vi.waitFor(() => expect(methods).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('button', { name: 'Mit Google anmelden' })).not.toBeInTheDocument();
  });

  it('is hidden when the server cannot be reached', async () => {
    vi.spyOn(pb.collection('users'), 'listAuthMethods').mockRejectedValue(
      new ClientResponseError({ status: 0, response: {} }),
    );
    expect(await googleSignInAvailable()).toBe(false);
  });

  it('signs in from the login page and goes to the requested page', async () => {
    mockAuthMethods(true);
    mockNoProfile();
    const oauth = mockGoogleSuccess(false);
    const router = renderAt('/login?next=%2Ffortschritt');
    await userEvent.click(await screen.findByRole('button', { name: 'Mit Google anmelden' }));
    expect(oauth).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'google', createData: {} }),
    );
    // no profile yet → the guard sends the new account to the onboarding
    await screen.findByRole('heading', { level: 1, name: 'Willkommen bei Sumlife' });
    expect(router.state.location.pathname).toBe('/onboarding');
  });

  it('sends invite code and name from the registration page', async () => {
    mockAuthMethods(true);
    mockNoProfile();
    const oauth = mockGoogleSuccess(true);
    const router = renderAt('/registrieren?code=ABCDEFGH23');
    await userEvent.type(await screen.findByLabelText('Name'), 'Ben');
    await userEvent.click(screen.getByRole('button', { name: 'Mit Google registrieren' }));
    expect(oauth).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'google',
        createData: { invite_code: 'ABCDEFGH23', name: 'Ben' },
      }),
    );
    await screen.findByRole('heading', { level: 1, name: 'Willkommen bei Sumlife' });
    expect(router.state.location.pathname).toBe('/onboarding');
  });

  it('shows the German invite error from the server', async () => {
    mockAuthMethods(true);
    vi.spyOn(pb.collection('users'), 'authWithOAuth2').mockRejectedValue(
      new ClientResponseError({
        status: 400,
        response: {
          message: 'Für die Registrierung brauchst du einen Einladungscode.',
          data: {
            invite_code: {
              code: 'required',
              message: 'Für die Registrierung brauchst du einen Einladungscode.',
            },
          },
        },
      }),
    );
    renderAt('/login');
    await userEvent.click(await screen.findByRole('button', { name: 'Mit Google anmelden' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Für die Registrierung brauchst du einen Einladungscode.',
    );
  });
});

describe('googleError', () => {
  it('maps errors to German messages', () => {
    expect(googleError(new ClientResponseError({ isAbort: true }))).toBe('');
    expect(googleError(new ClientResponseError({ status: 0, response: {} }))).toBe(
      'Keine Verbindung zum Server. Bitte prüfe deine Internetverbindung.',
    );
    expect(googleError(new ClientResponseError({ status: 403, response: {} }))).toBe(
      'Die Anmeldung mit Google hat nicht geklappt. Bitte versuche es erneut.',
    );
    expect(googleError(new Error('x'))).toBe(
      'Die Anmeldung mit Google hat nicht geklappt. Bitte versuche es erneut.',
    );
  });
});
