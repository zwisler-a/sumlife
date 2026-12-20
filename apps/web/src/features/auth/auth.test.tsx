import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { ClientResponseError } from 'pocketbase';
import { AppProviders } from '../../app/providers';
import { routeTree } from '../../app/router';
import { pb } from '../../api/pocketbase';
import { mockNoProfile, resetSession, signInForTest } from '../../test/auth';
import { loginRedirect, safeNext } from './redirects';
import { authErrors, currentUser, isOnboardedCached, logout, validateCredentials } from './session';

function renderAt(path: string) {
  const router = createMemoryRouter(routeTree, { initialEntries: [path] });
  render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return router;
}

afterEach(() => {
  resetSession();
});

describe('route guard', () => {
  it('sends signed-out users to /login and remembers the target', async () => {
    const router = renderAt('/fortschritt');
    expect(await screen.findByRole('heading', { level: 1, name: 'Anmelden' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe('?next=%2Ffortschritt');
  });

  it('sends users without a profile to the onboarding', async () => {
    mockNoProfile();
    signInForTest({ onboarded: false });
    const router = renderAt('/');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Willkommen bei Sumlife' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/onboarding');
  });

  it('lets users with a finished profile in and caches the answer', async () => {
    vi.spyOn(pb.collection('profiles'), 'getFirstListItem').mockResolvedValue({
      id: 'profile00000001',
      collectionId: 'x',
      collectionName: 'profiles',
      owner: 'testuser0000001',
      modified_at: 1,
      deleted: false,
      birth_year: 1990,
      sex: 'female',
      height_cm: 170,
      activity: 'light',
      goal: 'maintain',
      pace_kg_week: 0,
      show_calories: true,
      no_numbers: false,
      activity_adjust: 'off',
      macro_mode: 'grams',
      sources: null,
      onboarded: true,
    });
    const id = signInForTest({ onboarded: false });
    renderAt('/');
    expect(await screen.findByRole('heading', { level: 1, name: 'Heute' })).toBeInTheDocument();
    expect(isOnboardedCached(id)).toBe(true);
  });

  it('shows the app when the profile cannot be loaded (offline)', async () => {
    vi.spyOn(pb.collection('profiles'), 'getFirstListItem').mockRejectedValue(
      new ClientResponseError({ status: 0, response: {} }),
    );
    signInForTest({ onboarded: false });
    renderAt('/');
    expect(await screen.findByRole('heading', { level: 1, name: 'Heute' })).toBeInTheDocument();
  });

  it('redirects signed-in users away from the login page', async () => {
    signInForTest();
    const router = renderAt('/login');
    expect(await screen.findByRole('heading', { level: 1, name: 'Heute' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
  });

  it('signs out from the settings page', async () => {
    signInForTest();
    const router = renderAt('/einstellungen');
    await userEvent.click(await screen.findByRole('button', { name: 'Abmelden' }));
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe('');
    expect(currentUser()).toBeNull();
  });
});

describe('login form', () => {
  it('shows German validation messages', async () => {
    renderAt('/login');
    await userEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
    expect(screen.getByText('Bitte gib deine E-Mail-Adresse ein.')).toBeInTheDocument();
    expect(screen.getByText('Bitte gib dein Passwort ein.')).toBeInTheDocument();
  });

  it('shows a German message for wrong credentials', async () => {
    vi.spyOn(pb.collection('users'), 'authWithPassword').mockRejectedValue(
      new ClientResponseError({ status: 400, response: { message: 'Failed to authenticate.' } }),
    );
    renderAt('/login');
    await userEvent.type(screen.getByLabelText('E-Mail-Adresse'), 'a@b.de');
    await userEvent.type(screen.getByLabelText('Passwort'), 'falsch-falsch');
    await userEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
    expect(await screen.findByText('E-Mail-Adresse oder Passwort ist falsch.')).toBeInTheDocument();
  });
});

describe('register form', () => {
  it('pre-fills the invite code from the link', () => {
    renderAt('/registrieren?code=ABCD234567');
    expect(screen.getByLabelText('Einladungscode')).toHaveValue('ABCD234567');
    expect(screen.getByText(/Du wurdest eingeladen/)).toBeInTheDocument();
  });

  it('validates name, email and password length in German', async () => {
    renderAt('/registrieren');
    await userEvent.type(screen.getByLabelText('E-Mail-Adresse'), 'kein-at');
    await userEvent.type(screen.getByLabelText('Passwort'), 'kurz');
    await userEvent.click(screen.getByRole('button', { name: 'Konto erstellen' }));
    expect(screen.getByText('Bitte gib deinen Namen ein.')).toBeInTheDocument();
    expect(screen.getByText('Bitte gib eine gültige E-Mail-Adresse ein.')).toBeInTheDocument();
    expect(
      screen.getByText('Das Passwort muss mindestens 8 Zeichen lang sein.'),
    ).toBeInTheDocument();
  });
});

describe('session helpers', () => {
  it('builds safe redirects', () => {
    expect(loginRedirect('/', '')).toBe('/login');
    expect(loginRedirect('/einstellungen/ziele', '?x=1')).toBe(
      '/login?next=%2Feinstellungen%2Fziele%3Fx%3D1',
    );
    expect(safeNext('/vorlagen')).toBe('/vorlagen');
    expect(safeNext('//evil.example')).toBe('/');
    expect(safeNext('https://evil.example')).toBe('/');
    expect(safeNext(null)).toBe('/');
  });

  it('validates credentials', () => {
    expect(validateCredentials({ email: 'a@b.de', password: 'x' }, 'login')).toEqual({});
    expect(validateCredentials({ email: 'a@b.de', password: 'x', name: 'A' }, 'register')).toEqual({
      password: 'Das Passwort muss mindestens 8 Zeichen lang sein.',
    });
  });

  it('maps API errors to German messages', () => {
    expect(authErrors(new ClientResponseError({ status: 0 }), 'login')).toEqual({
      form: 'Keine Verbindung zum Server. Bitte prüfe deine Internetverbindung.',
    });
    expect(authErrors(new ClientResponseError({ status: 429 }), 'register').form).toMatch(
      /Zu viele Versuche/,
    );
    const invite = new ClientResponseError({
      status: 400,
      response: {
        message: 'Dieser Einladungscode ist abgelaufen.',
        data: {
          invite_code: { code: 'expired', message: 'Dieser Einladungscode ist abgelaufen.' },
        },
      },
    });
    expect(authErrors(invite, 'register')).toEqual({
      invite_code: 'Dieser Einladungscode ist abgelaufen.',
    });
    const english = new ClientResponseError({
      status: 400,
      response: { data: { email: { code: 'validation_x', message: 'Invalid value.' } } },
    });
    expect(authErrors(english, 'register')).toEqual({
      form: 'Etwas ist schiefgelaufen. Bitte versuche es erneut.',
    });
  });

  it('logout clears the session', async () => {
    signInForTest();
    expect(currentUser()?.id).toBe('testuser0000001');
    await logout();
    expect(currentUser()).toBeNull();
  });
});
