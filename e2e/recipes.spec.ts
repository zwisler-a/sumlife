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
  seedFoods,
  signInContext,
  waitForSyncReady,
  type TestUser,
} from './fixtures';

// T08: custom foods (DB-3), recipes (DB-4) and Vorlagen (DB-5, ADR-0070).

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

async function openApp(page: Page, user: TestUser, path = '/rezepte') {
  await signInContext(page.context(), user);
  await page.goto(path);
  await waitForSyncReady(page, user.id);
}

/** Creates the custom food "Omas Apfelmus" through the form (80 kcal, 0.4/18/0.2 per 100 g). */
async function createApfelmus(page: Page) {
  await page.goto('/rezepte?tab=lebensmittel');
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
  await expect(page).toHaveURL(/\/rezepte\?tab=lebensmittel$/);
  await expect(page.getByRole('link', { name: 'Omas Apfelmus bearbeiten' })).toBeVisible();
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

    // in-app search (recipe ingredient picker): first result is the own food
    await page.goto('/rezepte/neu');
    await page.getByLabel('Lebensmittel suchen').fill('apfel');
    const results = page.getByRole('list', { name: 'Suchergebnisse' }).getByRole('button');
    await expect(results.first()).toHaveAccessibleName('Omas Apfelmus (Hausgemacht) hinzufügen');
    await expect(results.nth(1)).toBeVisible(); // catalog results follow

    // edit later
    await page.goto('/rezepte?tab=lebensmittel');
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

test.describe('Rezepte und Vorlagen', () => {
  test('create recipe → log 1 portion → day totals match per-serving math; save a Vorlage from Heute and re-log', async ({
    page,
  }) => {
    const user = await createOnboardedUser({ name: 'Rezept Rita' });
    await openApp(page, user);
    await createApfelmus(page);
    const today = await browserToday(page);

    // --- create recipe: 200 g Omas Apfelmus + 250 g Magerquark, yields 2 portions
    await page.goto('/rezepte');
    await expect(page.getByText('Noch keine Rezepte')).toBeVisible();
    await page.getByRole('link', { name: 'Neues Rezept' }).click();
    await page.getByLabel('Name des Rezepts').fill('Apfel-Quark');
    await page.getByLabel('Ergibt Portionen').fill('2');

    await page.getByLabel('Lebensmittel suchen').fill('apfel');
    await page.getByRole('button', { name: 'Omas Apfelmus (Hausgemacht) hinzufügen' }).click();
    await page.getByLabel('Menge von Omas Apfelmus (Hausgemacht)').fill('200');

    await page.getByLabel('Lebensmittel suchen').fill('Magerquark');
    await page.getByRole('button', { name: 'Magerquark hinzufügen', exact: true }).first().click();
    await page.getByLabel('Menge von Magerquark').fill('250');

    // per serving: (80·2 + 67·2.5) / 2 = 163.75 kcal; protein (0.4·2 + 12·2.5) / 2 = 15.4 g
    const perServing = page.getByTestId('recipe-per-serving');
    await expect(perServing).toContainText('164 kcal');
    await expect(perServing).toContainText('15,4 g');
    await expect(page.getByText('Gesamtgewicht: 450 g')).toBeVisible();
    await page.getByRole('button', { name: 'Rezept speichern' }).click();

    await expect(page).toHaveURL(/\/rezepte$/);
    await expect(page.getByText('164 kcal pro Portion · ergibt 2 Portionen')).toBeVisible();

    // --- log 1 portion today at 07:30
    await page.getByRole('button', { name: 'Apfel-Quark eintragen' }).click();
    const dialog = page.getByRole('dialog', { name: 'Apfel-Quark eintragen' });
    await expect(dialog.getByLabel('Portionen')).toHaveValue('1');
    await expect(dialog.getByLabel('Datum')).toHaveValue(today);
    await dialog.getByLabel('Uhrzeit').fill('07:30');
    await expect(dialog.getByTestId('recipe-log-preview')).toContainText('164 kcal');
    await dialog.getByRole('button', { name: 'Eintragen' }).click();
    await expect(page.getByText('Apfel-Quark eingetragen.')).toBeVisible();

    const entries = await localEntries(page, today);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      name: 'Apfel-Quark',
      quantity: 1,
      unit: 'serving',
      grams: 225,
      input_method: 'recipe',
    });
    expect(entries[0]!.recipe).not.toBe('');
    let totals = await dayTotals(page, today);
    expect(totals.kcal).toBeCloseTo(163.75, 6);
    expect(totals.protein_g).toBeCloseTo(15.4, 6);
    expect(totals.carbs_g).toBeCloseTo((18 * 2 + 4 * 2.5) / 2, 6);

    // synced: the server has the same entry (recipe relation pushed after the recipe)
    await expect.poll(async () => (await serverEntries(user, today)).length).toBe(1);
    expect((await serverEntries(user, today))[0]!.nutrients.kcal).toBeCloseTo(163.75, 6);

    // --- a second entry today, then save both as a Vorlage
    await page.evaluate(
      ([date]) =>
        (window.__sumlife!.repo('log_entries') as unknown as Repo).put({
          date,
          logged_at: Date.now(),
          food: '',
          recipe: '',
          name: 'Kaffee mit Milch',
          quantity: 1,
          unit: 'serving',
          grams: 250,
          nutrients: {
            kcal: 40,
            kj: 167.4,
            protein_g: 2.5,
            carbs_g: 3,
            sugar_g: 3,
            fat_g: 1.8,
            sat_fat_g: 1,
            fibre_g: 0,
            salt_g: 0.1,
          },
          input_method: 'quick_add',
        }),
      [today],
    );

    await page.getByRole('tab', { name: 'Vorlagen' }).click();
    await expect(page.getByText('Noch keine Vorlagen')).toBeVisible();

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

    // --- the Vorlage is listed under Rezepte → Vorlagen; log it at a chosen time
    await page.goto('/rezepte?tab=vorlagen');
    await expect(page.getByText('2 Lebensmittel · 204 kcal')).toBeVisible();
    await page.getByRole('button', { name: 'Mein Start eintragen' }).click();
    const logDialog = page.getByRole('dialog', { name: 'Mein Start eintragen' });
    await expect(logDialog.getByLabel('Datum')).toHaveValue(today);
    await logDialog.getByLabel('Uhrzeit').fill('09:45');
    await logDialog.getByRole('button', { name: 'Eintragen' }).click();
    await expect(page.getByText('Mein Start eingetragen.')).toBeVisible();
    const after = await localEntries(page, today);
    expect(after).toHaveLength(4);
    const templated = after.filter((e) => e.input_method === 'template');
    expect(templated).toHaveLength(2);
    expect(templated.map((e) => new Date(e.logged_at).toTimeString().slice(0, 5)).sort()).toEqual([
      '09:45',
      '09:45',
    ]);
    totals = await dayTotals(page, today);
    expect(totals.kcal).toBeCloseTo(2 * (163.75 + 40), 6);
    await expect.poll(async () => (await serverEntries(user, today)).length).toBe(4);

    // --- edit the recipe (yield 2 → 4) and delete it; diary entries stay
    await page.getByRole('tab', { name: 'Rezepte' }).click();
    await page.getByRole('link', { name: 'Apfel-Quark bearbeiten' }).click();
    await expect(page.getByLabel('Name des Rezepts')).toHaveValue('Apfel-Quark');
    await page.getByLabel('Ergibt Portionen').fill('4');
    await expect(page.getByTestId('recipe-per-serving')).toContainText('82 kcal');
    await page.getByRole('button', { name: 'Rezept speichern' }).click();
    await expect(page.getByText('82 kcal pro Portion · ergibt 4 Portionen')).toBeVisible();

    await page.getByRole('link', { name: 'Apfel-Quark bearbeiten' }).click();
    await page.getByRole('button', { name: 'Rezept löschen' }).click();
    await page
      .getByRole('dialog', { name: 'Rezept löschen?' })
      .getByRole('button', { name: 'Löschen' })
      .click();
    await expect(page).toHaveURL(/\/rezepte$/);
    await expect(page.getByText('Noch keine Rezepte')).toBeVisible();
    expect(await localEntries(page, today)).toHaveLength(4);
  });

  test('undo removes a logged Vorlage', async ({ page }) => {
    const user = await createOnboardedUser({ name: 'Undo Uwe' });
    await openApp(page, user);
    const today = await browserToday(page);
    await page.evaluate(() =>
      (window.__sumlife!.repo('meal_templates') as unknown as Repo).put({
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
      }),
    );
    await page.goto('/rezepte?tab=vorlagen');
    await page.getByRole('button', { name: 'Nussteller eintragen' }).click();
    await page
      .getByRole('dialog', { name: 'Nussteller eintragen' })
      .getByRole('button', { name: 'Eintragen' })
      .click();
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
