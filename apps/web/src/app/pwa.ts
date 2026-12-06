import { registerSW } from 'virtual:pwa-register';

/** Registers the Workbox service worker (offline app shell, auto-update). */
export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  registerSW({ immediate: true });
}
