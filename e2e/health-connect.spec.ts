import { expect, test, type BrowserContext } from '@playwright/test';
import { healthRecordId, toLocalDateInZone, type HealthRawPayload } from '@sumlife/shared';
import {
  api,
  createOnboardedUser,
  signInContext,
  waitForSyncReady,
  type ListResult,
  type TestUser,
} from './fixtures';

/*
 * T14 web side: Health Connect records synced to the server (by the Android background worker)
 * show up in the weight log and on Fortschritt; inside the shell (native plugin faked via
 * `window.Capacitor`) the app imports Health Connect data on open, dedupes against records the
 * worker already wrote, and the settings page shows the sources and last sync time.
 */

type WeightRow = {
  id: string;
  weight_kg: number;
  body_fat_pct: number;
  source: string;
  external_id: string;
};
type ActivityRow = { id: string; date: string; steps: number; active_kcal: number };
type WorkoutRow = { id: string; type: string; kcal: number };

const HOUR = 3_600_000;

async function setSources(user: TestUser, sources: Record<string, string>) {
  const list = await api<ListResult<{ id: string }>>('/api/collections/profiles/records', {
    token: user.token,
  });
  const profile = list.body.items[0]!;
  const res = await api(`/api/collections/profiles/records/${profile.id}`, {
    method: 'PATCH',
    token: user.token,
    body: { sources, modified_at: Date.now() },
  });
  expect(res.status).toBe(200);
}

/** What the background worker writes: same deterministic id as the foreground import. */
async function seedHealthWeight(user: TestUser, hcId: string, measuredAt: number, kg: number) {
  const externalId = `hc:${hcId}`;
  const res = await api('/api/collections/weight_entries/records', {
    token: user.token,
    body: {
      id: healthRecordId(user.id, 'weight_entries', externalId),
      owner: user.id,
      modified_at: Date.now(),
      deleted: false,
      measured_at: measuredAt,
      weight_kg: kg,
      body_fat_pct: 22.5,
      muscle_mass_kg: 0,
      source: 'health_connect',
      external_id: externalId,
    },
  });
  expect(res.status).toBe(200);
}

/** Fakes the Android shell's native plugins (SumlifeHealth, SumlifeShell). */
async function fakeShell(context: BrowserContext, payload: HealthRawPayload) {
  await context.addInitScript((data: HealthRawPayload) => {
    const state = {
      lastSyncAt: null as number | null,
      configured: null as unknown,
      reads: 0,
    };
    (window as unknown as { __hcFake: typeof state }).__hcFake = state;
    const handlers: Record<string, (o: Record<string, unknown>) => unknown> = {
      'SumlifeHealth.getStatus': () => ({
        availability: 'available',
        permissions: [
          'weight',
          'body_fat',
          'steps',
          'active_calories',
          'total_calories',
          'exercise',
        ],
        background: true,
        lastSyncAt: state.lastSyncAt,
        lastError: '',
        configured: true,
      }),
      'SumlifeHealth.configure': (o) => {
        state.configured = o;
      },
      'SumlifeHealth.read': () => {
        state.reads += 1;
        return data;
      },
      'SumlifeHealth.commit': (o) => {
        state.lastSyncAt = o.readAt as number;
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
      'SumlifeShell.getServerUrl': () => ({ url: window.location.origin }),
    };
    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      PluginHeaders: [{ name: 'SumlifeHealth' }, { name: 'SumlifeShell' }],
      nativePromise: (plugin: string, method: string, o: Record<string, unknown> = {}) => {
        const handler = handlers[`${plugin}.${method}`];
        return handler
          ? Promise.resolve(handler(o))
          : Promise.reject(new Error(`${plugin}.${method}`));
      },
    };
  }, payload);
}

test.describe('Health Connect (INT-1, INT-2, INT-5)', () => {
  test('synced Health Connect weights appear in the weight log and on Fortschritt', async ({
    page,
    context,
  }) => {
    const user = await createOnboardedUser({ name: 'Starfit Stefan' });
    const now = Date.now();
    await seedHealthWeight(user, 'starfit-1', now - 26 * HOUR, 82.4);
    await seedHealthWeight(user, 'starfit-2', now - 2 * HOUR, 81.9);

    await signInContext(context, user);
    await page.goto('/fortschritt/gewicht');
    await waitForSyncReady(page, user.id);
    await expect(page.getByTestId('weight-entry')).toHaveCount(2);
    await expect(page.getByTestId('weight-entry').first()).toContainText('81,9 kg');
    await expect(page.getByTestId('weight-entry').first()).toContainText('22,5 % Fett');
    await expect(page.getByTestId('weight-source')).toHaveText([
      'Health Connect',
      'Health Connect',
    ]);

    await page.goto('/fortschritt');
    await expect(page.getByTestId('weight-card')).toBeVisible();
    await expect(page.getByTestId('weight-current')).toContainText('81,9');

    // a record written by the worker while the app is open arrives via realtime sync
    await seedHealthWeight(user, 'starfit-3', now - HOUR, 81.5);
    await expect(page.getByTestId('weight-current')).toContainText('81,5');

    // outside the Android app there is no Health Connect settings entry
    await page.goto('/einstellungen');
    await expect(page.getByRole('link', { name: /Health Connect/ })).toHaveCount(0);
  });

  test('inside the Android app Health Connect data is imported on open without duplicates', async ({
    page,
    context,
  }) => {
    const user = await createOnboardedUser({ name: 'Garmin Gabi' });
    await setSources(user, {
      weight: 'health_connect',
      weight_app: 'com.starfit',
      activity: 'health_connect',
    });
    const now = Date.now();
    // browser runs in Europe/Berlin (playwright.config)
    const date = toLocalDateInZone(now, 'Europe/Berlin');
    // the background worker already wrote the first measurement
    await seedHealthWeight(user, 'w-old', now - 30 * HOUR, 80.6);

    await fakeShell(context, {
      read_at: now,
      days: [{ date, steps: 9876, active_kcal: 432.4, total_kcal: 2510 }],
      weights: [
        { id: 'w-old', time: now - 30 * HOUR, kg: 80.6, origin: 'com.starfit' },
        { id: 'w-new', time: now - HOUR, kg: 80.2, origin: 'com.starfit' },
        // Garmin also writes weight; only the Starfit app is the source (INT-5)
        {
          id: 'w-garmin',
          time: now - HOUR,
          kg: 85,
          origin: 'com.garmin.android.apps.connectmobile',
        },
      ],
      body_fat: [{ id: 'f-new', time: now - HOUR, pct: 23.1, origin: 'com.starfit' }],
      lean_mass: [],
      bone_mass: [],
      exercises: [
        {
          id: 'run-1',
          start: now - 5 * HOUR,
          end: now - 4 * HOUR,
          type: 'running',
          kcal: 610.2,
          distance_m: 10100,
          origin: 'com.garmin.android.apps.connectmobile',
        },
      ],
    });
    await signInContext(context, user);
    await page.goto('/fortschritt/gewicht');
    await waitForSyncReady(page, user.id);

    await expect(page.getByTestId('weight-entry')).toHaveCount(2);
    await expect(page.getByTestId('weight-entry').first()).toContainText('80,2 kg');
    await expect(page.getByTestId('weight-entry').first()).toContainText('23,1 % Fett');
    await expect(page.getByTestId('weight-source')).toHaveText([
      'Health Connect',
      'Health Connect',
    ]);

    // pushed to the server: one record per measurement, deterministic ids, no duplicate
    await expect
      .poll(async () => {
        const res = await api<ListResult<WeightRow>>(
          '/api/collections/weight_entries/records?sort=measured_at',
          { token: user.token },
        );
        return res.body.items.map((r) => [r.weight_kg, r.source, r.external_id]);
      })
      .toEqual([
        [80.6, 'health_connect', 'hc:w-old'],
        [80.2, 'health_connect', 'hc:w-new'],
      ]);
    await expect
      .poll(async () => {
        const res = await api<ListResult<ActivityRow>>('/api/collections/activity_days/records', {
          token: user.token,
        });
        return res.body.items.map((r) => [r.date, r.steps, r.active_kcal]);
      })
      .toEqual([[date, 9876, 432]]);
    await expect
      .poll(async () => {
        const res = await api<ListResult<WorkoutRow>>('/api/collections/workouts/records', {
          token: user.token,
        });
        return res.body.items.map((r) => [r.id, r.type, r.kcal]);
      })
      .toEqual([[healthRecordId(user.id, 'workouts', 'hc:run-1'), 'running', 610]]);

    // the worker got the account for background imports
    const configured = await page.evaluate(
      () =>
        (window as unknown as { __hcFake: { configured: { userId: string } } }).__hcFake.configured,
    );
    // the app refreshes the session on start, so the token may be a newer one for the same user
    const configuredToken = (configured as unknown as { token: string }).token;
    expect(configured).toMatchObject({ userId: user.id });
    expect(JSON.parse(atob(configuredToken.split('.')[1]!)) as { id: string }).toMatchObject({
      id: user.id,
    });

    await page.goto('/fortschritt');
    await expect(page.getByTestId('weight-current')).toContainText('80,2');

    // settings: link only in the shell, sources and last sync
    await page.goto('/einstellungen');
    await page.getByRole('link', { name: /Health Connect/ }).click();
    await expect(page.getByRole('heading', { name: 'Health Connect', level: 1 })).toBeVisible();
    await expect(page.getByTestId('hc-permissions')).toHaveText('Berechtigungen: 6 von 9 erteilt');
    await expect(page.getByTestId('hc-last-sync')).toContainText('Zuletzt übernommen:');
    const weightSource = page.getByTestId('source-weight');
    await expect(weightSource.getByLabel('Health Connect')).toBeChecked();
    await expect(weightSource.getByLabel('App')).toHaveValue('com.starfit');

    // switching weight to manual entry is stored in the profile (synced)
    await weightSource.getByLabel('Manuell eintragen').click();
    await expect
      .poll(async () => {
        const res = await api<ListResult<{ sources: Record<string, string> }>>(
          '/api/collections/profiles/records',
          { token: user.token },
        );
        return res.body.items[0]?.sources.weight;
      })
      .toBe('manual');
  });
});
