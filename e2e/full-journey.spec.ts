// T17: the full user journey in one pass, on a phone (Pixel 7 profile) and on desktop:
// register (invite) → onboarding → log via every input (search, recent, quick add, barcode,
// photo, text, voice, recipe, Vorlage) → recipe → weight → weekly summary → export.
import { readFileSync } from 'node:fs';
import { expect, test, devices, type Page } from '@playwright/test';
import { addDays, toLocalDateInZone } from '@sumlife/shared';
import {
  api,
  assignHousehold,
  createOnboardedUser,
  seedFoods,
  waitForSyncReady,
  type ListResult,
} from './fixtures';
import { fakeCameraArgs, writeBarcodeVideo } from './fixtures/barcode';
import { expandGroups, serverEntries, type ServerEntry } from './fixtures/logging';

// the fake camera shows the seeded "Vollmilch Schokolade" barcode
const CODE = '4000417025005';
test.use({
  permissions: ['camera'],
  launchOptions: { args: fakeCameraArgs(writeBarcodeVideo(CODE)) },
});

/** Scripted Web Speech API (headless Chromium has no speech service), see voice.spec.ts. */
const FAKE_SPEECH = `
(() => {
  function FakeSpeechRecognition() { this.lang = ''; this.onresult = null; this.onend = null; }
  FakeSpeechRecognition.prototype.start = function () {
    const self = this;
    setTimeout(() => {
      const r = Object.assign([{ transcript: '2 Eier und eine Scheibe Roggenbrot', confidence: 0.9 }], { isFinal: true });
      if (self.onresult) self.onresult({ resultIndex: 0, results: [r] });
      if (self.onend) self.onend();
    }, 200);
  };
  FakeSpeechRecognition.prototype.stop = function () { if (this.onend) this.onend(); };
  FakeSpeechRecognition.prototype.abort = FakeSpeechRecognition.prototype.stop;
  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) {
    Object.defineProperty(window, name, { value: FakeSpeechRecognition, configurable: true });
  }
})();
`;

const password = 'sicheres-passwort-1';
const fmt = (n: number) => new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 }).format(n);

test.beforeAll(async () => {
  await seedFoods();
});

function sheet(page: Page) {
  return page.getByRole('dialog', { name: 'Hinzufügen' });
}

function nav(page: Page) {
  return page.getByRole('navigation', { name: 'Hauptnavigation' });
}

async function openAdd(page: Page) {
  await page
    .getByTestId('day-entries')
    .getByRole('button', { name: 'Eintragen', exact: true })
    .click();
  await expect(sheet(page)).toBeVisible();
  return sheet(page);
}

function dayRows(page: Page) {
  return page.getByTestId('day-entries').getByTestId('day-entry');
}

async function makePng(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 900;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#d97706';
    ctx.fillRect(0, 0, 1200, 900);
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(600, 450, 300, 0, Math.PI * 2);
    ctx.fill();
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  return Buffer.from(base64, 'base64');
}

async function liveEntries(token: string): Promise<ServerEntry[]> {
  return (await serverEntries({ token } as never)).filter((e) => !e.deleted);
}

async function journey(page: Page, label: string) {
  test.setTimeout(240_000);
  await page.addInitScript({ content: FAKE_SPEECH });

  // ---- an admin invites the new user (API), the user registers with the invite link
  const admin = await createOnboardedUser({ name: `Admin ${label}`, role: 'admin' });
  await assignHousehold(admin);
  const invite = await api<{ url: string; code: string }>('/api/sumlife/invites', {
    method: 'POST',
    token: admin.token,
  });
  expect(invite.status).toBe(200);
  const email = `reise-${label}-${Date.now()}@sumlife.invalid`;
  const link = new URL(invite.body.url);
  await page.goto(link.pathname + link.search);
  await expect(page.getByLabel('Einladungscode')).toHaveValue(invite.body.code);
  await page.getByLabel('Name').fill('Reise Rebecca');
  await page.getByLabel('E-Mail-Adresse').fill(email);
  await page.getByLabel('Passwort').fill(password);
  await page.getByRole('button', { name: 'Konto erstellen' }).click();

  // ---- onboarding
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByRole('radio', { name: /Abnehmen/ }).check();
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByLabel('Alter').fill('35');
  await page.getByRole('radio', { name: 'Weiblich' }).check();
  await page.getByLabel('Größe').fill('168');
  await page.getByLabel('Aktuelles Gewicht').fill('72,5');
  await page.getByLabel('Aktivität im Alltag').selectOption('light');
  await page.getByLabel('Tempo').selectOption('0.5');
  await page.getByRole('button', { name: 'Weiter' }).click();
  await expect(page.getByRole('heading', { name: 'Deine Tagesziele' })).toBeVisible();
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByRole('button', { name: 'Los geht’s' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Heute' })).toBeVisible();

  const login = await api<{ token: string; record: { id: string } }>(
    '/api/collections/users/auth-with-password',
    { body: { identity: email, password } },
  );
  expect(login.status).toBe(200);
  const { token } = login.body;
  const userId = login.body.record.id;
  await waitForSyncReady(page, userId);

  // ---- search
  let s = await openAdd(page);
  await s.getByRole('tab', { name: 'Suche' }).click();
  await s.getByLabel('Lebensmittel suchen').fill('Magerquark');
  await s
    .getByRole('button', { name: /^Magerquark/ })
    .first()
    .click();
  await s.getByLabel('Einheit').selectOption('g');
  await s.getByLabel('Menge', { exact: true }).fill('200');
  await expect(s.getByTestId('quantity-preview')).toContainText('134 kcal');
  await s.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await expect(s).toBeHidden();
  await expect(dayRows(page)).toHaveCount(1);
  await expect(dayRows(page).first()).toContainText('134 kcal');

  // ---- recent list (one tap)
  s = await openAdd(page);
  await s.getByRole('tab', { name: 'Zuletzt' }).click();
  await s.getByRole('button', { name: /^Magerquark erneut eintragen/ }).click();
  await expect(s).toBeHidden();
  await expect(dayRows(page)).toHaveCount(2);

  // ---- quick add
  s = await openAdd(page);
  await s.getByRole('tab', { name: 'Zuletzt' }).click();
  await s.getByRole('button', { name: 'Kalorien schnell eintragen' }).click();
  await s.getByLabel('Bezeichnung').fill('Kuchen beim Bäcker');
  await s.getByLabel('Kalorien').fill('300');
  await s.getByRole('button', { name: 'Eintragen' }).click();
  await expect(s).toBeHidden();
  await expect(dayRows(page).filter({ hasText: 'Kuchen beim Bäcker' })).toContainText('300 kcal');

  // ---- barcode (fake camera)
  await nav(page).getByRole('button', { name: 'Hinzufügen' }).click();
  s = sheet(page);
  await s.getByRole('tab', { name: 'Barcode' }).click();
  await expect(s.getByRole('heading', { name: 'Vollmilch Schokolade' })).toBeVisible({
    timeout: 20_000,
  });
  await s.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await expect(s).toBeHidden();
  await expect(dayRows(page)).toHaveCount(4);

  // ---- photo (Gemini mocked, fixture pinned)
  await page.route('**/api/sumlife/ai/photo', (r) =>
    r.continue({
      headers: {
        ...r.request().headers(),
        'x-sumlife-mock-fixture': 'photo-03-haehnchen-reis-brokkoli',
      },
    }),
  );
  s = await openAdd(page);
  await s.getByRole('tab', { name: 'Foto' }).click();
  await s
    .getByLabel('Bild der Mahlzeit auswählen')
    .setInputFiles({ name: 'teller.png', mimeType: 'image/png', buffer: await makePng(page) });
  await expect(s.getByTestId('ai-review')).toBeVisible({ timeout: 20_000 });
  await expect(s.getByTestId('ai-review-item')).toHaveCount(4);
  // the review logs at an editable time (no meal)
  await s.getByLabel('Uhrzeit').fill('00:01');
  await s.getByRole('button', { name: '4 Lebensmittel eintragen' }).click();
  await expect(s).toBeHidden();
  // the photo's 4 entries form one group row at 00:01 (ADR-0075)
  const photoGroup = page.getByTestId('day-entries').getByTestId('day-group');
  await expect(photoGroup).toHaveAttribute('data-count', '4');
  await expect(photoGroup).toContainText('00:01');
  await expect(dayRows(page)).toHaveCount(4);
  await expandGroups(page);
  await expect(dayRows(page)).toHaveCount(8);

  // ---- Vorlage: select the photo group on Heute and save it as a template
  const list = page.getByTestId('day-entries');
  await list.getByRole('button', { name: 'Auswählen' }).click();
  await list
    .getByLabel(/ um 00:01 auswählen$/)
    .first()
    .check();
  await expect(list.getByTestId('selection-count')).toHaveText('4 ausgewählt');
  await list.getByRole('button', { name: 'Als Vorlage speichern' }).click();
  const save = page.getByRole('dialog', { name: 'Als Vorlage speichern' });
  await save.getByLabel('Name').fill('Mein Teller');
  await save.getByRole('button', { name: 'Vorlage speichern' }).click();
  await expect(page.getByText('Vorlage gespeichert.')).toBeVisible();

  // ---- text
  s = await openAdd(page);
  await s.getByRole('tab', { name: 'Text' }).click();
  await s.getByLabel('Was hast du gegessen?').fill('2 Eier und eine Scheibe Roggenbrot');
  await s.getByRole('button', { name: 'Analysieren' }).click();
  await expect(s.getByTestId('ai-review')).toBeVisible({ timeout: 20_000 });
  await s.getByRole('button', { name: '2 Lebensmittel eintragen' }).click();
  await expect(s).toBeHidden();

  // ---- voice
  s = await openAdd(page);
  await s.getByRole('tab', { name: 'Text' }).click();
  await s.getByRole('button', { name: 'Spracheingabe starten' }).click();
  await expect(s.getByLabel('Was hast du gegessen?')).toHaveValue(
    '2 Eier und eine Scheibe Roggenbrot',
  );
  await s.getByRole('button', { name: 'Analysieren' }).click();
  await expect(s.getByTestId('ai-review')).toBeVisible({ timeout: 20_000 });
  await s.getByRole('button', { name: '2 Lebensmittel eintragen' }).click();
  await expect(s).toBeHidden();

  // ---- recipe: create and log one portion
  await nav(page).getByRole('link', { name: 'Rezepte' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Rezepte' })).toBeVisible();
  await page.getByRole('link', { name: 'Neues Rezept' }).click();
  await page.getByLabel('Name des Rezepts').fill('Quark mit Haferflocken');
  await page.getByLabel('Ergibt Portionen').fill('2');
  await page.getByLabel('Lebensmittel suchen').fill('Magerquark');
  await page.getByRole('button', { name: 'Magerquark hinzufügen', exact: true }).first().click();
  await page.getByLabel('Menge von Magerquark').fill('250');
  await page.getByLabel('Lebensmittel suchen').fill('Haferflocken');
  await page.getByRole('button', { name: 'Haferflocken hinzufügen', exact: true }).first().click();
  await page.getByLabel('Menge von Haferflocken').fill('100');
  await page.getByRole('button', { name: 'Rezept speichern' }).click();
  await expect(page).toHaveURL(/\/rezepte$/);
  await page.getByRole('button', { name: 'Quark mit Haferflocken eintragen' }).click();
  const recipeDialog = page.getByRole('dialog', { name: 'Quark mit Haferflocken eintragen' });
  await recipeDialog.getByLabel('Uhrzeit').fill('19:30');
  await recipeDialog.getByRole('button', { name: 'Eintragen' }).click();
  await expect(page.getByText('Quark mit Haferflocken eingetragen.')).toBeVisible();

  // ---- Vorlage: log the saved template again
  await page.getByRole('tab', { name: 'Vorlagen' }).click();
  await page.getByRole('button', { name: 'Mein Teller eintragen' }).click();
  const logTemplate = page.getByRole('dialog', { name: 'Mein Teller eintragen' });
  await logTemplate.getByRole('button', { name: 'Eintragen' }).click();
  await expect(page.getByText('Mein Teller eingetragen.')).toBeVisible();

  // every input method reached the server:
  // 2× search (incl. recent) + quick add + barcode + 4 photo + 2 text + 2 voice + recipe + 4 template
  await expect.poll(async () => (await liveEntries(token)).length, { timeout: 20_000 }).toBe(17);
  const entries = await liveEntries(token);
  expect([...new Set(entries.map((e) => e.input_method))].sort()).toEqual(
    ['barcode', 'photo', 'quick_add', 'recipe', 'search', 'template', 'text', 'voice'].sort(),
  );
  const today = toLocalDateInZone(Date.now(), 'Europe/Berlin');
  expect(entries.every((e) => e.date === today)).toBe(true);
  const totalKcal = entries.reduce((sum, e) => sum + e.nutrients.kcal, 0);

  // Heute shows the same total
  await nav(page).getByRole('link', { name: 'Heute' }).click();
  await expect(page.getByTestId('day-summary').getByTestId('kcal-eaten')).toContainText(
    `${fmt(totalKcal)} `,
  );

  // ---- weight
  await nav(page).getByRole('link', { name: 'Fortschritt' }).click();
  await page.goto('/fortschritt/gewicht');
  await page.getByRole('button', { name: 'Gewicht eintragen' }).click();
  const weight = page.getByRole('dialog', { name: 'Gewicht eintragen' });
  // yesterday morning, so the onboarding weight (today) stays the current one
  await weight.getByLabel('Gewicht').fill('72,1');
  await weight.getByLabel('Datum').fill(addDays(today, -1));
  await weight.getByLabel('Uhrzeit').fill('07:30');
  await weight.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByTestId('weight-entry')).toHaveCount(2);
  await expect(page.getByTestId('weight-entry').last()).toContainText('72,1 kg');

  // ---- weekly summary
  await nav(page).getByRole('link', { name: 'Fortschritt' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Fortschritt' })).toBeVisible();
  await expect(page.getByTestId('week-label')).toContainText('Diese Woche');
  await expect(page.getByTestId('summary-streak')).toContainText('An 1 von 7 Tagen eingetragen');
  await expect(page.getByTestId('summary-kcal')).toContainText(`${fmt(totalKcal)} kcal`);
  await expect(page.getByTestId('kcal-chart-summary')).toContainText(`${fmt(totalKcal)} kcal`);
  await expect(page.getByTestId('weight-card').getByTestId('weight-current')).toHaveText('72,5 kg');

  // ---- export (JSON download from Konto & Daten)
  // The export is built on the server: wait until the weight saved just now has synced,
  // otherwise the export can run before the push and miss it.
  await expect
    .poll(
      async () => {
        const res = await api<ListResult<{ weight_kg: number; deleted?: boolean }>>(
          '/api/collections/weight_entries/records?perPage=50',
          { token },
        );
        return res.body.items
          .filter((r) => !r.deleted)
          .map((r) => r.weight_kg)
          .sort();
      },
      { timeout: 20_000 },
    )
    .toEqual([72.1, 72.5]);
  await nav(page).getByRole('link', { name: 'Einstellungen' }).click();
  await page.getByRole('link', { name: /Konto & Daten/ }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Als JSON exportieren' }).click();
  const download = await downloadPromise;
  const doc = JSON.parse(readFileSync((await download.path())!, 'utf8')) as {
    user: { email: string };
    collections: Record<string, { deleted?: boolean; name?: string; weight_kg?: number }[]>;
  };
  expect(doc.user.email).toBe(email);
  const live = <T extends { deleted?: boolean }>(rows: T[] = []) => rows.filter((r) => !r.deleted);
  expect(live(doc.collections.log_entries)).toHaveLength(17);
  expect(live(doc.collections.recipes).map((r) => r.name)).toEqual(['Quark mit Haferflocken']);
  expect(live(doc.collections.meal_templates).map((r) => r.name)).toEqual(['Mein Teller']);
  expect(
    live(doc.collections.weight_entries)
      .map((r) => r.weight_kg)
      .sort(),
  ).toEqual([72.1, 72.5]);

  // the admin's own data is not part of it
  const adminEntries = await api<ListResult>('/api/collections/log_entries/records', {
    token: admin.token,
  });
  expect(adminEntries.body.totalItems).toBe(0);
}

test.describe('full journey on a phone (Pixel 7)', () => {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { defaultBrowserType, ...pixel7 } = devices['Pixel 7'];
  test.use(pixel7);

  test('register → onboarding → every input → recipe → weight → summary → export', async ({
    page,
  }) => {
    await journey(page, 'mobil');
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(412); // no horizontal scrolling on the phone
  });
});

test.describe('full journey on desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('register → onboarding → every input → recipe → weight → summary → export', async ({
    page,
  }) => {
    await journey(page, 'desktop');
  });
});
