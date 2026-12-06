// T16 (ACC-10): time-limited read-only share report (`/share/:token`), works logged out, expires
// and can be revoked.
import { expect, test } from '@playwright/test';
import { addDays, toLocalDateInZone } from '@sumlife/shared';
import {
  api,
  appUrl,
  createOnboardedUser,
  newId,
  signIn,
  superuserToken,
  waitForSyncReady,
  type ListResult,
  type TestUser,
} from './fixtures';
import { kcalNutrients, seedLogEntry } from './fixtures/logging';

type Report = {
  owner_name: string;
  days: { date: string; nutrients: { kcal: number }; target: { kcal: number } | null }[];
  weights: { weight_kg: number }[];
  targets: { kcal: number; day_type: string }[];
};

const de = (date: string) => date.split('-').reverse().join('.');

async function seedWeight(user: TestUser, date: string, weight_kg: number) {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const res = await api('/api/collections/weight_entries/records', {
    token: user.token,
    body: {
      id: newId(),
      owner: user.id,
      modified_at: Date.now(),
      deleted: false,
      measured_at: Date.UTC(y, m - 1, d, 6, 30),
      weight_kg,
      body_fat_pct: 0,
      muscle_mass_kg: 0,
      source: 'manual',
      external_id: '',
    },
  });
  expect(res.status).toBe(200);
}

test.describe('Bericht teilen (ACC-10)', () => {
  test('create in the UI, open logged out, revoke', async ({ page, browser }) => {
    const user = await createOnboardedUser({ name: 'Teilende Tina' });
    const today = toLocalDateInZone(Date.now(), 'Europe/Berlin');
    const yesterday = addDays(today, -1);
    await seedLogEntry(user, {
      date: yesterday,
      name: 'Haferbrei',
      nutrients: kcalNutrients(420, 15),
    });
    await seedLogEntry(user, {
      date: yesterday,
      meal: 'dinner',
      name: 'Linsensuppe',
      nutrients: kcalNutrients(980, 40),
    });
    await seedLogEntry(user, { date: today, name: 'Apfel', nutrients: kcalNutrients(95) });
    await seedWeight(user, yesterday, 72.4);
    // someone else's data never shows up
    const other = await createOnboardedUser({ name: 'Andere Anna' });
    await seedLogEntry(other, {
      date: yesterday,
      name: 'Fremdes Essen',
      nutrients: kcalNutrients(5000),
    });

    await signIn(page, user);
    await page.goto('/einstellungen');
    await waitForSyncReady(page, user.id);
    await page.getByRole('link', { name: /Bericht teilen/ }).click();
    await page.getByLabel('Von').fill(yesterday);
    await page.getByLabel('Bis').fill(today);
    await page.getByLabel('Gültig für').selectOption('7');
    await page.getByRole('button', { name: 'Link erstellen' }).click();
    const url = (await page.getByTestId('share-url').textContent())!.trim();
    expect(url).toMatch(new RegExp(`^${appUrl}/share/[A-Za-z0-9]{32}$`));
    await expect(page.getByTestId('share-links').getByRole('listitem')).toHaveCount(1);
    await expect(page.getByTestId('share-links')).toContainText(`${de(yesterday)} – ${de(today)}`);

    // a logged-out visitor sees the report
    const visitor = await browser.newContext({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });
    const guest = await visitor.newPage();
    await guest.goto(url);
    const report = guest.getByTestId('share-report');
    await expect(report).toContainText('von Teilende Tina');
    const days = guest.getByTestId('share-days');
    await expect(days.locator(`tr[data-date="${yesterday}"] [data-testid="day-kcal"]`)).toHaveText(
      '1.400',
    );
    // the only target version starts today
    await expect(
      days.locator(`tr[data-date="${yesterday}"] [data-testid="day-target"]`),
    ).toHaveText('–');
    await expect(days.locator(`tr[data-date="${today}"] [data-testid="day-target"]`)).toHaveText(
      '2.000',
    );
    await expect(days.locator(`tr[data-date="${today}"] [data-testid="day-kcal"]`)).toHaveText(
      '95',
    );
    await expect(guest.getByTestId('share-weights')).toContainText('72,4 kg');
    await expect(guest.getByTestId('share-targets')).toContainText('2.000 kcal');
    await expect(report).not.toContainText('Fremdes Essen');
    await guest.getByText(`Einträge am ${de(yesterday)}`).click();
    await expect(report).toContainText('Abendessen · Linsensuppe');
    // read-only: no app navigation, no session
    await expect(guest.getByRole('navigation', { name: 'Hauptnavigation' })).toHaveCount(0);
    expect(await guest.evaluate(() => localStorage.getItem('pocketbase_auth'))).toBeNull();

    // revoke → the link stops working
    await page.getByRole('button', { name: 'Widerrufen' }).click();
    await page
      .getByRole('dialog', { name: 'Link widerrufen?' })
      .getByRole('button', { name: 'Widerrufen' })
      .click();
    await expect(page.getByText('Noch keine Links erstellt.')).toBeVisible();
    await guest.reload();
    await expect(guest.getByTestId('share-error')).toHaveText(
      'Dieser Link existiert nicht oder wurde widerrufen.',
    );
    await visitor.close();
  });

  test('links expire, are private to their owner and validate input', async ({ page }) => {
    const user = await createOnboardedUser();
    const today = toLocalDateInZone(Date.now(), 'Europe/Berlin');
    const created = await api<{ url: string; id: string; token: string; expires_at: string }>(
      '/api/sumlife/share-links',
      { token: user.token, body: { from_date: addDays(today, -6), to_date: today, days_valid: 1 } },
    );
    expect(created.status).toBe(200);
    expect(created.body.url).toMatch(/\/share\/[A-Za-z0-9]{32}$/);
    const expiresIn = Date.parse(created.body.expires_at.replace(' ', 'T')) - Date.now();
    expect(expiresIn).toBeGreaterThan(23 * 3600_000);
    expect(expiresIn).toBeLessThanOrEqual(24 * 3600_000);

    // works without auth
    const report = await api<Report>(`/api/sumlife/share/${created.body.token}`);
    expect(report.status).toBe(200);
    expect(report.body.days).toHaveLength(7);
    expect(report.body.targets).toEqual([expect.objectContaining({ kcal: 2000, day_type: 'all' })]);

    // the token is not visible to other users; tokens are not guessable by listing
    const other = await createOnboardedUser();
    const foreign = await api<ListResult>('/api/collections/share_links/records', {
      token: other.token,
    });
    expect(foreign.body.items).toHaveLength(0);
    const direct = await api('/api/collections/share_links/records', {
      token: user.token,
      body: {
        owner: user.id,
        token: 'x'.repeat(32),
        expires_at: '2099-01-01 00:00:00Z',
        from_date: today,
        to_date: today,
      },
    });
    expect(direct.status).toBe(403);

    // expiry: move it into the past (superuser), then API → 410 and the page says so
    const patched = await api(`/api/collections/share_links/records/${created.body.id}`, {
      method: 'PATCH',
      token: await superuserToken(),
      body: { expires_at: new Date(Date.now() - 1000).toISOString().replace('T', ' ') },
    });
    expect(patched.status).toBe(200);
    const expired = await api<{ message: string }>(`/api/sumlife/share/${created.body.token}`);
    expect(expired.status).toBe(410);
    expect(expired.body.message).toBe('Dieser Link ist abgelaufen.');
    await page.goto(`/share/${created.body.token}`);
    await expect(page.getByTestId('share-error')).toHaveText('Dieser Link ist abgelaufen.');

    expect((await api('/api/sumlife/share/nichtvorhanden0000000000000000000')).status).toBe(404);
    const bad = await api('/api/sumlife/share-links', {
      token: user.token,
      body: { from_date: today, to_date: addDays(today, -1), days_valid: 7 },
    });
    expect(bad.status).toBe(400);
    const anonymous = await api('/api/sumlife/share-links', {
      body: { from_date: today, to_date: today, days_valid: 7 },
    });
    expect(anonymous.status).toBe(401);
  });
});
