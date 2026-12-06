import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '../../data/session';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { HealthRawPayload, HealthSources } from '@sumlife/shared';
import { healthRecordId } from '@sumlife/shared';
import { ToastProvider } from '../../components/ui';
import { sessionManager, type DataSession } from '../../data';
import SettingsPage from '../settings/SettingsPage';
import { getHealthBridge, getShellBridge, isAndroidShell, type HealthStatus } from './bridge';
import HealthConnectPage, { defaultSourcesAfterGrant } from './HealthConnectPage';
import { HealthConnectAutoSync } from './HealthConnectAutoSync';
import { importHealthPayload, syncHealthConnect } from './importer';
import { healthSyncStore } from './sync';

vi.mock('../../data/session', async (importOriginal) => {
  const mod = await importOriginal<typeof SessionModule>();
  const { FakeRemote, FakeServer } = await import('../../data/testing');
  const server = new FakeServer();
  const manager = new mod.SessionManager((userId) =>
    mod.createSession(userId, new FakeRemote(server, userId)),
  );
  return { ...mod, sessionManager: () => manager };
});

let userNo = 0;
let userId = '';

const DAY_MS = 86_400_000;
const measured = new Date(2026, 11, 5, 7, 30).getTime();

function payload(overrides: Partial<HealthRawPayload> = {}): HealthRawPayload {
  return {
    read_at: 1_765_000_000_000,
    days: [{ date: '2026-12-05', steps: 8123, active_kcal: 420.4, total_kcal: 2480 }],
    weights: [{ id: 'hc-w-1', time: measured, kg: 81.25, origin: 'com.starfit' }],
    body_fat: [{ id: 'hc-f-1', time: measured, pct: 21.7, origin: 'com.starfit' }],
    lean_mass: [],
    bone_mass: [],
    exercises: [
      {
        id: 'hc-e-1',
        start: measured - DAY_MS,
        end: measured - DAY_MS + 3_600_000,
        type: 'running',
        kcal: 550,
        distance_m: 9800,
        origin: 'com.garmin.android.apps.connectmobile',
      },
    ],
    ...overrides,
  };
}

const BOTH: HealthSources = { weight: 'health_connect', activity: 'health_connect' };

/** Fake of the native SumlifeHealth/SumlifeShell plugins behind `window.Capacitor`. */
function installFakeShell(
  options: { status?: Partial<HealthStatus>; payload?: HealthRawPayload } = {},
) {
  const status: HealthStatus = {
    availability: 'available',
    permissions: ['weight', 'body_fat', 'steps', 'active_calories', 'total_calories', 'exercise'],
    background: true,
    lastSyncAt: null,
    lastError: '',
    configured: false,
    ...options.status,
  };
  const calls: { plugin: string; method: string; options: unknown }[] = [];
  const handlers: Record<string, (o: Record<string, unknown>) => unknown> = {
    'SumlifeHealth.getStatus': () => status,
    'SumlifeHealth.requestHealthPermissions': () => {
      status.permissions = ['weight', 'steps'];
      return status;
    },
    'SumlifeHealth.configure': () => undefined,
    'SumlifeHealth.read': () => options.payload ?? payload(),
    'SumlifeHealth.commit': (o) => {
      status.lastSyncAt = o.readAt as number;
    },
    'SumlifeHealth.listOrigins': () => ({
      origins: [
        { package: 'com.starfit', label: 'Starfit', types: ['weight'] },
        {
          package: 'com.garmin.android.apps.connectmobile',
          label: 'Garmin Connect',
          types: ['weight', 'activity'],
        },
      ],
    }),
    'SumlifeHealth.openHealthConnect': () => undefined,
    'SumlifeHealth.syncInBackground': () => undefined,
    'SumlifeShell.getServerUrl': () => ({ url: 'https://sumlife.example.de' }),
    'SumlifeShell.resetServer': () => undefined,
  };
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    PluginHeaders: [{ name: 'SumlifeHealth' }, { name: 'SumlifeShell' }],
    nativePromise: (plugin: string, method: string, o: Record<string, unknown> = {}) => {
      calls.push({ plugin, method, options: o });
      const handler = handlers[`${plugin}.${method}`];
      if (!handler) return Promise.reject(new Error(`not implemented: ${plugin}.${method}`));
      return Promise.resolve(handler(o));
    },
  };
  return { status, calls };
}

function session(): DataSession {
  const s = sessionManager().get();
  if (!s) throw new Error('no session');
  return s;
}

async function putProfile(sources: HealthSources | null) {
  return session().repo('profiles').put({
    birth_year: 1985,
    sex: 'male',
    height_cm: 180,
    activity: 'moderate',
    goal: 'lose',
    pace_kg_week: 0.5,
    show_calories: true,
    no_numbers: false,
    activity_adjust: 'off',
    macro_mode: 'grams',
    sources,
    onboarded: true,
    target_weight_kg: 0,
    water_goal_ml: 0,
    diet_prefs: null,
    training_days: false,
    day_type_overrides: null,
  });
}

function renderWithRouter(ui: React.ReactNode) {
  return render(
    <ToastProvider>
      <MemoryRouter>{ui}</MemoryRouter>
    </ToastProvider>,
  );
}

beforeEach(async () => {
  userNo += 1;
  userId = `hcuser000${String(userNo).padStart(6, '0')}`;
  healthSyncStore.reset();
  await sessionManager().setUser(userId);
});

afterEach(async () => {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  await sessionManager().setUser(null);
});

describe('bridge', () => {
  it('is absent in a normal browser', () => {
    expect(isAndroidShell()).toBe(false);
    expect(getHealthBridge()).toBeNull();
    expect(getShellBridge()).toBeNull();
  });

  it('is absent when the native plugin is not registered', () => {
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      PluginHeaders: [],
      nativePromise: () => Promise.resolve(),
    };
    expect(getHealthBridge()).toBeNull();
  });

  it('calls the native plugin methods inside the shell', async () => {
    const { calls } = installFakeShell();
    const bridge = getHealthBridge()!;
    expect(isAndroidShell()).toBe(true);
    await bridge.commit({ readAt: 42 });
    expect(calls).toEqual([{ plugin: 'SumlifeHealth', method: 'commit', options: { readAt: 42 } }]);
    expect(await getShellBridge()!.getServerUrl()).toEqual({ url: 'https://sumlife.example.de' });
  });
});

describe('importHealthPayload', () => {
  it('writes weight, activity day and workout through the repositories', async () => {
    const counts = await importHealthPayload(session().repo, userId, payload(), BOTH);
    expect(counts).toEqual({ created: 3, updated: 0, skipped: 0 });
    const [weight] = await session().repo('weight_entries').query();
    expect(weight).toMatchObject({
      id: healthRecordId(userId, 'weight_entries', 'hc:hc-w-1'),
      weight_kg: 81.25,
      body_fat_pct: 21.7,
      source: 'health_connect',
      external_id: 'hc:hc-w-1',
      owner: userId,
    });
    const [day] = await session().repo('activity_days').query();
    expect(day).toMatchObject({ date: '2026-12-05', steps: 8123, active_kcal: 420 });
    const [workout] = await session().repo('workouts').query();
    expect(workout).toMatchObject({ type: 'running', kcal: 550, distance_m: 9800 });
  });

  it('dedupes repeated imports and updates changed values', async () => {
    await importHealthPayload(session().repo, userId, payload(), BOTH);
    expect(await importHealthPayload(session().repo, userId, payload(), BOTH)).toEqual({
      created: 0,
      updated: 0,
      skipped: 3,
    });
    const changed = payload({
      days: [{ date: '2026-12-05', steps: 12000, active_kcal: 600, total_kcal: 2700 }],
    });
    expect(await importHealthPayload(session().repo, userId, changed, BOTH)).toEqual({
      created: 0,
      updated: 1,
      skipped: 2,
    });
    expect(await session().repo('activity_days').query()).toHaveLength(1);
    expect((await session().repo('activity_days').query())[0]?.steps).toBe(12000);
  });

  it('does not bring back an entry the user deleted', async () => {
    await importHealthPayload(session().repo, userId, payload(), BOTH);
    const [weight] = await session().repo('weight_entries').query();
    await session().repo('weight_entries').softDelete(weight!.id);
    await importHealthPayload(session().repo, userId, payload(), BOTH);
    expect(await session().repo('weight_entries').query()).toHaveLength(0);
  });

  it('respects one source per data type (INT-5)', async () => {
    await importHealthPayload(session().repo, userId, payload(), {
      weight: 'manual',
      activity: 'health_connect',
    });
    expect(await session().repo('weight_entries').query()).toHaveLength(0);
    expect(await session().repo('activity_days').query()).toHaveLength(1);
  });
});

describe('syncHealthConnect', () => {
  it('only configures the worker when no source is chosen', async () => {
    const { calls } = installFakeShell();
    await putProfile(null);
    const result = await syncHealthConnect(getHealthBridge()!, session(), {
      serverUrl: 'https://sumlife.example.de',
      token: 'tok',
    });
    expect(result).toEqual({ kind: 'no_sources' });
    expect(calls.map((c) => c.method)).toEqual(['configure']);
    expect(calls[0]?.options).toEqual({
      serverUrl: 'https://sumlife.example.de',
      userId,
      token: 'tok',
      sources: null,
    });
  });

  it('reads, imports and commits when Health Connect is a source', async () => {
    const { calls, status } = installFakeShell();
    await putProfile(BOTH);
    const result = await syncHealthConnect(getHealthBridge()!, session(), {
      serverUrl: 'https://s',
      token: 'tok',
    });
    expect(result).toMatchObject({ kind: 'imported', counts: { created: 3 } });
    expect(calls.map((c) => c.method)).toEqual(['configure', 'getStatus', 'read', 'commit']);
    expect(status.lastSyncAt).toBe(payload().read_at);
    expect(await session().repo('weight_entries').query()).toHaveLength(1);
  });

  it('skips the read without permissions', async () => {
    installFakeShell({ status: { permissions: [] } });
    await putProfile(BOTH);
    const result = await syncHealthConnect(getHealthBridge()!, session(), {
      serverUrl: 'https://s',
      token: 'tok',
    });
    expect(result).toEqual({ kind: 'no_permissions' });
  });
});

describe('HealthConnectAutoSync', () => {
  it('imports on app open inside the shell', async () => {
    installFakeShell();
    await putProfile(BOTH);
    render(<HealthConnectAutoSync />);
    await waitFor(async () =>
      expect(await session().repo('weight_entries').query()).toHaveLength(1),
    );
  });

  it('does nothing in a browser', async () => {
    await putProfile(BOTH);
    render(<HealthConnectAutoSync />);
    await new Promise((r) => setTimeout(r, 50));
    expect(await session().repo('weight_entries').query()).toHaveLength(0);
  });
});

describe('defaultSourcesAfterGrant', () => {
  it('switches unset types to Health Connect after granting', () => {
    expect(defaultSourcesAfterGrant(null, ['weight'])).toEqual({ weight: 'health_connect' });
    expect(defaultSourcesAfterGrant({ weight: 'manual' }, ['weight', 'steps'])).toEqual({
      weight: 'manual',
      activity: 'health_connect',
    });
    expect(defaultSourcesAfterGrant(BOTH, ['weight', 'steps'])).toBeNull();
    expect(defaultSourcesAfterGrant(null, [])).toBeNull();
  });
});

describe('HealthConnectPage', () => {
  it('explains that Health Connect needs the Android app', () => {
    renderWithRouter(<HealthConnectPage />);
    expect(screen.getByText(/nur in der Sumlife-App für Android/)).toBeInTheDocument();
  });

  it('shows status, permissions and the last sync time', async () => {
    installFakeShell({ status: { lastSyncAt: new Date(2026, 11, 6, 7, 30).getTime() } });
    await putProfile(null);
    renderWithRouter(<HealthConnectPage />);
    expect(await screen.findByText('Health Connect ist verfügbar.')).toBeInTheDocument();
    expect(screen.getByTestId('hc-permissions')).toHaveTextContent(
      'Berechtigungen: 6 von 9 erteilt',
    );
    expect(screen.getByText(/Hintergrund-Abgleich aktiv/)).toBeInTheDocument();
    expect(screen.getByTestId('hc-last-sync')).toHaveTextContent('Zuletzt übernommen: 06.12.2026');
    expect(
      await screen.findByText('Diese App lädt Sumlife von https://sumlife.example.de.'),
    ).toBeInTheDocument();
  });

  it('offers installing Health Connect when it is missing', async () => {
    const { calls } = installFakeShell({ status: { availability: 'not_installed' } });
    renderWithRouter(<HealthConnectPage />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Health Connect installieren' }),
    );
    expect(calls.some((c) => c.method === 'openHealthConnect')).toBe(true);
  });

  it('saves the source choice per type and imports', async () => {
    installFakeShell();
    const profile = await putProfile({ weight: 'manual', activity: 'manual' });
    renderWithRouter(<HealthConnectPage />);
    const weight = await screen.findByTestId('source-weight');
    await userEvent.click(within(weight).getByLabelText('Health Connect'));
    await waitFor(async () =>
      expect((await session().repo('profiles').get(profile.id))?.sources).toEqual({
        weight: 'health_connect',
        activity: 'manual',
      }),
    );
    // restrict weight to one app
    const appSelect = await within(weight).findByLabelText('App');
    await waitFor(() => expect(within(appSelect).getByText('Starfit')).toBeInTheDocument());
    await userEvent.selectOptions(appSelect, 'com.starfit');
    await waitFor(async () =>
      expect((await session().repo('profiles').get(profile.id))?.sources).toMatchObject({
        weight: 'health_connect',
        weight_app: 'com.starfit',
      }),
    );
    await waitFor(async () =>
      expect(await session().repo('weight_entries').query()).toHaveLength(1),
    );
    expect(await session().repo('activity_days').query()).toHaveLength(0);
  });

  it('grants permissions and chooses Health Connect for unset types', async () => {
    installFakeShell({ status: { permissions: [] } });
    const profile = await putProfile(null);
    renderWithRouter(<HealthConnectPage />);
    await screen.findByTestId('source-weight'); // the grant only applies defaults once the profile is loaded
    await userEvent.click(await screen.findByRole('button', { name: 'Berechtigungen erteilen' }));
    await waitFor(async () =>
      expect((await session().repo('profiles').get(profile.id))?.sources).toEqual({
        weight: 'health_connect',
        activity: 'health_connect',
      }),
    );
  });
});

describe('SettingsPage link', () => {
  it('shows Health Connect only inside the Android shell', () => {
    const { unmount } = renderWithRouter(<SettingsPage />);
    expect(screen.queryByRole('link', { name: /Health Connect/ })).not.toBeInTheDocument();
    unmount();
    installFakeShell();
    renderWithRouter(<SettingsPage />);
    expect(screen.getByRole('link', { name: /Health Connect/ })).toHaveAttribute(
      'href',
      '/einstellungen/health-connect',
    );
  });
});
