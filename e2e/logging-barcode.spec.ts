import { expect, test } from '@playwright/test';
import { seedFoods } from './fixtures';
import { fakeCameraArgs, writeBarcodeVideo } from './fixtures/barcode';
import { openBarcodeTab, recordCameraStreams, trackStates } from './fixtures/barcode-page';
import { entryRow, expectDayKcal } from './fixtures/logging';

// T07: barcode tab → T06 scanner (fake camera) → T04 lookup → quantity screen → Heute.
// Launch options are per file: this camera shows the seeded "Vollmilch Schokolade" barcode.
const CODE = '4000417025005';

test.use({
  permissions: ['camera'],
  launchOptions: { args: fakeCameraArgs(writeBarcodeVideo(CODE)) },
});

test.beforeAll(async () => {
  await seedFoods();
});

test.describe('logging via barcode', () => {
  test('scans a known product and logs one serving', async ({ page }) => {
    await recordCameraStreams(page);
    const sheet = await openBarcodeTab(page);
    await expect(sheet.getByTestId('barcode-result')).toHaveText(CODE, { timeout: 15_000 });
    await expect(sheet.getByRole('heading', { name: 'Vollmilch Schokolade' })).toBeVisible();
    expect((await trackStates(page)).every((s) => s === 'ended')).toBe(true);

    // default: 1 serving "1 Riegel" (25 g) of 535 kcal / 100 g
    await expect(sheet.getByLabel('Einheit')).toHaveValue('serving');
    await expect(sheet.getByTestId('quantity-preview')).toContainText('134 kcal');
    await sheet.getByLabel('Uhrzeit').fill('16:05');
    await sheet.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
    await expect(sheet).toBeHidden();

    const row = entryRow(page.getByTestId('day-entries'), 'Vollmilch Schokolade (Testmarke)');
    await expect(row).toContainText('1 Portion');
    await expect(row).toContainText('134 kcal');
    await expect(row.getByTestId('day-entry-time')).toHaveText('16:05');
    await expectDayKcal(page, '134', '1.866');
  });
});
