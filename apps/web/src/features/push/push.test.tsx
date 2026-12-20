import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '../../data/session';
import type * as ApiModule from '../../api/sumlife';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { ReminderRecord } from '@sumlife/shared';
import { ToastProvider } from '../../components/ui';
import { sessionManager } from '../../data';
import * as api from '../../api/sumlife';
import {
  currentTimeZone,
  detectPlatform,
  enablePush,
  disablePush,
  pushApisAvailable,
  PUSH_OWNER_KEY,
  refreshPushSubscription,
  releasePushSubscription,
  subscriptionToRequest,
  urlBase64ToUint8Array,
} from './pushClient';
import {
  DEFAULT_REMINDER_TIME,
  addReminder,
  normalizeLabel,
  removeReminder,
  sortedReminders,
  updateReminder,
} from './reminders';
import { unsupportedStatus } from './usePushDevice';
import RemindersPage from './RemindersPage';
import { pb } from '../../api/pocketbase';
import { currentUser, logout } from '../auth/session';
import { resetSession, signInForTest } from '../../test/auth';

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
    // Pushy card (PushyCard.tsx, tested in pushy.test.tsx): unavailable here
    fetchPushySettings: vi.fn(() => Promise.reject(new Error('offline'))),
    savePushySettings: vi.fn(),
  };
});

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP_MODE =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

const VAPID_KEY =
  'BIE-w-oJy9oEUx7pAyg36M_yuyEuXLoWrCbXhEWXMN8lMr1cHvPm0zw7lJcpDAio01BZ4QCdFF8h-gyfncaIKbA';

const noMedia = () => ({ matches: false });

describe('platform detection (iOS note)', () => {
  it('detects iPhone, iPad in desktop mode and standalone apps', () => {
    expect(detectPlatform({ userAgent: IPHONE, maxTouchPoints: 5 }, noMedia)).toEqual({
      ios: true,
      standalone: false,
    });
    expect(detectPlatform({ userAgent: IPAD_DESKTOP_MODE, maxTouchPoints: 5 }, noMedia).ios).toBe(
      true,
    );
    // a real Mac has no touch points
    expect(detectPlatform({ userAgent: IPAD_DESKTOP_MODE, maxTouchPoints: 0 }, noMedia).ios).toBe(
      false,
    );
    expect(detectPlatform({ userAgent: ANDROID, maxTouchPoints: 5 }, noMedia).ios).toBe(false);
    expect(
      detectPlatform({ userAgent: IPHONE, maxTouchPoints: 5, standalone: true }, noMedia)
        .standalone,
    ).toBe(true);
    expect(
      detectPlatform({ userAgent: ANDROID, maxTouchPoints: 5 }, () => ({ matches: true }))
        .standalone,
    ).toBe(true);
  });

  it('tells iOS users in Safari to install the app first', () => {
    expect(unsupportedStatus({ ios: true, standalone: false })).toBe('ios-install');
    expect(unsupportedStatus({ ios: true, standalone: true })).toBe('unsupported');
    expect(unsupportedStatus({ ios: false, standalone: false })).toBe('unsupported');
  });
});

describe('push client helpers', () => {
  it('decodes the VAPID key to the 65-byte uncompressed point', () => {
    const bytes = urlBase64ToUint8Array(VAPID_KEY);
    expect(bytes).toHaveLength(65);
    expect(bytes[0]).toBe(4);
    expect(Array.from(urlBase64ToUint8Array('AQID'))).toEqual([1, 2, 3]);
    expect(Array.from(urlBase64ToUint8Array('-_8'))).toEqual([251, 255]);
  });

  it('builds the subscribe request from a PushSubscription', () => {
    const sub = {
      toJSON: () => ({
        endpoint: 'https://push.example/1',
        expirationTime: null,
        keys: { p256dh: 'pk', auth: 'au' },
      }),
    };
    expect(subscriptionToRequest(sub, 'Europe/Berlin')).toEqual({
      endpoint: 'https://push.example/1',
      keys: { p256dh: 'pk', auth: 'au' },
      tz: 'Europe/Berlin',
    });
  });

  it('reports the device time zone', () => {
    expect(currentTimeZone()).toMatch(/\w/);
  });

  it('detects missing push APIs', () => {
    expect(pushApisAvailable({}, {})).toBe(false);
    expect(pushApisAvailable({ PushManager: 1, Notification: 1 }, { serviceWorker: {} })).toBe(
      true,
    );
  });
});

describe('enable / disable push', () => {
  let subscription: {
    endpoint: string;
    options: { applicationServerKey: ArrayBuffer | null };
    toJSON: () => unknown;
    unsubscribe: ReturnType<typeof vi.fn>;
  } | null;
  let permission: NotificationPermission;
  const subscribe = vi.fn();
  const getRegistration = vi.fn();

  beforeEach(() => {
    subscription = null;
    permission = 'default';
    subscribe.mockReset();
    subscribe.mockImplementation(async () => {
      subscription = {
        endpoint: 'https://push.example/abc',
        options: { applicationServerKey: null },
        toJSON: () => ({
          endpoint: 'https://push.example/abc',
          keys: { p256dh: 'pk', auth: 'au' },
        }),
        unsubscribe: vi.fn(async () => {
          subscription = null;
          return true;
        }),
      };
      return subscription;
    });
    const registration = {
      pushManager: { subscribe, getSubscription: async () => subscription },
    };
    getRegistration.mockReset();
    getRegistration.mockResolvedValue(registration);
    vi.stubGlobal('PushManager', function PushManager() {});
    vi.stubGlobal('Notification', {
      get permission() {
        return permission;
      },
      requestPermission: vi.fn(async () => permission),
    });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve(registration), getRegistration },
    });
    vi.mocked(api.fetchPushConfig).mockResolvedValue({ enabled: true, public_key: VAPID_KEY });
    vi.mocked(api.savePushSubscription).mockResolvedValue();
    vi.mocked(api.deletePushSubscription).mockResolvedValue();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'serviceWorker');
    vi.clearAllMocks();
    resetSession();
  });

  it('explicit sign-out removes the subscription on the server and in the browser', async () => {
    // ADR-0067: otherwise the device keeps receiving the signed-out user's reminders and
    // weekly summary (personal data) after sign-out.
    signInForTest({ id: 'userA0000000001' });
    permission = 'granted';
    await enablePush();
    expect(localStorage.getItem(PUSH_OWNER_KEY)).toBe('userA0000000001');
    let tokenAtDelete: string | null = null;
    vi.mocked(api.deletePushSubscription).mockImplementation(async () => {
      tokenAtDelete = pb.authStore.token;
    });
    await logout();
    expect(api.deletePushSubscription).toHaveBeenCalledWith('https://push.example/abc');
    // the server call ran with the signed-out user's token (only the owner may delete the row)
    expect(tokenAtDelete).toBeTruthy();
    expect(subscription).toBeNull();
    expect(localStorage.getItem(PUSH_OWNER_KEY)).toBeNull();
    expect(currentUser()).toBeNull();
  });

  it('sign-out still unsubscribes and completes when the server is unreachable or hangs', async () => {
    signInForTest({ id: 'userA0000000001' });
    permission = 'granted';
    await enablePush();
    const sub = subscription!;
    vi.mocked(api.deletePushSubscription).mockRejectedValue(new Error('offline'));
    await logout();
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
    expect(currentUser()).toBeNull();

    signInForTest({ id: 'userA0000000001' });
    await enablePush();
    vi.mocked(api.deletePushSubscription).mockImplementation(() => new Promise(() => {}));
    await releasePushSubscription(20);
    expect(subscription).toBeNull();
  });

  it('sign-out without a push subscription or push APIs does nothing', async () => {
    signInForTest();
    await logout();
    expect(api.deletePushSubscription).not.toHaveBeenCalled();
    getRegistration.mockClear();
    vi.unstubAllGlobals();
    await expect(releasePushSubscription()).resolves.toBeUndefined();
    expect(getRegistration).not.toHaveBeenCalled();
  });

  it('unsubscribes a subscription left by a different account instead of moving it', async () => {
    // userA's session expired (auth store cleared, no explicit sign-out), userB signs in and
    // never turns push on: the device must not keep or take over userA's subscription.
    signInForTest({ id: 'userA0000000001' });
    permission = 'granted';
    await enablePush();
    vi.mocked(api.savePushSubscription).mockClear();
    pb.authStore.clear();
    signInForTest({ id: 'userB0000000002' });
    await expect(refreshPushSubscription('userB0000000002')).resolves.toBe(false);
    expect(api.savePushSubscription).not.toHaveBeenCalled();
    expect(subscription).toBeNull();
    expect(localStorage.getItem(PUSH_OWNER_KEY)).toBeNull();
  });

  it('refresh keeps the own subscription and claims one without an owner marker', async () => {
    signInForTest({ id: 'userA0000000001' });
    permission = 'granted';
    await enablePush();
    await expect(refreshPushSubscription('userA0000000001')).resolves.toBe(true);
    expect(subscription).not.toBeNull();
    // stored before ADR-0067: no marker → claimed by the signed-in user
    localStorage.removeItem(PUSH_OWNER_KEY);
    await expect(refreshPushSubscription('userA0000000001')).resolves.toBe(true);
    expect(localStorage.getItem(PUSH_OWNER_KEY)).toBe('userA0000000001');
  });

  it('subscribes with the server key and stores the subscription with the time zone', async () => {
    permission = 'granted';
    await expect(enablePush()).resolves.toBe('enabled');
    expect(subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_KEY),
    });
    expect(api.savePushSubscription).toHaveBeenCalledWith({
      endpoint: 'https://push.example/abc',
      keys: { p256dh: 'pk', auth: 'au' },
      tz: currentTimeZone(),
    });
    // refresh re-sends the existing subscription
    vi.mocked(api.savePushSubscription).mockClear();
    await expect(refreshPushSubscription()).resolves.toBe(true);
    expect(api.savePushSubscription).toHaveBeenCalledOnce();
    // disable unsubscribes in the browser and on the server
    await disablePush();
    expect(api.deletePushSubscription).toHaveBeenCalledWith('https://push.example/abc');
    expect(subscription).toBeNull();
  });

  it('stops when permission is denied or the server has no VAPID keys', async () => {
    permission = 'denied';
    await expect(enablePush()).resolves.toBe('denied');
    expect(subscribe).not.toHaveBeenCalled();
    vi.mocked(api.fetchPushConfig).mockResolvedValue({ enabled: false, public_key: '' });
    await expect(enablePush()).resolves.toBe('not_configured');
    expect(api.savePushSubscription).not.toHaveBeenCalled();
  });

  it('does not refresh without permission or subscription', async () => {
    permission = 'granted';
    await expect(refreshPushSubscription()).resolves.toBe(false);
    permission = 'default';
    await expect(refreshPushSubscription()).resolves.toBe(false);
    expect(api.savePushSubscription).not.toHaveBeenCalled();
  });
});

const reminder = (over: Partial<ReminderRecord>): ReminderRecord => ({
  id: 'r'.padEnd(15, '0'),
  owner: 'u'.padEnd(15, '0'),
  modified_at: 1,
  deleted: false,
  label: '',
  local_time: '07:00',
  enabled: true,
  ...over,
});

describe('reminders at chosen times (ACC-8)', () => {
  it('lists non-deleted reminders by time, several at the same time allowed', () => {
    const list = sortedReminders([
      reminder({ id: 'a'.repeat(15), local_time: '18:30' }),
      reminder({ id: 'b'.repeat(15), local_time: '08:00', label: 'Tabletten' }),
      reminder({ id: 'c'.repeat(15), local_time: '07:00', deleted: true }),
      reminder({ id: 'd'.repeat(15), local_time: '08:00' }),
    ]);
    expect(list.map((r) => [r.local_time, r.label])).toEqual([
      ['08:00', 'Tabletten'],
      ['08:00', ''],
      ['18:30', ''],
    ]);
    expect(sortedReminders([])).toEqual([]);
  });

  it('adds, updates and removes reminders through the repository', async () => {
    const records: ReminderRecord[] = [];
    let n = 0;
    const repo = {
      put: vi.fn(async (input: Partial<ReminderRecord>) => {
        n += 1;
        const r = reminder({ ...input, id: String(n).padEnd(15, 'x') });
        records.push(r);
        return r;
      }),
      update: vi.fn(async (id: string, patch: Partial<ReminderRecord>) => {
        const r = records.find((x) => x.id === id)!;
        Object.assign(r, patch);
        return r;
      }),
      softDelete: vi.fn(async (id: string) => {
        records.find((x) => x.id === id)!.deleted = true;
      }),
    };
    const first = await addReminder(repo);
    expect(repo.put).toHaveBeenCalledWith({
      label: '',
      local_time: DEFAULT_REMINDER_TIME,
      enabled: true,
    });
    await addReminder(repo, { local_time: '21:00', label: '  Spätrunde  ' });
    expect(records[1]).toMatchObject({ local_time: '21:00', label: 'Spätrunde' });

    await updateReminder(repo, first.id, { local_time: '25:99' });
    expect(records[0]!.local_time).toBe(DEFAULT_REMINDER_TIME);
    await updateReminder(repo, first.id, { local_time: '06:45', label: 'Start' });
    expect(records[0]).toMatchObject({ local_time: '06:45', label: 'Start' });
    await removeReminder(repo, first.id);
    expect(sortedReminders(records).map((r) => r.local_time)).toEqual(['21:00']);
    expect(normalizeLabel('x'.repeat(80))).toHaveLength(60);
  });
});

describe('RemindersPage', () => {
  let userNo = 0;
  beforeEach(async () => {
    userNo += 1;
    await sessionManager().setUser(`pushuser0000${String(userNo).padStart(3, '0')}`);
  });
  afterEach(async () => {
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

  it('shows the iOS note, the weekly summary and the unsupported state in jsdom', async () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Erinnerungen', level: 1 })).toBeInTheDocument();
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent('Hinweis für iPhone und iPad');
    expect(note).toHaveTextContent('Zum Home-Bildschirm');
    expect(screen.getByText(/Jeden Montag um 8:00 Uhr kommt „Deine Woche“/)).toBeInTheDocument();
    // jsdom has no PushManager
    expect(await screen.findByTestId('push-status')).toHaveAttribute('data-status', 'unsupported');
  });

  it('adds reminders at chosen times with an optional label (stored locally for sync)', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('Noch keine Erinnerungen.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Erinnerung hinzufügen' }));
    const row = await screen.findByTestId('reminder');
    const toggle = within(row).getByRole('switch', { name: 'Erinnerung 1 aktiv' });
    const time = within(row).getByLabelText('Uhrzeit für Erinnerung 1');
    expect(toggle).toBeChecked();
    expect(time).toHaveValue('12:00');

    const repo = sessionManager().get()!.repo('reminders');
    await waitFor(async () =>
      expect(await repo.query()).toEqual([
        expect.objectContaining({ label: '', local_time: '12:00', enabled: true }),
      ]),
    );
    expect((await repo.query())[0]).not.toHaveProperty('meal');
    // jsdom does not emulate typing into time inputs; set the value like a picker would
    fireEvent.change(time, { target: { value: '13:05' } });
    await waitFor(async () =>
      expect((await repo.query()).map((r) => r.local_time)).toEqual(['13:05']),
    );
    const label = within(row).getByLabelText('Bezeichnung für Erinnerung 1');
    await user.type(label, 'Nach dem Training');
    await user.tab();
    await waitFor(async () => expect((await repo.query())[0]!.label).toBe('Nach dem Training'));
    // the row is now named by its label
    await user.click(await within(row).findByRole('switch', { name: 'Nach dem Training aktiv' }));
    await waitFor(async () => expect((await repo.query())[0]!.enabled).toBe(false));

    // a second reminder; rows are sorted by time
    await user.click(screen.getByRole('button', { name: 'Erinnerung hinzufügen' }));
    await waitFor(() => expect(screen.getAllByTestId('reminder')).toHaveLength(2));
    await waitFor(() =>
      expect(
        screen.getAllByLabelText(/^Uhrzeit für/).map((el) => (el as HTMLInputElement).value),
      ).toEqual(['12:00', '13:05']),
    );
    await user.click(screen.getByRole('button', { name: 'Nach dem Training löschen' }));
    await waitFor(async () => expect(await repo.query()).toHaveLength(1));
    expect((await repo.query())[0]).toMatchObject({ local_time: '12:00', label: '' });
  });
});
