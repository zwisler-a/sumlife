import { expect, test, type Locator } from '@playwright/test';
import { fakeCameraArgs } from './fixtures/barcode';
import { openBarcodeTab } from './fixtures/barcode-page';
import { expectDayKcal } from './fixtures/logging';

// T07: unknown barcode (typed in; the default fake camera shows no barcode). "Etikett
// fotografieren" opens T11's label photo flow; "Ohne Foto eingeben" leads to the T08 custom
// food form inline, prefilled with the barcode (the label photo itself: ai-logging.spec.ts).
test.use({ permissions: ['camera'], launchOptions: { args: fakeCameraArgs() } });

const CODE = '0036000291452';

async function enterCode(sheet: Locator, code: string) {
  const manual = sheet.getByLabel('EAN / Barcode-Nummer');
  await manual.fill(code);
  await manual.press('Enter');
  await expect(sheet.getByTestId('barcode-result')).toHaveText(CODE);
}

test.describe('logging via barcode, unknown product', () => {
  test('an unknown barcode offers quick-add', async ({ page }) => {
    const sheet = await openBarcodeTab(page);
    await enterCode(sheet, '036000291452');
    await expect(sheet.getByText('Produkt nicht gefunden')).toBeVisible();
    await sheet.getByRole('button', { name: 'Kalorien schnell eintragen' }).click();
    await sheet.getByLabel('Kalorien').fill('210');
    await sheet.getByRole('button', { name: 'Eintragen' }).click();
    await expect(sheet).toBeHidden();
    await expectDayKcal(page, '210', '1.790');
  });

  test('"Etikett fotografieren" → "Ohne Foto eingeben" opens the custom food form and logs the new food', async ({
    page,
  }) => {
    const sheet = await openBarcodeTab(page);
    await enterCode(sheet, '036000291452');
    await expect(sheet.getByText('Produkt nicht gefunden')).toBeVisible();
    const photo = sheet.getByRole('button', { name: 'Etikett fotografieren' });
    await expect(photo).toBeEnabled();
    await photo.click();
    await sheet.getByRole('button', { name: 'Ohne Foto eingeben' }).click();

    await expect(sheet.getByLabel('Barcode (optional)')).toHaveValue(CODE);
    await sheet.getByLabel('Name', { exact: true }).fill('Unbekannter Riegel');
    await sheet.getByLabel('Energie (kcal)').fill('400');
    await sheet.getByRole('button', { name: 'Lebensmittel speichern' }).click();

    // the sheet continues with the quantity screen for the new food
    await expect(sheet.getByRole('heading', { name: 'Unbekannter Riegel' })).toBeVisible();
    await sheet.getByLabel('Einheit').selectOption('g');
    await sheet.getByLabel('Menge', { exact: true }).fill('50');
    await sheet.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
    await expect(sheet).toBeHidden();
    await expectDayKcal(page, '200', '1.800');

    // the next lookup of the same code finds the own food locally
    const again = await openBarcodeTab(page);
    await enterCode(again, CODE);
    await expect(again.getByRole('heading', { name: 'Unbekannter Riegel' })).toBeVisible();
  });
});
