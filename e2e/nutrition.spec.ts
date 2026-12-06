import { expect, test, type Page } from '@playwright/test';
import { emptyNutrients, completeEnergy, toLocalDateInZone } from '@sumlife/shared';
import {
  api,
  createOnboardedUser,
  seedFoods,
  signIn,
  waitForSyncReady,
  type ListResult,
  type TestUser,
} from './fixtures';
import { seedLogEntry } from './fixtures/logging';

// T12 nutrition extras: water (LOG-11), flag conflicts (NUT-7), "Keine Zahlen" (NUT-8),
// micronutrients (NUT-6). The browser runs in Europe/Berlin.

const today = () => toLocalDateInZone(Date.now(), 'Europe/Berlin');

test.beforeAll(async () => {
  await seedFoods();
});

async function open(page: Page, user: TestUser, path = '/') {
  await signIn(page, user);
  await page.goto(path);
  await waitForSyncReady(page, user.id);
}

async function serverProfile(user: TestUser) {
  const res = await api<ListResult<Record<string, unknown>>>('/api/collections/profiles/records', {
    token: user.token,
  });
  return res.body.items[0]!;
}

async function serverWater(user: TestUser) {
  const res = await api<ListResult<{ ml: number; date: string; deleted: boolean }>>(
    '/api/collections/water_entries/records?perPage=100',
    { token: user.token },
  );
  return res.body.items.filter((e) => !e.deleted);
}

test.describe('Wasser (LOG-11)', () => {
  test('quick buttons, custom amount, goal and sync', async ({ page }) => {
    const user = await createOnboardedUser();
    await open(page, user);
    const card = page.getByTestId('water-card');
    await expect(card.getByTestId('water-total')).toHaveText('0 von 2.000 ml');

    await card.getByRole('button', { name: '250 ml Wasser hinzufügen' }).click();
    await card.getByRole('button', { name: '500 ml Wasser hinzufügen' }).click();
    await expect(card.getByTestId('water-total')).toHaveText('750 von 2.000 ml');

    await card.getByRole('button', { name: 'Eigene Menge' }).click();
    const dialog = page.getByRole('dialog', { name: 'Wasser hinzufügen' });
    await dialog.getByLabel('Menge').fill('330');
    await dialog.getByRole('button', { name: 'Speichern' }).click();
    await expect(dialog).toBeHidden();
    await expect(card.getByTestId('water-total')).toHaveText('1.080 von 2.000 ml');

    // synced to the server for today
    await expect
      .poll(async () => (await serverWater(user)).map((e) => e.ml).sort((a, b) => a - b))
      .toEqual([250, 330, 500]);
    expect((await serverWater(user)).every((e) => e.date === today())).toBe(true);

    // goal editable on Heute (default 2 l → 1 l)
    await card.getByRole('button', { name: 'Ziel ändern' }).click();
    const goal = page.getByRole('dialog', { name: 'Wasser-Tagesziel' });
    await goal.getByLabel('Tagesziel').fill('1000');
    await goal.getByRole('button', { name: 'Speichern' }).click();
    await expect(card.getByTestId('water-total')).toHaveText('1.080 von 1.000 ml');
    await expect(card.getByText('Tagesziel erreicht', { exact: true })).toBeVisible();
    await expect.poll(async () => (await serverProfile(user)).water_goal_ml).toBe(1000);

    // survives a reload; removing the last entry
    await page.reload();
    await expect(card.getByTestId('water-total')).toHaveText('1.080 von 1.000 ml');
    await card.getByRole('button', { name: 'Letzten Eintrag entfernen' }).click();
    await expect(card.getByTestId('water-total')).not.toHaveText('1.080 von 1.000 ml');
    await expect.poll(async () => (await serverWater(user)).length).toBe(2);
  });
});

test.describe('Allergene & Ernährungsweise (NUT-7)', () => {
  test('a vegan preference flags milk products in search and on the quantity screen', async ({
    page,
  }) => {
    const user = await createOnboardedUser();
    await open(page, user, '/einstellungen/ernaehrung');
    await page.getByRole('checkbox', { name: 'vegan' }).check();
    await expect.poll(async () => (await serverProfile(user)).diet_prefs).toEqual(['vegan']);

    await page.goto('/');
    await page.getByRole('button', { name: 'Zu Frühstück hinzufügen' }).click();
    const sheet = page.getByRole('dialog', { name: 'Hinzufügen' });
    await sheet.getByRole('tab', { name: 'Suche' }).click();

    // vegan apple: no conflict
    await sheet.getByLabel('Lebensmittel suchen').fill('Apfel');
    const apple = sheet.getByRole('button', { name: /^Apfel/ }).first();
    await expect(apple).toBeVisible();
    await expect(apple.getByTestId('flag-conflict-badge')).toHaveCount(0);

    // Magerquark contains milk → badge in the result list and a warning on the quantity screen
    await sheet.getByLabel('Lebensmittel suchen').fill('Magerquark');
    const quark = sheet.getByRole('button', { name: /^Magerquark/ }).first();
    await expect(quark.getByTestId('flag-conflict-badge')).toBeVisible();
    await expect(quark).toHaveAccessibleName(/Passt nicht zu deinen Vorlieben: vegan/);
    await quark.click();
    await expect(sheet.getByRole('heading', { name: 'Magerquark' })).toBeVisible();
    const warning = sheet.getByTestId('flag-conflict-warning');
    await expect(warning).toBeVisible();
    await expect(warning).toHaveAttribute('role', 'alert');
    await expect(warning).toContainText('Nicht vegan – enthält Milch.');
    await expect(sheet.getByTestId('food-flags')).toContainText('Enthält: Milch');
  });
});

test.describe('Keine Zahlen (NUT-8)', () => {
  test('hides all kcal text on Heute and Fortschritt and shows quality feedback', async ({
    page,
  }) => {
    const user = await createOnboardedUser();
    await seedLogEntry(user, {
      date: today(),
      name: 'Brokkoli',
      nutrients: completeEnergy({
        ...emptyNutrients(),
        kcal: 340,
        protein_g: 28,
        fibre_g: 26,
        micros: { vitamin_c_mg: 89 },
      }),
    });
    await open(page, user);
    await expect(page.getByRole('button', { name: 'Brokkoli bearbeiten' })).toBeVisible();
    // normal mode: kcal and micronutrient details are shown
    await expect(page.getByTestId('day-summary')).toBeVisible();
    await expect(page.locator('main')).toContainText('kcal');
    await page.getByTestId('day-micros').getByText('Details').click();
    await expect(page.getByTestId('day-micros')).toContainText('Vitamin C');

    await page.goto('/einstellungen/ernaehrung');
    await page.getByRole('switch', { name: 'Keine Zahlen' }).check();
    await expect
      .poll(async () => {
        const p = await serverProfile(user);
        return [p.no_numbers, p.show_calories];
      })
      .toEqual([true, false]);

    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Brokkoli bearbeiten' })).toBeVisible();
    await expect(page.getByTestId('day-quality')).toContainText('Reich an Ballaststoffen');
    await expect(page.getByTestId('day-summary')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('kcal');
    await expect(page.getByText(/kcal/)).toHaveCount(0);

    await page.goto('/fortschritt');
    await expect(page.getByTestId('week-quality')).toContainText('Reich an Ballaststoffen');
    await expect(page.getByTestId('weekly-summary')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('kcal');
    await expect(page.getByText(/kcal/)).toHaveCount(0);

    // switching back shows numbers again
    await page.goto('/einstellungen/ernaehrung');
    await page.getByRole('switch', { name: 'Keine Zahlen' }).uncheck();
    await expect.poll(async () => (await serverProfile(user)).no_numbers).toBe(false);
    await page.goto('/fortschritt');
    await expect(page.getByTestId('summary-kcal')).toBeVisible();
    await expect(page.getByTestId('week-micros')).toContainText('Ballaststoffe');
  });

  test('hides kcal and protein on the AI review (text logging, Gemini mocked)', async ({
    page,
  }) => {
    const user = await createOnboardedUser();
    await open(page, user, '/einstellungen/ernaehrung');
    await page.getByRole('switch', { name: 'Keine Zahlen' }).check();
    await expect.poll(async () => (await serverProfile(user)).no_numbers).toBe(true);

    await page.goto('/');
    await page.getByRole('button', { name: 'Zu Frühstück hinzufügen' }).click();
    const sheet = page.getByRole('dialog', { name: 'Hinzufügen' });
    await sheet.getByRole('tab', { name: 'Text' }).click();
    await sheet.getByLabel('Was hast du gegessen?').fill('2 Eier und eine Scheibe Roggenbrot');
    await sheet.getByRole('button', { name: 'Analysieren' }).click();
    await expect(sheet.getByTestId('ai-review')).toBeVisible({ timeout: 20_000 });
    await expect(sheet.getByTestId('ai-review-item')).toHaveCount(2);
    await expect(sheet.getByLabel('Name von Eintrag 1')).toHaveValue('Ei, gekocht');
    await expect(sheet.getByTestId('ai-review-kcal')).toHaveCount(0);
    await expect(sheet.getByTestId('ai-review-kcal-per-100')).toHaveCount(0);
    await expect(sheet.getByTestId('ai-review-total')).toHaveCount(0);
    await expect(sheet).not.toContainText('kcal');
    await expect(sheet).not.toContainText('Protein');

    await sheet.getByRole('button', { name: '2 Lebensmittel eintragen' }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole('button', { name: 'Ei, gekocht bearbeiten' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('kcal');
  });
});
