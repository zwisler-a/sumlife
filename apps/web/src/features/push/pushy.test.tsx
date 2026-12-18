// Pushy channel in Einstellungen → Erinnerungen (ADR pending-pushy-channel): opt-in toggle,
// editable topic with validation, test message, and a usable page without VAPID keys.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '../../data/session';
import type * as ApiModule from '../../api/sumlife';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { isValidPushyTopic, type PushySettings } from '@sumlife/shared';
import { ToastProvider } from '../../components/ui';
import { sessionManager } from '../../data';
import * as api from '../../api/sumlife';
import RemindersPage from './RemindersPage';
import { currentTimeZone } from './pushClient';

vi.mock('../../data/session', async (importOriginal) => {
  const mod = await importOriginal<typeof SessionModule>();
  const { FakeRemote, FakeServer } = await import('../../data/testing');
  const server = new FakeServer();
  const manager = new mod.SessionManager((userId) =>
    mod.createSession(userId, new FakeRemote(server, userId)),
  );
  return { ...mod, sessionManager: () => manager };
});

vi.mock('../../api/sumlife', async (importOriginal) => {
  const mod = await importOriginal<typeof ApiModule>();
  return {
    ...mod,
    fetchPushConfig: vi.fn(),
    savePushSubscription: vi.fn(),
    deletePushSubscription: vi.fn(),
    sendTestPush: vi.fn(),
    fetchPushySettings: vi.fn(),
    savePushySettings: vi.fn(),
  };
});

const TZ = currentTimeZone();

function settings(patch: Partial<PushySettings> = {}): PushySettings {
  return {
    available: true,
    enabled: false,
    topic: '/sumlife/anna',
    default_topic: '/sumlife/anna',
    tz: '',
    ...patch,
  };
}

/** Server stand-in: POST stores what it gets (empty topic → default), like push.pb.js. */
function fakeServer(initial: PushySettings) {
  let current = initial;
  vi.mocked(api.fetchPushySettings).mockImplementation(async () => current);
  vi.mocked(api.savePushySettings).mockImplementation(async (body) => {
    current = {
      ...current,
      enabled: body.enabled,
      topic: body.topic || current.default_topic,
      tz: body.tz,
    };
    return current;
  });
  return () => current;
}

/** A browser with Push APIs and no subscription. */
function stubPushApis() {
  const registration = { pushManager: { getSubscription: async () => null } };
  vi.stubGlobal('PushManager', function PushManager() {});
  vi.stubGlobal('Notification', { permission: 'default', requestPermission: vi.fn() });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { ready: Promise.resolve(registration) },
  });
}

let userNo = 0;
beforeEach(async () => {
  userNo += 1;
  await sessionManager().setUser(`pushyuser000${String(userNo).padStart(3, '0')}`);
  vi.mocked(api.fetchPushConfig).mockResolvedValue({ enabled: true, public_key: 'x', pushy: true });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  vi.clearAllMocks();
  await sessionManager().setUser(null);
});

function renderPage() {
  return render(
    <ToastProvider>
      <MemoryRouter>
        <RemindersPage />
      </MemoryRouter>
    </ToastProvider>,
  );
}

describe('topic validation (shared)', () => {
  it('matches the server rules', () => {
    expect(isValidPushyTopic('/sumlife/anna')).toBe(true);
    expect(isValidPushyTopic('/a/b.c_d-e')).toBe(true);
    expect(isValidPushyTopic(`/${'a'.repeat(254)}`)).toBe(true);
    for (const t of ['sumlife', '/', '//a', '/a/', '/a b', '/a*', '/ö', `/${'a'.repeat(255)}`]) {
      expect(isValidPushyTopic(t), t).toBe(false);
    }
  });
});

describe('Pushy card', () => {
  it('is hidden when the server has no PUSHY_URL', async () => {
    fakeServer(settings({ available: false }));
    renderPage();
    await waitFor(() => expect(api.fetchPushySettings).toHaveBeenCalled());
    expect(await screen.findByText('Noch keine Erinnerungen.')).toBeInTheDocument();
    expect(screen.queryByTestId('pushy-card')).not.toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Über Pushy senden' })).not.toBeInTheDocument();
  });

  it('opts in with the default topic and the device time zone, then tests and opts out', async () => {
    const server = fakeServer(settings());
    vi.mocked(api.sendTestPush).mockResolvedValue({ sent: 1, failed: 0, pushy: 'sent' });
    const user = userEvent.setup();
    renderPage();

    const toggle = await screen.findByRole('switch', { name: 'Über Pushy senden' });
    expect(toggle).not.toBeChecked();
    expect(screen.getByLabelText('Pushy-Thema')).toHaveValue('/sumlife/anna');
    expect(screen.queryByRole('button', { name: 'Testmitteilung über Pushy senden' })).toBeNull();

    await user.click(toggle);
    expect(await screen.findByText('Erinnerungen kommen jetzt auch über Pushy.')).toBeVisible();
    expect(api.savePushySettings).toHaveBeenLastCalledWith({
      enabled: true,
      topic: '/sumlife/anna',
      tz: TZ,
    });
    expect(server()).toMatchObject({ enabled: true, tz: TZ });
    expect(screen.getByRole('switch', { name: 'Über Pushy senden' })).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Testmitteilung über Pushy senden' }));
    expect(await screen.findByText('Testmitteilung über Pushy gesendet.')).toBeVisible();
    expect(api.sendTestPush).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('switch', { name: 'Über Pushy senden' }));
    expect(await screen.findByText('Pushy ist aus.')).toBeVisible();
    expect(server().enabled).toBe(false);
  });

  it('edits the topic: invalid input is refused, a valid one is saved, default restorable', async () => {
    const server = fakeServer(settings({ enabled: true, tz: TZ }));
    const user = userEvent.setup();
    renderPage();
    const input = await screen.findByLabelText('Pushy-Thema');
    const save = screen.getByRole('button', { name: 'Thema speichern' });
    expect(save).toBeDisabled(); // unchanged

    await user.clear(input);
    await user.type(input, 'kein slash');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText(/Ungültiges Thema/)).toBeVisible();
    expect(save).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Über Pushy senden' })).toBeDisabled();

    await user.clear(input);
    await user.type(input, '/familie/anna');
    expect(input).not.toHaveAttribute('aria-invalid');
    await user.click(save);
    expect(await screen.findByText('Pushy-Thema gespeichert.')).toBeVisible();
    expect(server().topic).toBe('/familie/anna');
    expect(api.savePushySettings).toHaveBeenLastCalledWith({
      enabled: true,
      topic: '/familie/anna',
      tz: TZ,
    });

    await user.click(screen.getByRole('button', { name: 'Standardthema verwenden' }));
    expect(input).toHaveValue('/sumlife/anna');
    await user.click(screen.getByRole('button', { name: 'Thema speichern' }));
    await waitFor(() => expect(server().topic).toBe('/sumlife/anna'));
  });

  it('follows a changed device time zone for an enabled channel', async () => {
    const server = fakeServer(settings({ enabled: true, tz: 'Pacific/Chatham' }));
    renderPage();
    await waitFor(() => expect(server().tz).toBe(TZ));
    expect(api.savePushySettings).toHaveBeenCalledWith({
      enabled: true,
      topic: '/sumlife/anna',
      tz: TZ,
    });
  });

  it('reports a failed Pushy test and a failed save', async () => {
    fakeServer(settings({ enabled: true, tz: TZ }));
    vi.mocked(api.sendTestPush).mockResolvedValue({ sent: 1, failed: 1, pushy: 'failed' });
    const user = userEvent.setup();
    renderPage();
    await user.click(
      await screen.findByRole('button', { name: 'Testmitteilung über Pushy senden' }),
    );
    expect(await screen.findByText('Pushy hat die Testmitteilung nicht angenommen.')).toBeVisible();

    vi.mocked(api.savePushySettings).mockRejectedValueOnce(new Error('503'));
    await user.click(screen.getByRole('switch', { name: 'Über Pushy senden' }));
    expect(
      await screen.findByText(
        'Die Pushy-Einstellungen konnten nicht gespeichert werden. Bitte versuche es erneut.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('switch', { name: 'Über Pushy senden' })).toBeChecked();
  });
});

describe('Erinnerungen without VAPID keys', () => {
  it('stays usable with Pushy: no VAPID hint, Pushy card and reminders are there', async () => {
    stubPushApis();
    vi.mocked(api.fetchPushConfig).mockResolvedValue({
      enabled: false,
      public_key: '',
      pushy: true,
    });
    fakeServer(settings());
    const user = userEvent.setup();
    renderPage();

    const status = await screen.findByTestId('push-status');
    await waitFor(() => expect(status).toHaveAttribute('data-status', 'not-configured'));
    await waitFor(() =>
      expect(status).toHaveTextContent(
        'Browser-Mitteilungen sind auf diesem Server nicht eingerichtet. Erinnerungen kannst du über Pushy erhalten.',
      ),
    );
    expect(status).not.toHaveTextContent('VAPID');
    expect(await screen.findByRole('switch', { name: 'Über Pushy senden' })).toBeEnabled();

    // reminders can still be added
    await user.click(screen.getByRole('button', { name: 'Erinnerung hinzufügen' }));
    expect(await screen.findByTestId('reminder')).toBeInTheDocument();
  });

  it('keeps the VAPID hint when Pushy is not available either', async () => {
    stubPushApis();
    vi.mocked(api.fetchPushConfig).mockResolvedValue({ enabled: false, public_key: '' });
    fakeServer(settings({ available: false }));
    renderPage();
    const status = await screen.findByTestId('push-status');
    await waitFor(() => expect(status).toHaveTextContent('VAPID-Schlüssel'));
  });
});
