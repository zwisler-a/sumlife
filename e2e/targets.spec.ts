import { expect, test } from '@playwright/test';
import { macroPercentToGrams, toLocalDate } from '@sumlife/shared';
import {
  api,
  createOnboardedUser,
  signIn,
  signInContext,
  waitForServiceWorker,
  waitForSyncReady,
  type ListResult,
  type TestUser,
} from './fixtures';

type Target = {
  id: string;
  valid_from: string;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
  modified_at: number;
};

async function listTargets(user: TestUser): Promise<Target[]> {
  const res = await api<ListResult<Target>>(
    '/api/collections/targets/records?sort=modified_at&perPage=50',
    { token: user.token },
  );
  return res.body.items;
}

async function macroMode(user: TestUser): Promise<string | undefined> {
  const res = await api<ListResult<{ macro_mode: string }>>('/api/collections/profiles/records', {
    token: user.token,
  });
  return res.body.items[0]?.macro_mode;
}

test.describe('Einstellungen → Ziele', () => {
  test('editing targets creates a new version each time (grams and percent)', async ({ page }) => {
    const user = await createOnboardedUser({ name: 'Ziel Zoe' });
    expect(await listTargets(user)).toHaveLength(1);
    await signIn(page, user);

    await page.goto('/einstellungen');
    await page.getByRole('link', { name: /Ziele/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Ziele' })).toBeVisible();
    await expect(page.getByTestId('targets-current')).toContainText('Aktuell gültig seit');
    await expect(page.getByLabel('Kalorien pro Tag')).toHaveValue('2000');

    // grams
    await page.getByLabel('Kalorien pro Tag').fill('2200');
    await page.getByLabel('Eiweiß').fill('140');
    await page.getByLabel('Kohlenhydrate').fill('250');
    await page.getByLabel('Fett').fill('70');
    await page.getByRole('button', { name: 'Neue Ziele speichern' }).click();
    await expect(page.getByText('Neue Ziele gespeichert. Sie gelten ab heute.')).toBeVisible();

    // saved locally first, pushed by the sync engine
    await expect.poll(async () => (await listTargets(user)).length).toBe(2);
    let versions = await listTargets(user);
    expect(versions[0]!.kcal).toBe(2000); // old version untouched
    expect(versions[1]).toMatchObject({
      valid_from: toLocalDate(),
      kcal: 2200,
      protein_g: 140,
      carbs_g: 250,
      fat_g: 70,
    });
    expect(versions[1]!.id).not.toBe(versions[0]!.id);
    await expect(page.getByTestId('targets-history').getByRole('listitem')).toHaveCount(2);

    // percent: invalid total first
    await page.getByLabel('Makros angeben in').selectOption('percent');
    await page.getByLabel('Eiweiß').fill('30');
    await page.getByLabel('Kohlenhydrate').fill('40');
    await page.getByLabel('Fett').fill('20');
    await expect(page.getByTestId('percent-total')).toHaveText('Summe: 90 %');
    await page.getByRole('button', { name: 'Neue Ziele speichern' }).click();
    await expect(page.getByText('Die Prozentwerte müssen zusammen 100 % ergeben.')).toBeVisible();
    expect(await listTargets(user)).toHaveLength(2);

    await page.getByLabel('Fett').fill('30');
    await expect(page.getByTestId('percent-total')).toHaveText('Summe: 100 %');
    await page.getByRole('button', { name: 'Neue Ziele speichern' }).click();
    await expect(page.getByTestId('targets-history').getByRole('listitem')).toHaveCount(3);

    await expect.poll(async () => (await listTargets(user)).length).toBe(3);
    versions = await listTargets(user);
    const grams = macroPercentToGrams({ protein_pct: 30, carbs_pct: 40, fat_pct: 30 }, 2200);
    expect(versions[2]).toMatchObject({ kcal: 2200, ...grams });

    // the chosen macro mode is remembered on the profile and after reload
    await expect.poll(() => macroMode(user)).toBe('percent');
    await page.reload();
    await expect(page.getByLabel('Makros angeben in')).toHaveValue('percent');
    await expect(page.getByLabel('Fett')).toHaveValue('30');
  });

  test('rejects implausible calorie targets in German', async ({ page }) => {
    const user = await createOnboardedUser();
    await signIn(page, user);
    await page.goto('/einstellungen/ziele');
    // The form seeds itself from the local target once the first sync has pulled it. Filling
    // before that races the seeding (the typed value was lost and 2000 got saved), so wait for
    // the synced target to be shown first and check the typed value stuck before submitting.
    await waitForSyncReady(page, user.id);
    const kcal = page.getByLabel('Kalorien pro Tag');
    await expect(kcal).toHaveValue('2000');
    await kcal.fill('300');
    await expect(kcal).toHaveValue('300');
    await page.getByRole('button', { name: 'Neue Ziele speichern' }).click();
    await expect(
      page.getByText('Bitte gib einen Wert zwischen 800 und 6000 kcal ein.'),
    ).toBeVisible();
    await expect(kcal).toHaveValue('300'); // the rejected input is kept for correction
    expect(await listTargets(user)).toHaveLength(1);
  });

  test('targets open and save offline, then sync (spec: editing offline)', async ({
    page,
    context,
  }) => {
    const user = await createOnboardedUser({ name: 'Offline Olga' });
    await signInContext(context, user);
    await page.goto('/einstellungen/ziele');
    await waitForSyncReady(page, user.id);
    await waitForServiceWorker(page);
    await expect(page.getByTestId('targets-current')).toContainText('Aktuell gültig seit');

    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: 'Ziele' })).toBeVisible();
      await expect(page.getByTestId('targets-current')).toContainText('Aktuell gültig seit');
      await expect(page.getByLabel('Kalorien pro Tag')).toHaveValue('2000');
      await expect(page.getByRole('alert')).toHaveCount(0);

      await page.getByLabel('Makros angeben in').selectOption('percent');
      await page.getByLabel('Kalorien pro Tag').fill('2400');
      await page.getByLabel('Eiweiß').fill('25');
      await page.getByLabel('Kohlenhydrate').fill('45');
      await page.getByLabel('Fett').fill('30');
      await page.getByRole('button', { name: 'Neue Ziele speichern' }).click();
      await expect(page.getByText('Neue Ziele gespeichert. Sie gelten ab heute.')).toBeVisible();
      await expect(page.getByTestId('targets-history').getByRole('listitem')).toHaveCount(2);
      expect(await listTargets(user)).toHaveLength(1); // nothing reached the server yet
    } finally {
      await context.setOffline(false);
    }

    await expect.poll(async () => (await listTargets(user)).length, { timeout: 15_000 }).toBe(2);
    const versions = await listTargets(user);
    const grams = macroPercentToGrams({ protein_pct: 25, carbs_pct: 45, fat_pct: 30 }, 2400);
    expect(versions[1]).toMatchObject({ valid_from: toLocalDate(), kcal: 2400, ...grams });
    await expect.poll(() => macroMode(user), { timeout: 15_000 }).toBe('percent');
  });
});
