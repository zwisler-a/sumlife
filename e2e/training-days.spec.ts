// T16 (NUT-9): separate targets for training and rest days; a workout makes the day a training
// day, the user can override it on Heute.
import { expect, test } from '@playwright/test';
import { toLocalDateInZone } from '@sumlife/shared';
import {
  api,
  createOnboardedUser,
  newId,
  signInContext,
  waitForSyncReady,
  type ListResult,
} from './fixtures';

type ProfileRow = { training_days: boolean; day_type_overrides: Record<string, string> | null };
type TargetRow = { day_type: string; kcal: number };

test.describe('Trainings- und Ruhetage (NUT-9)', () => {
  test('targets follow workouts and manual day types', async ({ page, context }) => {
    const user = await createOnboardedUser({ name: 'Sportliche Sina' });
    await signInContext(context, user);
    const today = toLocalDateInZone(Date.now(), 'Europe/Berlin');

    // settings: enable and save one target per day type
    await page.goto('/einstellungen');
    await waitForSyncReady(page, user.id);
    await page.getByRole('link', { name: /Trainings- & Ruhetage/ }).click();
    await page.getByRole('switch', { name: /Unterschiedliche Ziele/ }).check();
    const training = page.getByTestId('day-target-training');
    await expect(training).toContainText('es gilt dein allgemeines Ziel');
    await training.getByLabel('Kalorien').fill('2600');
    await training.getByRole('button', { name: 'Speichern' }).click();
    await expect(training).toContainText('Gültig seit');
    const rest = page.getByTestId('day-target-rest');
    await rest.getByLabel('Kalorien').fill('1800');
    await rest.getByRole('button', { name: 'Speichern' }).click();
    await expect(rest).toContainText('Gültig seit');

    // synced: profile switch + two new target versions
    await expect
      .poll(async () => {
        const res = await api<ListResult<TargetRow>>('/api/collections/targets/records', {
          token: user.token,
        });
        return res.body.items.map((t) => `${t.day_type}:${t.kcal}`).sort();
      })
      .toEqual(['all:2000', 'rest:1800', 'training:2600']);

    // no workout yet → rest day
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Ruhetag' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByTestId('day-type-source')).toHaveText(/kein Training erfasst/);
    await expect(page.getByTestId('kcal-eaten')).toHaveText('0 von 1.800 kcal gegessen');

    // a workout arrives (e.g. from Health Connect on the phone) → training day
    const start = Date.now() - 60 * 60 * 1000;
    const workout = await api('/api/collections/workouts/records', {
      token: user.token,
      body: {
        id: newId(),
        owner: user.id,
        modified_at: Date.now(),
        deleted: false,
        start,
        end: start + 45 * 60 * 1000,
        type: 'running',
        kcal: 450,
        distance_m: 6000,
        source: 'health_connect',
        external_id: 'e2e-run',
      },
    });
    expect(workout.status).toBe(200);
    await expect(page.getByRole('button', { name: 'Trainingstag' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByTestId('day-type-source')).toHaveText(/Training erkannt/);
    await expect(page.getByTestId('kcal-eaten')).toHaveText('0 von 2.600 kcal gegessen');

    // manual override back to rest day, stored on the profile
    await page.getByRole('button', { name: 'Ruhetag' }).click();
    await expect(page.getByTestId('kcal-eaten')).toHaveText('0 von 1.800 kcal gegessen');
    await expect(page.getByTestId('day-type-source')).toHaveText('Manuell festgelegt');
    await expect
      .poll(async () => {
        const res = await api<ListResult<ProfileRow>>('/api/collections/profiles/records', {
          token: user.token,
        });
        return res.body.items[0];
      })
      .toMatchObject({ training_days: true, day_type_overrides: { [today]: 'rest' } });

    // survives a reload; "Automatisch" removes the override
    await page.reload();
    await expect(page.getByTestId('kcal-eaten')).toHaveText('0 von 1.800 kcal gegessen');
    await page.getByRole('button', { name: 'Automatisch' }).click();
    await expect(page.getByTestId('kcal-eaten')).toHaveText('0 von 2.600 kcal gegessen');

    // switched off: the general target applies and the toggle disappears
    await page.goto('/einstellungen/trainingstage');
    await page.getByRole('switch', { name: /Unterschiedliche Ziele/ }).uncheck();
    await expect(page.getByText('Trainings- und Ruhetage deaktiviert')).toBeVisible();
    await page.getByRole('link', { name: 'Heute' }).click();
    await expect(page.getByTestId('kcal-eaten')).toHaveText('0 von 2.000 kcal gegessen');
    await expect(page.getByTestId('day-type')).toHaveCount(0);
  });
});
