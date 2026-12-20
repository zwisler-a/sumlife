import { expect, test, type Page } from '@playwright/test';
import {
  sumNutrients,
  type FoodRecord,
  type LogEntryRecord,
  type NutrientSet,
} from '@sumlife/shared';
import {
  api,
  createOnboardedUser,
  externalBaseUrl,
  seedFoods,
  signInContext,
  waitForSyncReady,
  type TestUser,
} from './fixtures';

// T08: custom foods (DB-3) in Einstellungen → Eigene Lebensmittel and Vorlagen (DB-5, ADR-0070)
// in the add sheet's Zuletzt tab; the nav's Rezepte page shows Mealie recipes only (ADR-0089).

type Repo = {
  query(): Promise<Record<string, unknown>[]>;
  byIndex(index: string, value: unknown): Promise<Record<string, unknown>[]>;
  put(input: Record<string, unknown>): Promise<Record<string, unknown>>;
};

/** Today's local date as the app sees it (browser time zone). */
function browserToday(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  });
}

/** Diary entries of a date from the local database (what Heute renders from). */
function localEntries(page: Page, date: string): Promise<LogEntryRecord[]> {
  return page.evaluate(
    (d) =>
      (window.__sumlife!.repo('log_entries') as unknown as Repo).byIndex('date', d) as Promise<
        never[]
      >,
    date,
  );
}

async function dayTotals(page: Page, date: string): Promise<NutrientSet> {
  return sumNutrients((await localEntries(page, date)).map((e) => e.nutrients));
}

async function serverEntries(user: TestUser, date: string): Promise<LogEntryRecord[]> {
  const filter = encodeURIComponent(`date = "${date}" && deleted = false`);
  const res = await api<{ items: LogEntryRecord[] }>(
    `/api/collections/log_entries/records?filter=${filter}&perPage=100`,
    { token: user.token },
  );
  return res.body.items;
}

async function openApp(page: Page, user: TestUser, path = '/') {
  await signInContext(page.context(), user);
  await page.goto(path);
  await waitForSyncReady(page, user.id);
}

/** Creates the custom food "Omas Apfelmus" through the form (80 kcal, 0.4/18/0.2 per 100 g). */
async function createApfelmus(page: Page) {
  await page.goto('/einstellungen/lebensmittel');
  await page.getByRole('link', { name: 'Neues Lebensmittel' }).click();
  await expect(page.getByRole('heading', { name: 'Eigenes Lebensmittel' })).toBeVisible();
  await page.getByLabel('Name', { exact: true }).fill('Omas Apfelmus');
  await page.getByLabel('Marke (optional)').fill('Hausgemacht');
  await page.getByLabel('Energie (kcal)').fill('80');
  await page.getByLabel('Eiweiß').fill('0,4');
  await page.getByLabel('Kohlenhydrate').fill('18');
  await page.getByLabel('davon Zucker').fill('16');
  await page.getByLabel('Fett', { exact: true }).fill('0,2');
  await page.getByRole('button', { name: 'Portion hinzufügen' }).click();
  await page.getByLabel('Bezeichnung der Portion 1').fill('1 Glas');
  await page.getByLabel('Menge der Portion 1').fill('350');
  await page.getByRole('button', { name: 'Lebensmittel speichern' }).click();
  await expect(page).toHaveURL(/\/einstellungen\/lebensmittel$/);
  await expect(page.getByRole('link', { name: 'Omas Apfelmus bearbeiten' })).toBeVisible();
}

/** Opens the add sheet from Heute on its Zuletzt tab, where the Vorlagen are (ADR-0089). */
async function openSheetVorlagen(page: Page) {
  await page.goto('/');
  await page
    .getByTestId('day-entries')
    .getByRole('button', { name: 'Eintragen', exact: true })
    .click();
  const sheet = page.getByRole('dialog', { name: 'Hinzufügen' });
  await sheet.getByRole('tab', { name: 'Zuletzt' }).click();
  return sheet;
}

const NUSSTELLER = {
  name: 'Nussteller',
  items: [
    {
      food_id: '',
      name: 'Nüsse',
      quantity: 30,
      unit: 'g',
      grams: 30,
      nutrients: {
        kcal: 180,
        kj: 753,
        protein_g: 6,
        carbs_g: 4,
        sugar_g: 1,
        fat_g: 16,
        sat_fat_g: 2,
        fibre_g: 2,
        salt_g: 0,
      },
    },
  ],
};

function seedNussteller(page: Page) {
  return page.evaluate(
    (tpl) => (window.__sumlife!.repo('meal_templates') as unknown as Repo).put(tpl),
    NUSSTELLER,
  );
}

test.beforeAll(async () => {
  await seedFoods();
});

test.describe('Eigene Lebensmittel', () => {
  test('custom food validates, saves, is editable and appears first in search', async ({
    page,
  }) => {
    const user = await createOnboardedUser({ name: 'Lebensmittel Lena' });
    await openApp(page, user);

    // the list lives in Einstellungen now (ADR-0089)
    await page
      .getByRole('navigation', { name: 'Hauptnavigation' })
      .getByRole('link', { name: 'Einstellungen' })
      .click();
    await page.getByRole('link', { name: /Eigene Lebensmittel/ }).click();
    await expect(page).toHaveURL(/\/einstellungen\/lebensmittel$/);
    await expect(page).toHaveTitle('Eigene Lebensmittel – Sumlife');
    await expect(page.getByText('Noch keine eigenen Lebensmittel')).toBeVisible();

    // validation in German
    await page.goto('/lebensmittel/neu');
    await page.getByLabel('Barcode (optional)').fill('4006381333932');
    await page.getByRole('button', { name: 'Lebensmittel speichern' }).click();
    await expect(page.getByText('Bitte gib einen Namen ein.')).toBeVisible();
    await expect(page.getByText('Bitte gib den Brennwert in kcal oder kJ ein.')).toBeVisible();
    await expect(page.getByText('Dieser Barcode ist ungültig.', { exact: false })).toBeVisible();

    await createApfelmus(page);

    // stored locally with derived kJ, synced to the server as an own food
    const local = (await page.evaluate(() =>
      (window.__sumlife!.repo('foods') as unknown as Repo).query(),
    )) as unknown as FoodRecord[];
    const food = local.find((f) => f.name_de === 'Omas Apfelmus')!;
    expect(food).toMatchObject({ owner: user.id, source: 'user', brand: 'Hausgemacht' });
    expect(food.nutrients_per_100.kj).toBeCloseTo(334.7, 1);
    expect(food.servings).toEqual([{ label: '1 Glas', grams: 350 }]);

    await expect
      .poll(async () => {
        const res = await api<FoodRecord>(`/api/collections/foods/records/${food.id}`, {
          token: user.token,
        });
        return res.status;
      })
      .toBe(200);

    // server search: own custom food ranks above the catalog's Apfel/Apfelmus
    await expect
      .poll(async () => {
        const res = await api<FoodRecord[]>('/api/sumlife/foods/search?q=apfel', {
          token: user.token,
        });
        return res.body[0]?.id;
      })
      .toBe(food.id);

    // in-app search (add sheet): the own food is offered
    await page.goto('/');
    await page
      .getByTestId('day-entries')
      .getByRole('button', { name: 'Eintragen', exact: true })
      .click();
    const sheet = page.getByRole('dialog', { name: 'Hinzufügen' });
    await sheet.getByRole('tab', { name: 'Suche' }).click();
    await sheet.getByLabel('Lebensmittel suchen').fill('apfel');
    await expect(sheet.getByRole('button', { name: /^Omas Apfelmus/ }).first()).toBeVisible();
    await page.keyboard.press('Escape');

    // edit later
    await page.goto('/einstellungen/lebensmittel');
    await page.getByRole('link', { name: 'Omas Apfelmus bearbeiten' }).click();
    await expect(page.getByRole('heading', { name: 'Lebensmittel bearbeiten' })).toBeVisible();
    await expect(page.getByLabel('Energie (kcal)')).toHaveValue('80');
    await page.getByLabel('Energie (kcal)').fill('85');
    await page.getByRole('button', { name: 'Lebensmittel speichern' }).click();
    await expect(page.getByText('85 kcal / 100 g')).toBeVisible();
    await expect
      .poll(async () => {
        const res = await api<FoodRecord>(`/api/collections/foods/records/${food.id}`, {
          token: user.token,
        });
        return res.body.nutrients_per_100?.kcal;
      })
      .toBe(85);
  });
});

test.describe('Vorlagen', () => {
  test('save a Vorlage from Heute and re-log it from the add sheet; Rezepte has no Vorlagen', async ({
    page,
  }) => {
    const user = await createOnboardedUser({ name: 'Vorlagen Vera' });
    await openApp(page, user);
    const today = await browserToday(page);

    // the nav's Rezepte page only shows Mealie recipes, no Vorlagen or own foods (ADR-0089); a
    // container under test (E2E_BASE_URL) has no Mealie configured and shows the setup hint
    await page
      .getByRole('navigation', { name: 'Hauptnavigation' })
      .getByRole('link', { name: 'Rezepte' })
      .click();
    await expect(page).toHaveURL(/\/rezepte$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Rezepte' })).toBeVisible();
    await expect(page.getByRole('tab')).toHaveCount(0);
    await expect(
      externalBaseUrl
        ? page.getByText('Rezepte kommen aus Mealie')
        : page.getByRole('list', { name: 'Rezepte aus Mealie' }),
    ).toBeVisible();
    await expect(page.getByText(/Vorlage/)).toHaveCount(0);

    // no Vorlage yet: the add sheet explains where they come from
    let sheet = await openSheetVorlagen(page);
    await expect(sheet.getByRole('region', { name: 'Vorlagen' })).toContainText(
      'Als Vorlage speichern',
    );
    await page.keyboard.press('Escape');

    // --- two entries today, then save both as a Vorlage
    const entry = (name: string, kcal: number, protein_g: number) =>
      page.evaluate(
        ([date, n, k, p]) =>
          (window.__sumlife!.repo('log_entries') as unknown as Repo).put({
            date,
            logged_at: Date.now(),
            food: '',
            name: n,
            quantity: 1,
            unit: 'serving',
            grams: 250,
            nutrients: {
              kcal: k,
              kj: k * 4.184,
              protein_g: p,
              carbs_g: 3,
              sugar_g: 3,
              fat_g: 1.8,
              sat_fat_g: 1,
              fibre_g: 0,
              salt_g: 0.1,
            },
            input_method: 'quick_add',
          }),
        [today, name, kcal, protein_g] as const,
      );
    await entry('Apfel-Quark', 163.75, 15.4);
    await entry('Kaffee mit Milch', 40, 2.5);

    // --- on Heute: select both entries → "Als Vorlage speichern"
    await page.goto('/');
    const list = page.getByTestId('day-entries');
    await expect(list.getByTestId('day-entry')).toHaveCount(2);
    await list.getByRole('button', { name: 'Auswählen' }).click();
    await list.getByRole('button', { name: 'Alle auswählen' }).click();
    await list.getByRole('button', { name: 'Als Vorlage speichern' }).click();
    const save = page.getByRole('dialog', { name: 'Als Vorlage speichern' });
    const included = save.getByRole('region', { name: 'Enthaltene Einträge' });
    await expect(included).toContainText('Apfel-Quark · 164 kcal');
    await expect(included).toContainText('Kaffee mit Milch · 40 kcal');
    await save.getByLabel('Name').fill('Mein Start');
    await save.getByRole('button', { name: 'Vorlage speichern' }).click();
    await expect(page.getByText('Vorlage gespeichert.')).toBeVisible();

    // --- the Vorlage is listed in the add sheet's Zuletzt tab; log it at the sheet's time
    sheet = await openSheetVorlagen(page);
    const vorlagen = sheet.getByRole('region', { name: 'Vorlagen' });
    await expect(vorlagen.getByText('2 Lebensmittel · 204 kcal')).toBeVisible();
    await sheet.getByLabel('Uhrzeit').fill('09:45');
    await vorlagen.getByRole('button', { name: 'Vorlage Mein Start eintragen' }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByText('Mein Start eingetragen.')).toBeVisible();
    const after = await localEntries(page, today);
    expect(after).toHaveLength(4);
    const templated = after.filter((e) => e.input_method === 'template');
    expect(templated).toHaveLength(2);
    expect(templated.map((e) => new Date(e.logged_at).toTimeString().slice(0, 5)).sort()).toEqual([
      '09:45',
      '09:45',
    ]);
    const totals = await dayTotals(page, today);
    expect(totals.kcal).toBeCloseTo(2 * (163.75 + 40), 6);
    expect(totals.protein_g).toBeCloseTo(2 * (15.4 + 2.5), 6);
    await expect.poll(async () => (await serverEntries(user, today)).length).toBe(4);
  });

  test('old /rezepte and /vorlagen links land on Rezepte or Eigene Lebensmittel (ADR-0089)', async ({
    page,
  }) => {
    const user = await createOnboardedUser({ name: 'Link Lars' });
    await openApp(page, user, '/vorlagen');
    await expect(page).toHaveURL(/\/rezepte$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Rezepte' })).toBeVisible();
    await expect(page).toHaveTitle('Rezepte – Sumlife');
    for (const old of ['/vorlagen?tab=lebensmittel', '/rezepte?tab=lebensmittel']) {
      await page.goto(old);
      await expect(page).toHaveURL(/\/einstellungen\/lebensmittel$/);
      await expect(
        page.getByRole('heading', { level: 1, name: 'Eigene Lebensmittel' }),
      ).toBeVisible();
    }
    for (const old of [
      '/vorlagen?tab=rezepte',
      '/vorlagen?tab=vorlagen',
      '/rezepte?tab=vorlagen',
      '/rezepte/neu',
      '/rezepte/import',
      '/rezepte/abcdefghijklmno',
    ]) {
      await page.goto(old);
      await expect(page, old).toHaveURL(/\/rezepte$/);
      await expect(page.getByRole('heading', { level: 1, name: 'Rezepte' })).toBeVisible();
    }
  });

  test('rename and delete a Vorlage in the add sheet, with undo (ADR-0089)', async ({ page }) => {
    const user = await createOnboardedUser({ name: 'Verwalte Vroni' });
    await openApp(page, user);
    const saved = await seedNussteller(page);
    const serverName = async () => {
      const res = await api<{ name: string; deleted: boolean }>(
        `/api/collections/meal_templates/records/${String(saved.id)}`,
        { token: user.token },
      );
      return res.status === 200 ? `${res.body.name}${res.body.deleted ? ' (gelöscht)' : ''}` : '';
    };
    await expect.poll(serverName).toBe('Nussteller');

    const sheet = await openSheetVorlagen(page);
    await sheet.getByRole('button', { name: 'Vorlage Nussteller bearbeiten' }).click();
    await expect(sheet.getByRole('heading', { name: 'Vorlage bearbeiten' })).toBeFocused();
    await expect(sheet.getByRole('region', { name: 'Enthaltene Lebensmittel' })).toContainText(
      'Nüsse · 180 kcal',
    );
    await sheet.getByLabel('Name').fill('Nüsse am Abend');
    await sheet.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByText('Vorlage umbenannt.')).toBeVisible();
    await expect(sheet.getByRole('tab', { name: 'Zuletzt' })).toBeFocused();
    await expect.poll(serverName).toBe('Nüsse am Abend');

    await sheet.getByRole('button', { name: 'Vorlage Nüsse am Abend bearbeiten' }).click();
    await sheet.getByRole('button', { name: 'Vorlage löschen' }).click();
    await expect(page.getByText('Vorlage gelöscht.')).toBeVisible();
    const vorlagen = sheet.getByRole('region', { name: 'Vorlagen' });
    await expect(vorlagen.getByRole('button', { name: /Nüsse am Abend/ })).toHaveCount(0);
    await expect.poll(serverName).toBe('Nüsse am Abend (gelöscht)');
    await page.getByRole('button', { name: 'Rückgängig' }).click();
    await expect(
      vorlagen.getByRole('button', { name: 'Vorlage Nüsse am Abend eintragen' }),
    ).toBeVisible();
    await expect.poll(serverName).toBe('Nüsse am Abend');
  });

  test('undo removes a logged Vorlage', async ({ page }) => {
    const user = await createOnboardedUser({ name: 'Undo Uwe' });
    await openApp(page, user);
    const today = await browserToday(page);
    await seedNussteller(page);
    const sheet = await openSheetVorlagen(page);
    await sheet.getByRole('button', { name: 'Vorlage Nussteller eintragen' }).click();
    await expect(sheet).toBeHidden();
    await expect.poll(async () => (await localEntries(page, today)).length).toBe(1);
    expect((await localEntries(page, today))[0]).toMatchObject({
      name: 'Nüsse',
      input_method: 'template',
    });
    expect((await localEntries(page, today))[0]).not.toHaveProperty('meal');
    await page.getByRole('button', { name: 'Rückgängig' }).click();
    await expect.poll(async () => (await localEntries(page, today)).length).toBe(0);
  });
});
