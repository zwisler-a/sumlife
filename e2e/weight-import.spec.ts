// T16 (ACC-9): weight import from CSV with preview and dedupe.
import { expect, test } from '@playwright/test';
import { addDays, toLocalDateInZone } from '@sumlife/shared';
import {
  api,
  createOnboardedUser,
  newId,
  signInContext,
  waitForSyncReady,
  type ListResult,
} from './fixtures';

type WeightRow = { weight_kg: number; body_fat_pct: number; source: string; external_id: string };

/** "2026-03-01" → "01.03.2026" */
const de = (date: string) => date.split('-').reverse().join('.');

test.describe('Gewicht aus CSV importieren (ACC-9)', () => {
  test('previews the file, imports new rows and skips duplicates on re-import', async ({
    page,
    context,
  }) => {
    const user = await createOnboardedUser({ name: 'Import Ida' });
    const today = toLocalDateInZone(Date.now(), 'Europe/Berlin');
    const d = (n: number) => addDays(today, -n);
    // an existing manual measurement (morning, Berlin) that is also in the file
    const [y, m, day] = d(3).split('-').map(Number) as [number, number, number];
    const existing = await api('/api/collections/weight_entries/records', {
      token: user.token,
      body: {
        id: newId(),
        owner: user.id,
        modified_at: Date.now(),
        deleted: false,
        measured_at: Date.UTC(y, m - 1, day, 6, 0),
        weight_kg: 81,
        body_fat_pct: 0,
        muscle_mass_kg: 0,
        source: 'manual',
        external_id: '',
      },
    });
    expect(existing.status).toBe(200);

    await signInContext(context, user);
    await page.goto('/fortschritt/gewicht');
    await waitForSyncReady(page, user.id);
    await expect(page.getByTestId('weight-entry')).toHaveCount(1);
    await page.getByRole('link', { name: 'CSV importieren' }).click();
    await expect(page.getByRole('heading', { name: 'Gewicht aus CSV importieren' })).toBeVisible();

    const csv = [
      'Datum;Gewicht (kg);Körperfett (%)',
      `${de(d(3))};81,0;`, // already stored
      `${de(d(2))} 07:10;80,6;21,4`,
      `${de(d(1))};80,2;`,
      `${de(d(1))};80,2;`, // twice in the file
      'gestern;80;',
    ].join('\n');
    await page.getByLabel('CSV-Datei auswählen').setInputFiles({
      name: 'waage.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv, 'utf8'),
    });
    await expect(page.getByTestId('csv-summary')).toHaveText(
      '2 neu · 2 schon vorhanden · 1 ungültig',
    );
    const preview = page.getByTestId('csv-preview');
    await expect(preview.locator('tr[data-status="new"]')).toHaveCount(2);
    await expect(preview).toContainText('Schon vorhanden');
    await expect(preview).toContainText('Doppelt in der Datei');
    await expect(preview).toContainText('Ungültiges Datum');

    await page.getByRole('button', { name: '2 Einträge importieren' }).click();
    await expect(page).toHaveURL(/\/fortschritt\/gewicht$/);
    await expect(page.getByText('2 Gewichtseinträge importiert')).toBeVisible();
    await expect(page.getByTestId('weight-entry')).toHaveCount(3);
    await expect(page.getByTestId('weight-source').filter({ hasText: 'CSV' })).toHaveCount(2);

    await expect
      .poll(async () => {
        const res = await api<ListResult<WeightRow>>(
          '/api/collections/weight_entries/records?sort=measured_at',
          { token: user.token },
        );
        return res.body.items.map((w) => [w.source, w.weight_kg, w.body_fat_pct]);
      })
      .toEqual([
        ['manual', 81, 0],
        ['csv', 80.6, 21.4],
        ['csv', 80.2, 0],
      ]);

    // importing the same file again creates nothing
    await page.getByRole('link', { name: 'CSV importieren' }).click();
    await page.getByLabel('Oder Inhalt einfügen').fill(csv);
    await expect(page.getByTestId('csv-summary')).toHaveText(
      '0 neu · 4 schon vorhanden · 1 ungültig',
    );
    await expect(
      page.getByRole('button', { name: 'Keine neuen Einträge zum Importieren.' }),
    ).toBeDisabled();
  });
});
