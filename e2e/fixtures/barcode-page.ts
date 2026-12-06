import type { Page } from '@playwright/test';
import { createOnboardedUser, signIn } from './session';

declare global {
  interface Window {
    __cameraStreams: MediaStream[];
  }
}

/** Records every stream the app opens so tests can check that the camera is released. */
export async function recordCameraStreams(page: Page) {
  await page.addInitScript(() => {
    window.__cameraStreams = [];
    const media = navigator.mediaDevices;
    const original = media.getUserMedia.bind(media);
    media.getUserMedia = async (constraints) => {
      const stream = await original(constraints);
      window.__cameraStreams.push(stream);
      return stream;
    };
  });
}

export function trackStates(page: Page) {
  return page.evaluate(() =>
    window.__cameraStreams.flatMap((s) => s.getTracks()).map((t) => t.readyState),
  );
}

const signedIn = new WeakSet<Page>();

/** Signs the page in as a fresh onboarded user (the app routes are behind the T02 guard). */
export async function signInBarcodeUser(page: Page) {
  if (signedIn.has(page)) return;
  signedIn.add(page);
  await signIn(page, await createOnboardedUser());
}

export async function openBarcodeTab(page: Page) {
  await signInBarcodeUser(page);
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Hauptnavigation' })
    .getByRole('button', { name: 'Hinzufügen' })
    .click();
  const sheet = page.getByRole('dialog', { name: 'Hinzufügen' });
  await sheet.getByRole('tab', { name: 'Barcode' }).click();
  return sheet;
}

/** Forces the zxing-wasm fallback by hiding the native BarcodeDetector. */
export async function hideBarcodeDetector(page: Page) {
  await page.addInitScript(() => {
    delete (window as { BarcodeDetector?: unknown }).BarcodeDetector;
  });
}
