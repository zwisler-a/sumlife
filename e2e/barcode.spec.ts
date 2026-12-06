import { expect, test } from '@playwright/test';
import { fakeCameraArgs, writeBarcodeVideo } from './fixtures/barcode';
import {
  hideBarcodeDetector,
  openBarcodeTab,
  recordCameraStreams,
  signInBarcodeUser,
  trackStates,
} from './fixtures/barcode-page';

const CODE = '4006381333931';

// launch options are per file (they need their own browser): this file's camera shows a barcode
test.use({
  permissions: ['camera'],
  launchOptions: { args: fakeCameraArgs(writeBarcodeVideo(CODE)) },
});

test.describe('barcode scanner with a barcode in front of the camera', () => {
  test('detects the barcode from the fake camera feed and releases the camera', async ({
    page,
  }) => {
    await recordCameraStreams(page);
    const sheet = await openBarcodeTab(page);
    await expect(sheet.getByTestId('barcode-result')).toHaveText(CODE, { timeout: 15_000 });
    expect((await trackStates(page)).length).toBeGreaterThan(0);
    expect(await trackStates(page)).toEqual(expect.arrayContaining(['ended']));
    expect((await trackStates(page)).every((s) => s === 'ended')).toBe(true);
  });

  test('detects with the zxing-wasm fallback, loaded from our own origin', async ({
    page,
    baseURL,
  }) => {
    await hideBarcodeDetector(page);
    const wasmRequests: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('.wasm')) wasmRequests.push(req.url());
    });
    const sheet = await openBarcodeTab(page);
    await expect(sheet.getByTestId('barcode-result')).toHaveText(CODE, { timeout: 15_000 });
    expect(wasmRequests.length).toBeGreaterThan(0);
    for (const url of wasmRequests) expect(url.startsWith(baseURL!)).toBe(true);
  });

  test('scans offline with the precached zxing decoder', async ({ page, context }) => {
    await hideBarcodeDetector(page);
    await signInBarcodeUser(page);
    await page.goto('/');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (navigator.serviceWorker.controller) return;
      await new Promise<void>((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
          once: true,
        }),
      );
    });
    await context.setOffline(true);
    try {
      const sheet = await openBarcodeTab(page);
      await expect(sheet.getByTestId('barcode-result')).toHaveText(CODE, { timeout: 15_000 });
    } finally {
      await context.setOffline(false);
    }
  });
});
