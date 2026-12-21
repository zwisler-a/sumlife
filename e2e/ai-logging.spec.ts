import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import {
  api,
  createOnboardedUser,
  seedFoods,
  signIn,
  waitForSyncReady,
  type ListResult,
  type TestUser,
} from './fixtures';
import { dayList, expandGroups, expectDayKcal, serverEntries } from './fixtures/logging';

// T11 AI logging UI (Gemini mocked: GEMINI_MOCK=1 in the e2e PocketBase). The mock picks photo
// fixtures by image fingerprint, so tests pin one via X-Sumlife-Mock-Fixture.

test.beforeAll(async () => {
  await seedFoods();
});

async function openToday(page: Page, user: TestUser) {
  await signIn(page, user);
  await page.goto('/');
  await waitForSyncReady(page, user.id);
}

function sheet(page: Page) {
  return page.getByRole('dialog', { name: 'Hinzufügen' });
}

/** Opens the add sheet from the Heute list, optionally sets the time, then picks a tab. */
async function openTab(page: Page, tab: 'Foto' | 'Text', time?: string) {
  await dayList(page).getByRole('button', { name: 'Eintragen', exact: true }).click();
  const s = sheet(page);
  await expect(s).toBeVisible();
  if (time) await s.getByLabel('Uhrzeit').fill(time);
  await s.getByRole('tab', { name: tab }).click();
  return s;
}

/** Pins the mock fixture for an AI route and records the requests. */
async function pinFixture(page: Page, route: 'photo' | 'label' | 'text', fixture: string) {
  const requests: Request[] = [];
  await page.route(`**/api/sumlife/ai/${route}`, async (r) => {
    requests.push(r.request());
    await r.continue({ headers: { ...r.request().headers(), 'x-sumlife-mock-fixture': fixture } });
  });
  return requests;
}

/** A PNG of the given size, drawn in the browser (stands in for a camera photo). */
async function makePng(page: Page, width: number, height: number): Promise<Buffer> {
  const base64 = await page.evaluate(
    ({ width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d')!;
      const gradient = ctx.createLinearGradient(0, 0, width, height);
      gradient.addColorStop(0, '#d97706');
      gradient.addColorStop(1, '#65a30d');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, Math.min(width, height) / 3, 0, Math.PI * 2);
      ctx.fill();
      return canvas.toDataURL('image/png').split(',')[1]!;
    },
    { width, height },
  );
  return Buffer.from(base64, 'base64');
}

/** Width/height from the first JPEG SOF marker in a buffer (multipart body). */
function jpegSize(body: Buffer): { width: number; height: number } | null {
  const start = body.indexOf(Buffer.from([0xff, 0xd8, 0xff]));
  if (start < 0) return null;
  for (let i = start + 2; i < body.length - 9; i++) {
    if (body[i] === 0xff && (body[i + 1] === 0xc0 || body[i + 1] === 0xc2)) {
      return { height: body.readUInt16BE(i + 5), width: body.readUInt16BE(i + 7) };
    }
  }
  return null;
}

function reviewItems(s: Locator) {
  return s.getByTestId('ai-review-item');
}

/** "Gesamt: 1.234 kcal · …" → "1.234" */
async function reviewTotalKcal(s: Locator): Promise<string> {
  const text = (await s.getByTestId('ai-review-total').textContent()) ?? '';
  const match = /Gesamt:\s*([\d.]+)\s*kcal/.exec(text);
  if (!match) throw new Error(`no total in "${text}"`);
  return match[1]!;
}

type ServerFood = {
  id: string;
  name_de: string;
  source: string;
  owner: string;
  allergens: string[] | null;
  diet_flags: string[] | null;
};

async function ownServerFoods(user: TestUser): Promise<ServerFood[]> {
  const res = await api<ListResult<ServerFood>>(
    `/api/collections/foods/records?perPage=200&filter=${encodeURIComponent(`owner='${user.id}'`)}`,
    { token: user.token },
  );
  return res.body.items;
}

test.describe('AI logging', () => {
  test('photo → review (edit, remove, add, low confidence) → confirm → entries in Heute', async ({
    page,
  }) => {
    const user = await createOnboardedUser();
    await openToday(page, user);
    const requests = await pinFixture(page, 'photo', 'photo-03-haehnchen-reis-brokkoli');
    const s = await openTab(page, 'Foto', '12:20');

    // a 3000×2000 photo is downscaled to 1024×683 JPEG before upload
    const png = await makePng(page, 3000, 2000);
    await s
      .getByLabel('Bild der Mahlzeit auswählen')
      .setInputFiles({ name: 'teller.png', mimeType: 'image/png', buffer: png });
    await expect(s.getByTestId('ai-review')).toBeVisible({ timeout: 20_000 });
    expect(requests).toHaveLength(1);
    const body = requests[0]!.postDataBuffer()!;
    expect(body.includes(Buffer.from('Content-Type: image/jpeg'))).toBe(true);
    expect(jpegSize(body)).toEqual({ width: 1024, height: 683 });

    // only the review is shown: no tab chips, and the one logging action is in view right away
    await expect(s.getByRole('tab')).toHaveCount(0);
    await expect(s.getByRole('button', { name: '4 Lebensmittel eintragen' })).toBeInViewport();

    // 4 items with confidence badges; the low-confidence one is highlighted
    const items = reviewItems(s);
    await expect(items).toHaveCount(4);
    await expect(s.getByTestId('confidence-badge')).toHaveCount(4);
    await expect(items.nth(3)).toHaveAttribute('data-low', 'true');
    await expect(items.nth(3).getByText('Unsicher', { exact: true })).toBeVisible();
    await expect(items.nth(0)).not.toHaveAttribute('data-low', 'true');
    await expect(s.getByText('Bratfett geschätzt.')).toBeVisible();

    // edit grams, rename the oil (becomes an AI food), remove broccoli, add Magerquark
    await s.getByLabel('Menge von Reis, gekocht').fill('200');
    await expect(items.nth(1).getByTestId('ai-review-kcal')).toHaveText('260 kcal');
    await s.getByLabel('Name von Eintrag 4').fill('Rapsöl');
    await s.getByRole('button', { name: 'Brokkoli, gedünstet entfernen' }).click();
    await expect(items).toHaveCount(3);
    await s.getByRole('button', { name: 'Weiteres Lebensmittel' }).click();
    await s.getByLabel('Lebensmittel suchen').fill('Magerquark');
    await s
      .getByRole('button', { name: /^Magerquark/ })
      .first()
      .click();
    await expect(items).toHaveCount(4);
    await s.getByLabel('Menge von Magerquark').fill('150');
    // no meal to pick: the review logs at the time chosen in the sheet
    await expect(s.getByLabel('Uhrzeit')).toHaveValue('12:20');
    await expect(s.getByRole('combobox')).toHaveCount(0);

    // 150 g × 165 + 200 g × 130 + 8 g × 884 + 150 g × 67 → 248 + 260 + 71 + 101
    const total = await reviewTotalKcal(s);
    expect(total).toBe('680');
    await s.getByRole('button', { name: '4 Lebensmittel eintragen' }).click();
    await expect(s).toBeHidden();
    await expect(page.getByText('4 Einträge gespeichert')).toBeVisible();

    const list = dayList(page);
    // one photo = one group row at the review's time (ADR-0075)
    const group = list.getByTestId('day-group');
    await expect(group).toHaveAttribute('data-count', '4');
    await expect(group).toContainText('Foto · 4 Zutaten');
    await expect(list.getByTestId('day-entry-time')).toHaveText(['12:20']);
    await expandGroups(page);
    for (const name of ['Hähnchenbrust, gebraten', 'Reis, gekocht', 'Rapsöl', 'Magerquark']) {
      await expect(list.getByRole('button', { name: `${name} bearbeiten` })).toBeVisible();
    }
    await expect(list.getByRole('button', { name: /Brokkoli/ })).toHaveCount(0);
    await expectDayKcal(page, total);

    // synced: entries with input_method photo; matched foods linked, the renamed oil as AI food
    await expect.poll(async () => (await serverEntries(user)).length, { timeout: 10_000 }).toBe(4);
    const entries = await serverEntries(user);
    expect(entries.every((e) => e.input_method === 'photo' && !('meal' in e))).toBe(true);
    expect(entries.every((e) => e.food !== '')).toBe(true);
    const rice = entries.find((e) => e.name === 'Reis, gekocht')!;
    expect(rice).toMatchObject({ grams: 200, unit: 'g' });
    await expect
      .poll(async () => (await ownServerFoods(user)).map((f) => f.name_de))
      .toEqual(['Rapsöl']);
    const [oil] = await ownServerFoods(user);
    expect(oil!.source).toBe('ai');
    expect(entries.find((e) => e.name === 'Rapsöl')!.food).toBe(oil!.id);
    // the matched catalog food is cached locally for offline re-logging
    const cached = await page.evaluate(async (id) => {
      const repo = window.__sumlife!.repo('foods') as { get: (id: string) => Promise<unknown> };
      return (await repo.get(id)) !== undefined;
    }, rice.food);
    expect(cached).toBe(true);
    // the queue item is gone
    expect(await page.evaluate(() => window.__sumlife!.aiQueue())).toHaveLength(0);
  });

  test('text → review → confirm logs entries', async ({ page }) => {
    const user = await createOnboardedUser();
    await openToday(page, user);
    const s = await openTab(page, 'Text');
    await s.getByLabel('Was hast du gegessen?').fill('2 Eier und eine Scheibe Roggenbrot');
    await s.getByRole('button', { name: 'Analysieren' }).click();
    await expect(s.getByTestId('ai-review')).toBeVisible({ timeout: 20_000 });
    await expect(reviewItems(s)).toHaveCount(2);
    await expect(s.getByLabel('Name von Eintrag 1')).toHaveValue('Ei, gekocht');
    await expect(s.getByLabel('Name von Eintrag 2')).toHaveValue('Roggenbrot');
    // 116 g × 155 = 180 kcal, 45 g × 259 = 117 kcal
    expect(await reviewTotalKcal(s)).toBe('297');
    // one time field in the dialog: the review's (the sheet hides its own during the review)
    await expect(s.getByLabel('Uhrzeit')).toHaveCount(1);
    await s.getByLabel('Uhrzeit').fill('08:10');
    await s.getByRole('button', { name: '2 Lebensmittel eintragen' }).click();
    await expect(s).toBeHidden();

    const list = dayList(page);
    await expect(list.getByTestId('day-group')).toContainText('Text · 2 Zutaten');
    await expect(list.getByTestId('day-entry-time')).toHaveText(['08:10']);
    await expandGroups(page);
    await expect(list.getByRole('button', { name: 'Ei, gekocht bearbeiten' })).toBeVisible();
    await expect(list.getByRole('button', { name: 'Roggenbrot bearbeiten' })).toBeVisible();
    await expectDayKcal(page, '297', '1.703');
    await expect
      .poll(async () => (await serverEntries(user)).map((e) => [e.name, e.input_method]))
      .toEqual(
        expect.arrayContaining([
          ['Ei, gekocht', 'text'],
          ['Roggenbrot', 'text'],
        ]),
      );
  });

  test('label photo prefills the custom food form', async ({ page }) => {
    const user = await createOnboardedUser();
    await openToday(page, user);
    const requests = await pinFixture(page, 'label', 'label-haferdrink');
    const s = await openTab(page, 'Foto');
    await s.getByLabel('Nährwert-Etikett fotografieren oder auswählen').setInputFiles({
      name: 'etikett.png',
      mimeType: 'image/png',
      buffer: await makePng(page, 1800, 2400),
    });

    await expect(page).toHaveURL(/\/lebensmittel\/neu$/, { timeout: 20_000 });
    expect(requests).toHaveLength(1);
    expect(jpegSize(requests[0]!.postDataBuffer()!)).toEqual({ width: 1200, height: 1600 });
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Haferdrink Barista');
    await expect(page.getByLabel('Marke (optional)')).toHaveValue('Beispielmarke');
    await expect(page.getByLabel('Energie (kcal)')).toHaveValue('59');
    // NUT-7: allergens and diet claims read from the pack are prefilled and saved
    await expect(page.getByRole('checkbox', { name: 'Gluten', exact: true })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'vegan', exact: true })).toBeChecked();
    await page.getByRole('button', { name: 'Lebensmittel speichern' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect
      .poll(async () =>
        (await ownServerFoods(user)).map((f) => [f.name_de, f.source, f.allergens, f.diet_flags]),
      )
      .toEqual([['Haferdrink Barista', 'user', ['gluten'], ['vegan']]]);
  });

  test('offline: the photo is queued, analysed after reconnect and the badge opens the review', async ({
    page,
    context,
  }) => {
    const user = await createOnboardedUser();
    await openToday(page, user);
    await pinFixture(page, 'photo', 'photo-01-fruehstueck-brot-ei');
    const png = await makePng(page, 1200, 900);

    await context.setOffline(true);
    const s = await openTab(page, 'Foto');
    await s
      .getByLabel('Mahlzeit fotografieren')
      .setInputFiles({ name: 'brot-ei.png', mimeType: 'image/png', buffer: png });
    await expect(
      s.getByText('Offline – wird analysiert, sobald du wieder online bist.'),
    ).toBeVisible();
    // while waiting the card offers only „Verwerfen“; the sheet's ✕ closes it
    await expect(s.getByRole('button', { name: 'Fertig' })).toHaveCount(0);
    await s.getByRole('button', { name: 'Schließen' }).click();
    await expect(s).toBeHidden();
    await expect(page.getByTestId('ai-done-badge')).toHaveCount(0);
    const queued = (await page.evaluate(() => window.__sumlife!.aiQueue())) as { status: string }[];
    expect(queued.map((q) => q.status)).toEqual(['pending']);

    await context.setOffline(false);
    const badge = page.getByTestId('ai-done-badge');
    await expect(badge).toHaveText(/Analyse fertig/, { timeout: 20_000 });
    await badge.click();
    await expect(s).toBeVisible();
    await expect(s.getByTestId('ai-review')).toBeVisible();
    await expect(reviewItems(s)).toHaveCount(5);
    await expect(s.getByRole('combobox')).toHaveCount(0);
    const total = await reviewTotalKcal(s);
    await s.getByRole('button', { name: '5 Lebensmittel eintragen' }).click();
    await expect(s).toBeHidden();
    await expect(page.getByTestId('ai-done-badge')).toHaveCount(0);
    await expandGroups(page);
    await expect(
      dayList(page).getByRole('button', { name: 'Roggenbrot bearbeiten' }),
    ).toBeVisible();
    await expectDayKcal(page, total);
    await expect.poll(async () => (await serverEntries(user)).length).toBe(5);
  });
});
