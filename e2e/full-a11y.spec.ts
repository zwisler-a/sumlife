// T17: accessibility. axe-core (WCAG 2.0/2.1/2.2 A + AA rules) on every page, every add-sheet
// tab and the main dialogs, in light and dark mode: no serious or critical violations.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { toLocalDate } from '@sumlife/shared';
import {
  api,
  assignHousehold,
  createOnboardedUser,
  createUser,
  newId,
  seedFoods,
  signIn,
  waitForSyncReady,
  type TestUser,
} from './fixtures';
import { kcalNutrients, seedLogEntry } from './fixtures/logging';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Runs axe and fails with a readable list of serious/critical violations. */
async function expectAccessible(page: Page, label: string) {
  // let entry animations finish so colours are final
  await page.waitForTimeout(250);
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const blocking = results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map(
      (v) =>
        `${v.id} (${v.impact}): ${v.help} → ${v.nodes
          .slice(0, 3)
          .map((n) => `${n.target.join(' ')} ${n.any[0]?.message ?? ''}`.trim())
          .join(' | ')}`,
    );
  expect.soft(blocking, label).toEqual([]);
}

/** Seeds one record of everything so list pages render their full content. */
async function seedContent(user: TestUser) {
  const today = toLocalDate();
  const sync = () => ({ id: newId(), owner: user.id, modified_at: Date.now(), deleted: false });
  await seedLogEntry(user, { date: today, name: 'Haferbrei', nutrients: kcalNutrients(320, 12) });
  await seedLogEntry(user, {
    date: today,
    meal: 'dinner',
    name: 'Linsensuppe',
    nutrients: kcalNutrients(450, 25, 50, 10),
  });
  const food = { ...sync(), source: 'user', name_de: 'Omas Apfelmus', base_unit: 'g' };
  const foodRes = await api('/api/collections/foods/records', {
    token: user.token,
    body: {
      ...food,
      brand: '',
      nutrients_per_100: kcalNutrients(80, 0.4, 18, 0.2),
      servings: [],
      allergens: [],
      diet_flags: [],
      search_text: 'omas apfelmus',
    },
  });
  expect(foodRes.status).toBe(200);
  const recipe = { ...sync(), name: 'Apfel-Quark', yield_servings: 2 };
  const recipeRes = await api('/api/collections/recipes/records', {
    token: user.token,
    body: {
      ...recipe,
      items: [
        {
          food_id: food.id,
          name: 'Omas Apfelmus',
          grams: 200,
          nutrients_per_100: kcalNutrients(80, 0.4, 18, 0.2),
        },
      ],
      nutrients_per_serving: kcalNutrients(80, 0.4, 18, 0.2),
      source_url: '',
    },
  });
  expect(recipeRes.status).toBe(200);
  for (const [days, kg] of [
    [0, 71.8],
    [3, 72.4],
    [8, 73.1],
  ] as const) {
    const res = await api('/api/collections/weight_entries/records', {
      token: user.token,
      body: {
        ...sync(),
        measured_at: Date.now() - days * 86_400_000,
        weight_kg: kg,
        body_fat_pct: 0,
        muscle_mass_kg: 0,
        source: 'manual',
        external_id: '',
      },
    });
    expect(res.status).toBe(200);
  }
  return { foodId: food.id, recipeId: recipe.id };
}

const APP_PAGES = [
  '/',
  '/rezepte',
  '/rezepte?tab=mahlzeiten',
  '/rezepte?tab=lebensmittel',
  '/rezepte/neu',
  '/rezepte/import',
  '/lebensmittel/neu',
  '/fortschritt',
  '/fortschritt/gewicht',
  '/fortschritt/gewicht/import',
  '/einstellungen',
  '/einstellungen/ziele',
  '/einstellungen/haushalt',
  '/einstellungen/haushalt/mitglieder',
  '/einstellungen/konto',
  '/einstellungen/ernaehrung',
  '/einstellungen/erinnerungen',
  '/einstellungen/aktivitaet',
  '/einstellungen/trainingstage',
  '/einstellungen/health-connect',
  '/einstellungen/teilen',
  '/gibt-es-nicht',
];

test.beforeAll(async () => {
  await seedFoods();
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`accessibility (${scheme})`, () => {
    test.use({ colorScheme: scheme });

    test('every app page', async ({ page }) => {
      test.setTimeout(120_000);
      const user = await createOnboardedUser({ name: 'Barrierefrei Bea', role: 'admin' });
      await assignHousehold(user);
      const { foodId, recipeId } = await seedContent(user);
      await signIn(page, user);
      await page.goto('/');
      await waitForSyncReady(page, user.id);
      for (const path of [...APP_PAGES, `/rezepte/${recipeId}`, `/lebensmittel/${foodId}`]) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 }).first(), path).toBeVisible();
        await expectAccessible(page, path);
      }
    });

    test('add sheet tabs and dialogs', async ({ page }) => {
      test.setTimeout(90_000);
      const user = await createOnboardedUser();
      await seedContent(user);
      await signIn(page, user);
      await page.goto('/');
      await waitForSyncReady(page, user.id);

      await page
        .getByRole('navigation', { name: 'Hauptnavigation' })
        .getByRole('button', { name: 'Hinzufügen' })
        .click();
      const sheet = page.getByRole('dialog', { name: 'Hinzufügen' });
      for (const tab of ['Zuletzt', 'Suche', 'Foto', 'Text']) {
        await sheet.getByRole('tab', { name: tab }).click();
        await expectAccessible(page, `add sheet: ${tab}`);
      }
      // search results and the quantity screen
      await sheet.getByRole('tab', { name: 'Suche' }).click();
      await sheet.getByLabel('Lebensmittel suchen').fill('Magerquark');
      await sheet
        .getByRole('button', { name: /^Magerquark/ })
        .first()
        .click();
      await expect(sheet.getByTestId('quantity-preview')).toBeVisible();
      await expectAccessible(page, 'add sheet: quantity');
      await page.keyboard.press('Escape');

      // edit entry dialog
      await page.getByRole('button', { name: 'Haferbrei bearbeiten' }).click();
      await expectAccessible(page, 'edit entry');
      await page.keyboard.press('Escape');

      // weight dialog
      await page.goto('/fortschritt/gewicht');
      await page.getByRole('button', { name: 'Gewicht eintragen' }).click();
      await expect(page.getByRole('dialog', { name: 'Gewicht eintragen' })).toBeVisible();
      await expectAccessible(page, 'weight dialog');
    });

    test('pages without a session: login, register, onboarding, share report', async ({ page }) => {
      test.setTimeout(90_000);
      await page.goto('/login');
      await page.getByRole('button', { name: 'Anmelden' }).click(); // with validation errors
      await expectAccessible(page, 'login');
      await page.goto('/registrieren?code=ABCDE23456');
      await expectAccessible(page, 'register');

      // public share report
      const owner = await createOnboardedUser({ name: 'Teilende Tina' });
      await seedContent(owner);
      const link = await api<{ token: string }>('/api/sumlife/share-links', {
        token: owner.token,
        body: {
          from_date: toLocalDate(),
          to_date: toLocalDate(),
          days_valid: 7,
          tz: 'Europe/Berlin',
        },
      });
      expect(link.status).toBe(200);
      await page.goto(`/share/${link.body.token}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expectAccessible(page, 'share report');

      // every onboarding step
      const fresh = await createUser();
      await signIn(page, fresh, { onboarded: false });
      await page.goto('/');
      await expect(page).toHaveURL(/\/onboarding$/);
      await expectAccessible(page, 'onboarding: goal');
      await page.getByRole('radio', { name: /Abnehmen/ }).check();
      await page.getByRole('button', { name: 'Weiter' }).click();
      await expectAccessible(page, 'onboarding: body');
      await page.getByLabel('Alter').fill('35');
      await page.getByRole('radio', { name: 'Weiblich' }).check();
      await page.getByLabel('Größe').fill('168');
      await page.getByLabel('Aktuelles Gewicht').fill('72,5');
      await page.getByRole('button', { name: 'Weiter' }).click();
      await expect(page.getByRole('heading', { name: 'Deine Tagesziele' })).toBeVisible();
      await expectAccessible(page, 'onboarding: targets');
      await page.getByRole('button', { name: 'Weiter' }).click();
      await expectAccessible(page, 'onboarding: preferences');
      await page.getByRole('button', { name: 'Weiter' }).click();
      await expect(page.getByRole('heading', { name: 'Sumlife installieren' })).toBeVisible();
      await expectAccessible(page, 'onboarding: install');
    });
  });
}
