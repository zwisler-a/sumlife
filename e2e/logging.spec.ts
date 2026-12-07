import { expect, test, type Page } from '@playwright/test';
import { addDays, formatDateLongDe, toLocalDateInZone } from '@sumlife/shared';
import {
  api,
  createOnboardedUser,
  seedFoods,
  signIn,
  waitForServiceWorker,
  waitForSyncReady,
  type SeededFood,
  type TestUser,
} from './fixtures';
import {
  dayEntryNames,
  dayList,
  entryRow,
  expectDayKcal,
  kcalNutrients,
  seedLogEntry,
  serverEntries,
} from './fixtures/logging';

// T07 logging UI: Heute view + add sheet. Users get a 2000 kcal target valid from today
// (createOnboardedUser); the browser runs in Europe/Berlin.

const today = () => toLocalDateInZone(Date.now(), 'Europe/Berlin');

let foods: Record<string, SeededFood>;
test.beforeAll(async () => {
  foods = await seedFoods();
});

async function openToday(page: Page, user: TestUser, path = '/') {
  await signIn(page, user);
  await page.goto(path);
  await waitForSyncReady(page, user.id);
}

function sheet(page: Page) {
  return page.getByRole('dialog', { name: 'Hinzufügen' });
}

/** Opens the add sheet from the day list's "Eintragen" button; optionally sets the time. */
async function openAdd(page: Page, time?: string) {
  await dayList(page).getByRole('button', { name: 'Eintragen', exact: true }).click();
  await expect(sheet(page)).toBeVisible();
  if (time) await sheet(page).getByLabel('Uhrzeit').fill(time);
  return sheet(page);
}

/** Local "HH:MM" of an epoch ms in the browser's zone (Europe/Berlin). */
function berlinTime(ms: number): string {
  return new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(ms);
}

async function logMagerquarkViaSearch(page: Page, grams: string) {
  const s = await openAdd(page);
  await s.getByRole('tab', { name: 'Suche' }).click();
  await s.getByLabel('Lebensmittel suchen').fill('Magerquark');
  await s
    .getByRole('button', { name: /^Magerquark/ })
    .first()
    .click();
  await expect(s.getByRole('heading', { name: 'Magerquark' })).toBeVisible();
  await s.getByLabel('Einheit').selectOption('g');
  await s.getByLabel('Menge', { exact: true }).fill(grams);
  return s;
}

test.describe('logging', () => {
  test('logs a food via search with live preview and correct totals', async ({ page }) => {
    const user = await createOnboardedUser();
    await openToday(page, user);
    await expectDayKcal(page, '0', '2.000');

    const s = await logMagerquarkViaSearch(page, '200');
    // Magerquark: 67 kcal, 12 g protein per 100 g
    await expect(s.getByTestId('quantity-preview')).toContainText('134 kcal');
    await expect(s.getByTestId('quantity-preview')).toContainText('24 g Eiweiß');
    await s.getByLabel('Einheit').selectOption('serving');
    await expect(s.getByTestId('quantity-preview')).toContainText('= 250 g');
    await s.getByLabel('Einheit').selectOption('g');
    await s.getByLabel('Menge', { exact: true }).fill('200');
    await s.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
    await expect(s).toBeHidden();

    const row = entryRow(dayList(page), 'Magerquark');
    await expect(row).toContainText('200 g');
    await expect(row).toContainText('134 kcal');
    await expectDayKcal(page, '134', '1.866');
    await expect(page.getByTestId('day-summary')).toContainText('24 / 120 g');

    await expect
      .poll(async () => (await serverEntries(user)).map((e) => [e.name, e.grams, e.input_method]))
      .toEqual([['Magerquark', 200, 'search']]);
    const [entry] = await serverEntries(user);
    // linked to a catalog food (parallel spec files may have seeded the test foods twice)
    const linked = await api<{ name_de: string; owner: string }>(
      `/api/collections/foods/records/${entry!.food}`,
      { token: user.token },
    );
    expect(linked.body).toMatchObject({ name_de: 'Magerquark', owner: '' });
    expect(entry!.nutrients.kcal).toBe(134);
    // the logged catalog food is cached locally for offline re-use
    const cached = await page.evaluate(
      (id) => (window.__sumlife!.repo('foods') as { get(id: string): Promise<unknown> }).get(id),
      entry!.food,
    );
    expect(cached).toMatchObject({ name_de: 'Magerquark' });
  });

  test('re-logs from the recent list with the last quantity in at most 3 taps', async ({
    page,
  }) => {
    const user = await createOnboardedUser();
    await seedLogEntry(user, {
      date: addDays(today(), -1),
      name: 'Apfel',
      food: foods['e2e-apfel']!.id,
      quantity: 2,
      unit: 'piece',
      grams: 360,
      nutrients: kcalNutrients(187, 1.1, 50.4, 0.7),
    });
    await openToday(page, user);

    let taps = 0;
    // tap 1: the + button
    await page
      .getByRole('navigation', { name: 'Hauptnavigation' })
      .getByRole('button', { name: 'Hinzufügen' })
      .click();
    taps++;
    const s = sheet(page);
    // the sheet opens on Text (ADR-0073); tap 2: the Zuletzt tab
    await expect(s.getByRole('tab', { name: 'Text' })).toHaveAttribute('aria-selected', 'true');
    await s.getByRole('tab', { name: 'Zuletzt' }).click();
    taps++;
    // tap 3: the recent food (last quantity: 2 Stück)
    await s.getByRole('button', { name: 'Apfel erneut eintragen, 2 Stück' }).click();
    taps++;
    expect(taps).toBeLessThanOrEqual(3);

    await expect(s).toBeHidden();
    await expect(entryRow(page, 'Apfel')).toContainText('2 Stück');
    await expectDayKcal(page, '187', '1.813');
    await expect
      .poll(async () => (await serverEntries(user)).filter((e) => e.date === today()).length)
      .toBe(1);
  });

  test('adjusts the quantity of a recent food before logging', async ({ page }) => {
    const user = await createOnboardedUser();
    await seedLogEntry(user, {
      date: addDays(today(), -1),
      name: 'Apfel',
      food: foods['e2e-apfel']!.id,
      quantity: 1,
      unit: 'piece',
      grams: 180,
      nutrients: kcalNutrients(94),
    });
    await openToday(page, user);
    // the time chosen above the tabs carries over to the quantity screen
    const s = await openAdd(page, '19:20');
    await s.getByRole('tab', { name: 'Zuletzt' }).click();
    await s.getByRole('button', { name: 'Menge für Apfel anpassen' }).click();
    await expect(s.getByLabel('Einheit')).toHaveValue('piece');
    await expect(s.getByLabel('Uhrzeit')).toHaveValue('19:20');
    await s.getByLabel('Menge', { exact: true }).fill('3');
    await expect(s.getByTestId('quantity-preview')).toContainText('281 kcal');
    await s.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
    const row = entryRow(dayList(page), 'Apfel');
    await expect(row).toContainText('3 Stück');
    await expect(row).toContainText('281 kcal');
    await expect(row.getByTestId('day-entry-time')).toHaveText('19:20');
  });

  test('keeps focus inside the sheet when the step changes (WCAG 2.4.3, ADR-0068)', async ({
    page,
  }) => {
    const user = await createOnboardedUser();
    await openToday(page, user);
    const s = await openAdd(page);
    await s.getByRole('tab', { name: 'Suche' }).click();
    const search = s.getByLabel('Lebensmittel suchen');
    await search.fill('Apfel');
    // keyboard: Enter on a result opens the quantity form with the Menge field focused
    const result = s.getByRole('button', { name: /^Apfel/ }).first();
    await result.focus();
    await page.keyboard.press('Enter');
    await expect(s.getByRole('heading', { name: 'Apfel' })).toBeVisible();
    const amount = s.getByLabel('Menge', { exact: true });
    await expect(amount).toBeFocused();
    // the prefilled amount is selected: typing replaces it
    await page.keyboard.type('3');
    await expect(amount).toHaveValue('3');

    // Zurück returns focus to the search field
    await s.getByRole('button', { name: 'Zurück' }).click();
    await expect(search).toBeFocused();

    // tap: the Menge field is focused as well
    await search.fill('Apfel');
    await s
      .getByRole('button', { name: /^Apfel/ })
      .first()
      .click();
    await expect(s.getByLabel('Menge', { exact: true })).toBeFocused();
    await s.getByRole('button', { name: 'Zurück' }).click();
    await expect(search).toBeFocused();

    // Quick-Add from Zuletzt: its first field is focused; Zurück focuses the selected tab
    await s.getByRole('tab', { name: 'Zuletzt' }).click();
    await s.getByRole('button', { name: 'Kalorien schnell eintragen' }).click();
    await expect(s.getByLabel('Bezeichnung')).toBeFocused();
    await s.getByRole('button', { name: 'Zurück' }).click();
    await expect(s.getByRole('tab', { name: 'Zuletzt' })).toBeFocused();
  });

  test('quick-adds calories and macros without a food', async ({ page }) => {
    const user = await createOnboardedUser();
    await openToday(page, user);
    const s = await openAdd(page);
    await s.getByRole('tab', { name: 'Zuletzt' }).click();
    await s.getByRole('button', { name: 'Kalorien schnell eintragen' }).click();
    await s.getByRole('button', { name: 'Eintragen' }).click();
    await expect(s.getByText('Bitte gib die Kalorien ein.')).toBeVisible();
    await s.getByLabel('Bezeichnung').fill('Kuchen beim Bäcker');
    await s.getByLabel('Kalorien').fill('300');
    await s.getByLabel('Eiweiß').fill('5');
    await s.getByLabel('Fett').fill('12,5');
    await s.getByRole('button', { name: 'Eintragen' }).click();
    await expect(s).toBeHidden();

    await expect(entryRow(dayList(page), 'Kuchen beim Bäcker')).toContainText('300 kcal');
    await expectDayKcal(page, '300', '1.700');
    await expect(page.getByTestId('day-summary')).toContainText('12,5 / 67 g');
    await expect
      .poll(async () => (await serverEntries(user)).map((e) => [e.input_method, e.nutrients.kcal]))
      .toEqual([['quick_add', 300]]);
  });

  test('edits an entry: quantity and time, which moves it in the list', async ({ page }) => {
    const user = await createOnboardedUser();
    const at = (time: string) => {
      const [y, m, d] = today().split('-').map(Number) as [number, number, number];
      const [hh, mm] = time.split(':').map(Number) as [number, number];
      return new Date(y, m - 1, d, hh, mm).getTime();
    };
    const seeded = await seedLogEntry(user, {
      date: today(),
      name: 'Magerquark',
      food: foods['e2e-magerquark']!.id,
      quantity: 200,
      unit: 'g',
      grams: 200,
      nutrients: kcalNutrients(134, 24, 8, 0.4),
      logged_at: at('07:30'),
    });
    await seedLogEntry(user, {
      date: today(),
      name: 'Apfel',
      nutrients: kcalNutrients(94),
      logged_at: at('10:00'),
    });
    await openToday(page, user);
    await expect.poll(() => dayEntryNames(page)).toEqual(['Magerquark', 'Apfel']);

    await page.getByRole('button', { name: 'Magerquark bearbeiten' }).click();
    const edit = page.getByRole('dialog', { name: 'Eintrag bearbeiten' });
    await expect(edit.getByLabel('Menge', { exact: true })).toHaveValue('200');
    await expect(edit.getByLabel('Uhrzeit')).toHaveValue('07:30');
    await edit.getByLabel('Menge', { exact: true }).fill('300');
    await expect(edit.getByTestId('quantity-preview')).toContainText('201 kcal');
    await expect(edit.getByRole('combobox')).toHaveCount(1); // only the unit
    await edit.getByLabel('Uhrzeit').fill('12:15');
    await edit.getByRole('button', { name: 'Speichern' }).click();
    await expect(edit).toBeHidden();

    // later time → now after the apple
    await expect.poll(() => dayEntryNames(page)).toEqual(['Apfel', 'Magerquark']);
    const row = entryRow(dayList(page), 'Magerquark');
    await expect(row.getByTestId('day-entry-time')).toHaveText('12:15');
    await expect(row).toContainText('201 kcal');
    await expectDayKcal(page, '295', '1.705');
    await expect
      .poll(async () => {
        const e = (await serverEntries(user)).find((x) => x.id === seeded.id)!;
        return [berlinTime(e.logged_at), e.grams, e.nutrients.kcal, 'meal' in e];
      })
      .toEqual(['12:15', 300, 201, false]);
  });

  test('deletes an entry with a 5 second undo', async ({ page }) => {
    const user = await createOnboardedUser();
    const seeded = await seedLogEntry(user, {
      date: today(),
      name: 'Lachs',
      quantity: 150,
      unit: 'g',
      grams: 150,
      nutrients: kcalNutrients(312),
    });
    await openToday(page, user);
    const entryButton = page.getByRole('button', { name: 'Lachs bearbeiten' });

    await entryButton.click();
    await page.getByRole('button', { name: 'Eintrag löschen' }).click();
    await expect(entryButton).toBeHidden();
    await expectDayKcal(page, '0', '2.000');
    await expect(page.getByRole('status').filter({ hasText: '„Lachs“ gelöscht' })).toBeVisible();
    await page.getByRole('button', { name: 'Rückgängig' }).click();
    await expect(entryButton).toBeVisible();
    await expectDayKcal(page, '312', '1.688');

    // without undo the entry stays deleted after the toast is gone
    await entryButton.click();
    await page.getByRole('button', { name: 'Eintrag löschen' }).click();
    const toast = page.getByRole('status').filter({ hasText: '„Lachs“ gelöscht' });
    await expect(toast).toBeVisible();
    await expect(toast).toBeHidden({ timeout: 7_000 });
    await expect(entryButton).toBeHidden();
    await expect
      .poll(async () => (await serverEntries(user)).find((e) => e.id === seeded.id)?.deleted)
      .toBe(true);
  });

  test('copies a whole day, then selected entries, to another date (LOG-6)', async ({ page }) => {
    const user = await createOnboardedUser();
    const yesterday = addDays(today(), -1);
    const at = (date: string, time: string) => {
      const [y, m, d] = date.split('-').map(Number) as [number, number, number];
      const [hh, mm] = time.split(':').map(Number) as [number, number];
      return new Date(y, m - 1, d, hh, mm).getTime();
    };
    await seedLogEntry(user, {
      date: yesterday,
      name: 'Haferflocken',
      quantity: 60,
      grams: 60,
      nutrients: kcalNutrients(223),
      logged_at: at(yesterday, '07:15'),
    });
    await seedLogEntry(user, {
      date: yesterday,
      name: 'Reis, gekocht',
      quantity: 200,
      grams: 200,
      nutrients: kcalNutrients(260),
      logged_at: at(yesterday, '12:40'),
    });
    await seedLogEntry(user, {
      date: yesterday,
      name: 'Joghurt',
      quantity: 150,
      grams: 150,
      nutrients: kcalNutrients(90),
      logged_at: at(yesterday, '16:00'),
    });
    await openToday(page, user, `/?datum=${yesterday}`);
    await expect(page.getByTestId('today-date')).toHaveText('Gestern');
    await expectDayKcal(page, '573');

    // the whole day
    await page.getByRole('button', { name: 'Tag kopieren' }).click();
    const dialog = page.getByRole('dialog', { name: 'Tag kopieren' });
    await expect(dialog.getByLabel('Zieldatum')).toHaveValue(today());
    await dialog.getByRole('button', { name: 'Kopieren' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/3 Einträge nach .* kopiert/)).toBeVisible();

    await page.getByRole('button', { name: 'Zu heute' }).click();
    await expect(page.getByTestId('today-date')).toHaveText('Heute');
    await expect
      .poll(() => dayEntryNames(page))
      .toEqual(['Haferflocken', 'Reis, gekocht', 'Joghurt']);
    await expect(dayList(page).getByTestId('day-entry-time')).toHaveText([
      '07:15',
      '12:40',
      '16:00',
    ]);
    await expectDayKcal(page, '573', '1.427');

    // only the selected entries, to tomorrow
    const list = dayList(page);
    await list.getByRole('button', { name: 'Auswählen' }).click();
    await list.getByLabel('Reis, gekocht um 12:40 auswählen').check();
    await list.getByLabel('Joghurt um 16:00 auswählen').check();
    await expect(list.getByTestId('selection-count')).toHaveText('2 ausgewählt');
    await list.getByRole('toolbar').getByRole('button', { name: 'Kopieren' }).click();
    const selection = page.getByRole('dialog', { name: '2 Einträge kopieren' });
    await expect(selection.getByLabel('Zieldatum')).toHaveValue(addDays(today(), 1));
    await selection.getByRole('button', { name: 'Kopieren' }).click();
    await expect(selection).toBeHidden();
    await page.getByRole('button', { name: 'Nächster Tag' }).click();
    await expect(page.getByTestId('today-date')).toHaveText('Morgen');
    await expect.poll(() => dayEntryNames(page)).toEqual(['Reis, gekocht', 'Joghurt']);
    await expectDayKcal(page, '350');

    await expect
      .poll(async () =>
        (await serverEntries(user))
          .filter((e) => e.input_method === 'copy')
          .map((e) => `${e.date}/${berlinTime(e.logged_at)}/${e.name}`)
          .sort(),
      )
      .toEqual(
        [
          `${today()}/07:15/Haferflocken`,
          `${today()}/12:40/Reis, gekocht`,
          `${today()}/16:00/Joghurt`,
          `${addDays(today(), 1)}/12:40/Reis, gekocht`,
          `${addDays(today(), 1)}/16:00/Joghurt`,
        ].sort(),
      );
  });

  test('switches days and shows the target valid on that day', async ({ page }) => {
    const user = await createOnboardedUser();
    await openToday(page, user);
    await expect(page.getByTestId('today-date')).toHaveText('Heute');
    await page.getByRole('button', { name: 'Vorheriger Tag' }).click();
    await expect(page.getByTestId('today-date')).toHaveText('Gestern');
    await expect(page).toHaveURL(new RegExp(`datum=${addDays(today(), -1)}`));
    // the first target version starts today
    await expect(page.getByText('Für diesen Tag ist noch kein Ziel festgelegt.')).toBeVisible();
    // the + button logs to the day being viewed
    await page
      .getByRole('navigation', { name: 'Hauptnavigation' })
      .getByRole('button', { name: 'Hinzufügen' })
      .click();
    const yesterday = addDays(today(), -1);
    const s = sheet(page);
    await expect(s).toContainText(`Für ${formatDateLongDe(yesterday)}`);
    await s.getByRole('tab', { name: 'Zuletzt' }).click();
    await s.getByRole('button', { name: 'Kalorien schnell eintragen' }).click();
    await s.getByLabel('Kalorien').fill('320');
    await s.getByRole('button', { name: 'Eintragen' }).click();
    await expect(s).toBeHidden();
    await expect(page.getByTestId('today-date')).toHaveText('Gestern');
    await expectDayKcal(page, '320');
    await expect
      .poll(async () => (await serverEntries(user)).map((e) => `${e.date}/${e.nutrients.kcal}`))
      .toEqual([`${yesterday}/320`]);
    await page.getByRole('button', { name: 'Zu heute' }).click();
    await expect(page.getByTestId('today-date')).toHaveText('Heute');
    await expectDayKcal(page, '0', '2.000');
  });

  test('everything works offline and syncs on reconnect', async ({ page, context }) => {
    const user = await createOnboardedUser();
    await openToday(page, user);
    await waitForServiceWorker(page);

    // log once online so the food is cached locally
    const s = await logMagerquarkViaSearch(page, '100');
    await s.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
    await expect(entryRow(dayList(page), 'Magerquark')).toContainText('67 kcal');

    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.getByTestId('sync-status')).toHaveAccessibleName(/Offline/);
      await expectDayKcal(page, '67', '1.933');

      // search finds the cached food offline
      const offline = await openAdd(page, '00:01');
      await offline.getByRole('tab', { name: 'Suche' }).click();
      await offline.getByLabel('Lebensmittel suchen').fill('magerq');
      const local = offline.getByRole('region', { name: 'Deine Lebensmittel' });
      await local.getByRole('button', { name: /^Magerquark/ }).click();
      await offline.getByLabel('Menge', { exact: true }).fill('50');
      await offline.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
      await expectDayKcal(page, '101', '1.899');

      // recent list (one tap) and quick-add offline; "Zuletzt" follows logged_at, so the
      // re-log repeats the 100 g entry (later in the day than the 00:01 one)
      await openAdd(page, '23:58');
      await sheet(page).getByRole('tab', { name: 'Zuletzt' }).click();
      await sheet(page)
        .getByRole('button', { name: /^Magerquark erneut eintragen/ })
        .click();
      await expectDayKcal(page, '168', '1.832');
      await openAdd(page);
      await sheet(page).getByRole('tab', { name: 'Zuletzt' }).click();
      await sheet(page).getByRole('button', { name: 'Kalorien schnell eintragen' }).click();
      await sheet(page).getByLabel('Kalorien').fill('150');
      await sheet(page).getByRole('button', { name: 'Eintragen' }).click();
      await expectDayKcal(page, '318', '1.682');

      // edit and delete offline: the re-logged entry at 23:58 is the last row
      const rows = dayList(page).getByTestId('day-entry');
      await expect(rows).toHaveCount(4);
      await expect(rows.last()).toContainText('23:58');
      await rows.last().getByRole('button', { name: 'Magerquark bearbeiten' }).click();
      await page.getByRole('button', { name: 'Eintrag löschen' }).click();
      await expect(rows).toHaveCount(3);
      await expect(page.getByTestId('sync-status')).toHaveAccessibleName(/Offline/);

      // survives an offline reload
      await page.reload();
      await expectDayKcal(page, '251', '1.749');
    } finally {
      await context.setOffline(false);
    }

    await expect
      .poll(
        async () =>
          (await serverEntries(user))
            .filter((e) => !e.deleted)
            .map((e) => `${e.name}:${e.nutrients.kcal}`)
            .sort(),
        { timeout: 20_000 },
      )
      .toEqual(['Magerquark:34', 'Magerquark:67', 'Schnelleintrag:150']);
  });

  test('a second device finds the logged catalog foods offline (ADR-0055)', async ({
    page,
    browser,
  }) => {
    const user = await createOnboardedUser();
    await openToday(page, user);
    const s = await logMagerquarkViaSearch(page, '100');
    await s.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
    await expect.poll(async () => (await serverEntries(user)).length).toBe(1);

    // a fresh browser profile: empty IndexedDB, like a new phone or after a sign-out
    const second = await browser.newContext();
    try {
      const other = await second.newPage();
      await openToday(other, user);
      await expectDayKcal(other, '67', '1.933');
      await second.setOffline(true);
      const offline = await openAdd(other);
      await offline.getByRole('tab', { name: 'Suche' }).click();
      await offline.getByLabel('Lebensmittel suchen').fill('magerq');
      const local = offline.getByRole('region', { name: 'Deine Lebensmittel' });
      await local.getByRole('button', { name: /^Magerquark/ }).click();
      await offline.getByLabel('Menge', { exact: true }).fill('50');
      await offline.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
      await expectDayKcal(other, '101', '1.899');
    } finally {
      await second.close();
    }
  });
});
