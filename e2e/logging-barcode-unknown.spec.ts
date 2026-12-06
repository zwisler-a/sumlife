import { expect, test } from '@playwright/test';
import { fakeCameraArgs } from './fixtures/barcode';
import { openBarcodeTab } from './fixtures/barcode-page';
import { expectDayKcal } from './fixtures/logging';

// T07: unknown barcode (typed in; the default fake camera shows no barcode).
test.use({ permissions: ['camera'], launchOptions: { args: fakeCameraArgs() } });

test.describe('logging via barcode, unknown product', () => {
  test('an unknown barcode offers the label photo (disabled with a hint) and quick-add', async ({
    page,
  }) => {
    const sheet = await openBarcodeTab(page);
    const manual = sheet.getByLabel('EAN / Barcode-Nummer');
    await manual.fill('036000291452');
    await manual.press('Enter');
    await expect(sheet.getByTestId('barcode-result')).toHaveText('0036000291452');
    await expect(sheet.getByText('Produkt nicht gefunden')).toBeVisible();
    const photo = sheet.getByRole('button', { name: 'Etikett fotografieren' });
    await expect(photo).toBeDisabled();
    await expect(photo).toHaveAccessibleDescription(/noch nicht verfügbar/);

    await sheet.getByRole('button', { name: 'Kalorien schnell eintragen' }).click();
    await sheet.getByLabel('Kalorien').fill('210');
    await sheet.getByRole('button', { name: 'Eintragen' }).click();
    await expect(sheet).toBeHidden();
    await expectDayKcal(page, '210', '1.790');
  });
});
