import { registerSW } from 'virtual:pwa-register';
import { wireServiceWorker } from './swUpdate';

/**
 * Registers the Workbox service worker (offline app shell). Updates use the "prompt" flow
 * (ADR-0050): a new worker waits until the user taps "Neu laden"; see wireServiceWorker.
 */
export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  wireServiceWorker(registerSW);
}
