// T17: offline suite. After one online visit the whole app works without a network: every page
// opens from the service worker cache (also after a cold reload), and custom foods, Vorlagen,
// diary entries and weights created offline sync to the server and to a second device once the
// connection is back. Complements the focused offline tests in smoke, logging, sync and
// ai-logging specs.
import { expect, test, type Page } from '@playwright/test';
import {
  api,
  createOnboardedUser,
  seedFoods,
  signInContext,
  waitForServiceWorker,
  waitForSyncReady,
  type ListResult,
  type TestUser,
} from './fixtures';

/** Every page inside the layout, with its level-1 heading (static paths only). */
const PAGES: [path: string, heading: string | RegExp][] = [
  ['/', 'Heute'],
  ['/rezepte', 'Rezepte'],
  ['/einstellungen/lebensmittel', 'Eigene Lebensmittel'],
  ['/lebensmittel/neu', 'Eigenes Lebensmittel'],
  ['/fortschritt', 'Fortschritt'],
  ['/fortschritt/gewicht', /Gewicht/],
  ['/fortschritt/gewicht/import', /Gewicht|Import/],
  ['/einstellungen', 'Einstellungen'],
  ['/einstellungen/ziele', /Ziele/],
  ['/einstellungen/haushalt', 'Haushalt'],
  ['/einstellungen/konto', 'Konto & Daten'],
  ['/einstellungen/ernaehrung', /Ernährung/],
  ['/einstellungen/erinnerungen', /Erinnerungen/],
  ['/einstellungen/aktivitaet', /Aktivität/],
  ['/einstellungen/trainingstage', /Trainings/],
  ['/einstellungen/health-connect', /Health Connect/],
  ['/einstellungen/teilen', /teilen/i],
];

/** The user's own, not deleted records on the server. */
async function serverList<T>(user: TestUser, collection: string): Promise<T[]> {
  const filter = encodeURIComponent(`deleted = false && owner = "${user.id}"`);
  const res = await api<ListResult<T>>(
    `/api/collections/${collection}/records?perPage=200&filter=${filter}`,
    { token: user.token },
  );
  return res.body.items;
}

async function goOnlineFirst(page: Page, user: TestUser) {
  await signInContext(page.context(), user);
  await page.goto('/');
  await waitForSyncReady(page, user.id);
  await waitForServiceWorker(page);
}

test.beforeAll(async () => {
  await seedFoods();
});

test.describe('offline suite', () => {
  test('every page opens offline, also after a cold reload', async ({ page, context }) => {
    test.setTimeout(90_000);
    const user = await createOnboardedUser();
    await goOnlineFirst(page, user);
    await context.setOffline(true);
    try {
      for (const [path, heading] of PAGES) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1, name: heading }), path).toBeVisible();
        await expect(page.getByTestId('sync-status')).toHaveAccessibleName(/Offline/);
      }
      // client-side navigation through the bottom nav
      const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
      for (const label of ['Heute', 'Rezepte', 'Fortschritt', 'Einstellungen']) {
        await nav.getByRole('link', { name: label }).click();
        await expect(page.getByRole('heading', { level: 1, name: label })).toBeVisible();
      }
      // a new tab (cold start) still works
      const second = await context.newPage();
      await second.goto('/fortschritt');
      await expect(second.getByRole('heading', { level: 1, name: 'Fortschritt' })).toBeVisible();
      await second.close();
    } finally {
      await context.setOffline(false);
    }
  });

  test('food, diary, Vorlage and weight created offline sync to the server and a second device', async ({
    page,
    context,
    browser,
  }) => {
    test.setTimeout(120_000);
    const user = await createOnboardedUser({ name: 'Offline Olga' });
    await goOnlineFirst(page, user);

    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.getByTestId('sync-status')).toHaveAccessibleName(/Offline/);

      // custom food
      await page.goto('/lebensmittel/neu');
      await page.getByLabel('Name', { exact: true }).fill('Omas Apfelmus');
      await page.getByLabel('Marke (optional)').fill('Hausgemacht');
      await page.getByLabel('Energie (kcal)').fill('80');
      await page.getByLabel('Eiweiß').fill('0,4');
      await page.getByLabel('Kohlenhydrate').fill('18');
      await page.getByLabel('Fett', { exact: true }).fill('0,2');
      await page.getByRole('button', { name: 'Lebensmittel speichern' }).click();
      await expect(page).toHaveURL(/\/einstellungen\/lebensmittel$/);

      // the offline food, found by the local search and logged once
      await page.goto('/');
      await page
        .getByTestId('day-entries')
        .getByRole('button', { name: 'Eintragen', exact: true })
        .click();
      const sheet = page.getByRole('dialog', { name: 'Hinzufügen' });
      await sheet.getByLabel('Uhrzeit').fill('16:30');
      await sheet.getByRole('tab', { name: 'Suche' }).click();
      await sheet.getByLabel('Lebensmittel suchen').fill('apfelmus');
      await sheet
        .getByRole('region', { name: 'Deine Lebensmittel' })
        .getByRole('button', { name: /^Omas Apfelmus/ })
        .click();
      await sheet.getByLabel('Menge', { exact: true }).fill('250');
      await sheet.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
      await expect(sheet).toBeHidden();

      // quick add on Heute
      await page
        .getByTestId('day-entries')
        .getByRole('button', { name: 'Eintragen', exact: true })
        .click();
      await sheet.getByRole('tab', { name: 'Zuletzt' }).click();
      await sheet.getByRole('button', { name: 'Kalorien schnell eintragen' }).click();
      await sheet.getByLabel('Kalorien').fill('450');
      await sheet.getByRole('button', { name: 'Eintragen' }).click();
      await expect(sheet).toBeHidden();
      // 250 g × 80 kcal/100 g + 450 kcal
      await expect(page.getByTestId('day-summary').getByTestId('kcal-eaten')).toContainText('650 ');

      // both as a Vorlage
      const list = page.getByTestId('day-entries');
      await list.getByRole('button', { name: 'Auswählen' }).click();
      await list.getByRole('button', { name: 'Alle auswählen' }).click();
      await list.getByRole('button', { name: 'Als Vorlage speichern' }).click();
      const save = page.getByRole('dialog', { name: 'Als Vorlage speichern' });
      await save.getByLabel('Name').fill('Offline-Teller');
      await save.getByRole('button', { name: 'Vorlage speichern' }).click();
      await expect(page.getByText('Vorlage gespeichert.')).toBeVisible();

      // weight
      await page.goto('/fortschritt/gewicht');
      await page.getByRole('button', { name: 'Gewicht eintragen' }).click();
      const weight = page.getByRole('dialog', { name: 'Gewicht eintragen' });
      await weight.getByLabel('Gewicht').fill('68,4');
      await weight.getByRole('button', { name: 'Speichern' }).click();
      await expect(page.getByTestId('weight-entry')).toContainText('68,4 kg');

      // everything survives an offline reload, nothing reached the server yet
      await page.reload();
      await expect(page.getByTestId('weight-entry')).toContainText('68,4 kg');
      expect(await serverList(user, 'log_entries')).toHaveLength(0);
      const pending = await page.evaluate(
        () => (window.__sumlife!.status() as { pending: number }).pending,
      );
      expect(pending).toBeGreaterThanOrEqual(5);
    } finally {
      await context.setOffline(false);
    }

    // back online: everything is pushed
    await expect
      .poll(
        async () => ({
          foods: (await serverList<{ name_de: string }>(user, 'foods')).map((f) => f.name_de),
          templates: (await serverList<{ name: string }>(user, 'meal_templates')).map(
            (r) => r.name,
          ),
          entries: (await serverList<{ input_method: string }>(user, 'log_entries'))
            .map((e) => e.input_method)
            .sort(),
          weights: (await serverList<{ weight_kg: number }>(user, 'weight_entries')).map(
            (w) => w.weight_kg,
          ),
        }),
        { timeout: 30_000 },
      )
      .toEqual({
        foods: ['Omas Apfelmus'],
        templates: ['Offline-Teller'],
        entries: ['quick_add', 'search'],
        weights: [68.4],
      });
    await expect(page.getByTestId('sync-status')).not.toHaveAccessibleName(/Offline/);

    // a second device sees it all
    const other = await browser.newContext();
    try {
      await signInContext(other, user);
      const second = await other.newPage();
      await second.goto('/');
      await waitForSyncReady(second, user.id);
      await expect(second.getByTestId('day-summary').getByTestId('kcal-eaten')).toContainText(
        '650 ',
      );
      // Vorlagen live in the add sheet's Zuletzt tab (ADR-0089)
      await second
        .getByTestId('day-entries')
        .getByRole('button', { name: 'Eintragen', exact: true })
        .click();
      const sheet = second.getByRole('dialog', { name: 'Hinzufügen' });
      await sheet.getByRole('tab', { name: 'Zuletzt' }).click();
      await expect(
        sheet.getByRole('button', { name: 'Vorlage Offline-Teller eintragen' }),
      ).toBeVisible();
    } finally {
      await other.close();
    }
  });
});
