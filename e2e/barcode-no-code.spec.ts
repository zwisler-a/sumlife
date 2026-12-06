import { expect, test } from '@playwright/test';
import { fakeCameraArgs } from './fixtures/barcode';
import { openBarcodeTab, recordCameraStreams, trackStates } from './fixtures/barcode-page';

// Chromium's default fake camera shows a test pattern without a barcode, so the scanner keeps
// searching (launch options are per file, hence a second spec file for the barcode feature).
test.use({ permissions: ['camera'], launchOptions: { args: fakeCameraArgs() } });

test.describe('barcode scanner with an empty camera picture', () => {
  test('releases the camera when the sheet is closed', async ({ page }) => {
    await recordCameraStreams(page);
    const sheet = await openBarcodeTab(page);
    await expect(sheet.getByRole('status')).toContainText('Suche nach Barcode');
    await expect.poll(() => trackStates(page)).toEqual(['live']);

    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect.poll(() => trackStates(page)).toEqual(['ended']);
  });

  test('releases the camera when switching to another tab', async ({ page }) => {
    await recordCameraStreams(page);
    const sheet = await openBarcodeTab(page);
    await expect.poll(() => trackStates(page)).toEqual(['live']);
    await sheet.getByRole('tab', { name: 'Suche' }).click();
    await expect.poll(() => trackStates(page)).toEqual(['ended']);
  });

  test('accepts a manually entered number', async ({ page }) => {
    const sheet = await openBarcodeTab(page);
    const field = sheet.getByLabel('EAN / Barcode-Nummer');

    await field.fill('4006381333932');
    await sheet.getByRole('button', { name: 'Übernehmen' }).click();
    await expect(sheet.getByText(/Ungültige Nummer/)).toBeVisible();

    await field.fill('036000291452');
    await field.press('Enter');
    await expect(sheet.getByTestId('barcode-result')).toHaveText('0036000291452');
  });
});

test.describe('barcode scanner without camera permission', () => {
  test('explains the denied permission in German and offers manual entry', async ({ page }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () =>
        Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
    });
    const sheet = await openBarcodeTab(page);
    await expect(sheet.getByRole('alert')).toContainText('Kein Zugriff auf die Kamera');
    await sheet.getByLabel('EAN / Barcode-Nummer').fill('96385074');
    await sheet.getByRole('button', { name: 'Übernehmen' }).click();
    await expect(sheet.getByTestId('barcode-result')).toHaveText('96385074');
  });
});
