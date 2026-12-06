import { expect, test } from '@playwright/test';
import { toLocalDateInZone } from '@sumlife/shared';
import {
  api,
  createOnboardedUser,
  newId,
  signInContext,
  waitForSyncReady,
  type ListResult,
  type TestUser,
} from './fixtures';

/*
 * T15 (INT-3, INT-4): seeded activity_days (as the Android worker writes them) raise the calorie
 * target on Heute per profiles.activity_adjust (aus / 50 % / 100 %), the activity card shows
 * steps and workouts, Fortschritt lists activity next to intake, and the setting lives in
 * Einstellungen → Aktivität.
 */

/** The browser runs in Europe/Berlin (playwright.config.ts). */
const berlinToday = () => toLocalDateInZone(Date.now(), 'Europe/Berlin');

async function create(user: TestUser, collection: string, body: Record<string, unknown>) {
  const res = await api(`/api/collections/${collection}/records`, {
    token: user.token,
    body: { id: newId(), owner: user.id, modified_at: Date.now(), deleted: false, ...body },
  });
  if (res.status !== 200) throw new Error(`${collection}: ${JSON.stringify(res.body)}`);
}

async function setActivityAdjust(user: TestUser, value: string) {
  const list = await api<ListResult<{ id: string }>>('/api/collections/profiles/records', {
    token: user.token,
  });
  const res = await api(`/api/collections/profiles/records/${list.body.items[0]!.id}`, {
    method: 'PATCH',
    token: user.token,
    body: { activity_adjust: value, modified_at: Date.now() },
  });
  expect(res.status).toBe(200);
}

async function profileAdjust(user: TestUser): Promise<string> {
  const list = await api<ListResult<{ activity_adjust: string }>>(
    '/api/collections/profiles/records',
    { token: user.token },
  );
  return list.body.items[0]!.activity_adjust;
}

/** Seeds today: 1500 kcal eaten (target 2000 from onboarding), 640 active kcal, one run. */
async function seedDay(user: TestUser, date: string) {
  await create(user, 'log_entries', {
    date,
    meal: 'lunch',
    logged_at: Date.now(),
    food: '',
    recipe: '',
    name: 'Nudeln',
    quantity: 1,
    unit: 'serving',
    grams: 0,
    nutrients: {
      kcal: 1500,
      kj: 6276,
      protein_g: 50,
      carbs_g: 200,
      fat_g: 40,
      sugar_g: 0,
      sat_fat_g: 0,
      fibre_g: 10,
      salt_g: 0,
    },
    input_method: 'quick_add',
  });
  await create(user, 'activity_days', {
    date,
    active_kcal: 640,
    total_kcal: 2600,
    steps: 11234,
    source: 'health_connect',
    external_id: `hc:day:${date}`,
  });
  const start = new Date(`${date}T12:00:00+01:00`).getTime();
  await create(user, 'workouts', {
    start,
    end: start + 45 * 60_000,
    type: 'running',
    kcal: 450,
    distance_m: 7200,
    source: 'health_connect',
    external_id: `hc:run-${date}`,
  });
}

test.describe('Activity integration (INT-3, INT-4)', () => {
  const cases = [
    { adjust: 'off', remaining: '500', target: '2.000', bonus: null },
    { adjust: 'half', remaining: '820', target: '2.320', bonus: '+ 320 kcal durch Aktivität' },
    { adjust: 'full', remaining: '1.140', target: '2.640', bonus: '+ 640 kcal durch Aktivität' },
  ] as const;

  for (const c of cases) {
    test(`Heute shows the remaining kcal adjusted for setting "${c.adjust}"`, async ({
      page,
      context,
    }) => {
      const user = await createOnboardedUser();
      const today = berlinToday();
      await setActivityAdjust(user, c.adjust);
      await seedDay(user, today);

      await signInContext(context, user);
      await page.goto('/');
      await waitForSyncReady(page, user.id);

      const card = page.getByTestId('activity-card');
      await expect(card).toBeVisible();
      await expect(card.getByTestId('activity-steps')).toHaveText('11.234 Schritte');
      await expect(card.getByTestId('activity-active-kcal')).toHaveText('640 kcal aktiv');
      await expect(card.getByTestId('activity-total-kcal')).toHaveText('2.600 kcal gesamt');
      await expect(card.getByTestId('activity-workout')).toHaveText('Laufen · 45 min · 450 kcal');

      await expect(page.getByTestId('kcal-remaining')).toHaveText(c.remaining);
      await expect(page.getByTestId('kcal-eaten')).toHaveText(
        `1.500 von ${c.target} kcal gegessen`,
      );
      if (c.bonus) await expect(page.getByTestId('activity-bonus')).toContainText(c.bonus);
      else await expect(page.getByTestId('activity-bonus')).toHaveCount(0);
    });
  }

  test('changing the setting in Einstellungen updates Heute and syncs to the server', async ({
    page,
    context,
  }) => {
    const user = await createOnboardedUser();
    const today = berlinToday();
    await seedDay(user, today);

    await signInContext(context, user);
    await page.goto('/');
    await waitForSyncReady(page, user.id);
    await expect(page.getByTestId('kcal-remaining')).toHaveText('500');

    await page.goto('/einstellungen');
    await page.getByRole('link', { name: /Aktivität/ }).click();
    await expect(page).toHaveURL(/\/einstellungen\/aktivitaet$/);
    await expect(page.getByRole('radio', { name: /Aus/ })).toBeChecked();
    await page.getByRole('radio', { name: /50 %/ }).check();
    await expect(page.getByText('Einstellung gespeichert')).toBeVisible();
    await expect.poll(() => profileAdjust(user)).toBe('half');

    await page.getByRole('link', { name: 'Heute' }).first().click();
    await expect(page.getByTestId('kcal-remaining')).toHaveText('820');
    await expect(page.getByTestId('activity-bonus')).toContainText('+ 320 kcal durch Aktivität');

    // a change from another device (server) arrives via realtime
    await setActivityAdjust(user, 'full');
    await expect(page.getByTestId('kcal-remaining')).toHaveText('1.140');
  });

  test('Fortschritt shows activity per day next to intake', async ({ page, context }) => {
    const user = await createOnboardedUser();
    const today = berlinToday();
    await seedDay(user, today);

    await signInContext(context, user);
    await page.goto('/fortschritt');
    await waitForSyncReady(page, user.id);

    const card = page.getByTestId('activity-week');
    await expect(card).toBeVisible();
    await expect(card.getByTestId('activity-week-row')).toHaveCount(7);
    const row = card.locator(`[data-testid="activity-week-row"][data-date="${today}"]`);
    await expect(row.getByTestId('activity-week-eaten')).toHaveText('1.500 kcal');
    await expect(row.getByTestId('activity-week-active')).toHaveText('640 kcal');
    await expect(row.getByTestId('activity-week-total')).toHaveText('2.600 kcal');
    await expect(row.getByTestId('activity-week-steps')).toHaveText('11.234');
    await expect(row.getByTestId('activity-week-workouts')).toHaveText('1×');
  });
});
