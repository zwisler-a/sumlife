import { expect, test } from '@playwright/test';
import { addDays, smoothWeights, toLocalDateInZone } from '@sumlife/shared';
import {
  api,
  createOnboardedUser,
  signInContext,
  waitForSyncReady,
  type ListResult,
} from './fixtures';

type WeightRow = {
  measured_at: number;
  weight_kg: number;
  body_fat_pct: number;
  source: string;
  deleted: boolean;
};

const kg = (v: number) =>
  new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v);

test.describe('Gewicht (NUT-4)', () => {
  test('adding weights shows the measurements and the smoothed trend', async ({
    page,
    context,
  }) => {
    const user = await createOnboardedUser({ name: 'Waage Wanda' });
    await signInContext(context, user);
    await page.goto('/fortschritt/gewicht');
    await waitForSyncReady(page, user.id);
    await expect(page.getByText('Noch keine Gewichtseinträge.')).toBeVisible();

    // browser runs in Europe/Berlin (playwright.config)
    const today = toLocalDateInZone(Date.now(), 'Europe/Berlin');
    const inputs = [
      { date: addDays(today, -2), weight: '80,0', fat: '24' },
      { date: addDays(today, -1), weight: '79,0', fat: '' },
      { date: today, weight: '79,4', fat: '' },
    ];
    for (const input of inputs) {
      await page.getByRole('button', { name: 'Gewicht eintragen' }).click();
      const dialog = page.getByRole('dialog', { name: 'Gewicht eintragen' });
      await dialog.getByLabel('Gewicht').fill(input.weight);
      await dialog.getByLabel('Datum').fill(input.date);
      await dialog.getByLabel('Uhrzeit').fill('07:30');
      if (input.fat) await dialog.getByLabel('Körperfett (optional)').fill(input.fat);
      await dialog.getByRole('button', { name: 'Speichern' }).click();
      await expect(dialog).toBeHidden();
    }

    await expect(page.getByTestId('weight-entry')).toHaveCount(3);
    await expect(page.getByTestId('weight-entry').first()).toContainText('79,4 kg');
    await expect(page.getByTestId('weight-entry').last()).toContainText('24 % Fett');
    await expect(page.getByTestId('weight-source').first()).toHaveText('manuell');
    await expect(page.getByTestId('weight-point')).toHaveCount(3);
    await expect(page.getByTestId('weight-trend-line')).toBeVisible();

    // synced to the server
    await expect
      .poll(async () => {
        const res = await api<ListResult<WeightRow>>(
          '/api/collections/weight_entries/records?sort=measured_at',
          { token: user.token },
        );
        return res.body.items;
      })
      .toHaveLength(3);
    const rows = (
      await api<ListResult<WeightRow>>('/api/collections/weight_entries/records?sort=measured_at', {
        token: user.token,
      })
    ).body.items;
    expect(rows.map((r) => [r.weight_kg, r.source])).toEqual([
      [80, 'manual'],
      [79, 'manual'],
      [79.4, 'manual'],
    ]);
    expect(rows[0]!.body_fat_pct).toBe(24);

    // trend value = exponential smoothing of the stored measurements
    const trend = smoothWeights(rows).at(-1)!.trend_kg;
    expect(trend).toBeGreaterThan(79.4);
    expect(trend).toBeLessThan(80);
    const summary = page.getByTestId('weight-chart-summary');
    await expect(summary).toContainText('3 Messungen zwischen 79,0 und 80,0 kg');
    await expect(summary).toContainText(`Aktueller Trend ${kg(trend)} kg`);
    await expect(page.getByRole('img', { name: 'Gewichtsverlauf' })).toBeVisible();

    // Fortschritt shows the latest value and the trend
    await page.getByRole('link', { name: 'Fortschritt' }).first().click();
    const card = page.getByTestId('weight-card');
    await expect(card.getByTestId('weight-current')).toHaveText('79,4 kg');
    await expect(card.getByTestId('weight-trend')).toHaveText(`${kg(trend)} kg`);
    await expect(card.getByTestId('weight-trend-line')).toBeVisible();
  });

  test('editing and deleting an entry', async ({ page, context }) => {
    const user = await createOnboardedUser();
    await signInContext(context, user);
    await page.goto('/fortschritt/gewicht');
    await waitForSyncReady(page, user.id);

    await page.getByRole('button', { name: 'Gewicht eintragen' }).click();
    let dialog = page.getByRole('dialog', { name: 'Gewicht eintragen' });
    await dialog.getByLabel('Gewicht').fill('70,5');
    await dialog.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByTestId('weight-entry')).toContainText('70,5 kg');

    await page.getByRole('button', { name: /Eintrag vom .* bearbeiten/ }).click();
    dialog = page.getByRole('dialog', { name: 'Eintrag bearbeiten' });
    await dialog.getByLabel('Gewicht').fill('71,2');
    await dialog.getByLabel('Muskelmasse (optional)').fill('30');
    await dialog.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByTestId('weight-entry')).toContainText('71,2 kg');
    await expect(page.getByTestId('weight-entry')).toContainText('30 kg Muskeln');

    await page.getByRole('button', { name: /^Löschen:/ }).click();
    await page
      .getByRole('dialog', { name: 'Eintrag löschen?' })
      .getByRole('button', { name: 'Löschen' })
      .click();
    await expect(page.getByText('Noch keine Gewichtseinträge.')).toBeVisible();

    await expect
      .poll(async () => {
        const res = await api<ListResult<WeightRow>>('/api/collections/weight_entries/records', {
          token: user.token,
        });
        return res.body.items.map((r) => [r.weight_kg, r.deleted]);
      })
      .toEqual([[71.2, true]]);
  });
});
