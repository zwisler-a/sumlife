// Service-worker update state (ADR-0050). A new deploy's service worker installs and then waits;
// the app shows an "Update verfügbar" prompt and only activates it (and reloads) when the user
// asks for it, so unsaved form input is never thrown away by an automatic reload.
import { useSyncExternalStore } from 'react';
import type { RegisterSWOptions } from 'vite-plugin-pwa/types';

type Snapshot = { needRefresh: boolean };

let snapshot: Snapshot = { needRefresh: false };
let applyFn: (() => Promise<void>) | null = null;
const listeners = new Set<() => void>();

function emit(next: Snapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

/** Called by the registration when a new service worker is installed and waiting. */
export function setUpdateAvailable(apply: () => Promise<void>): void {
  applyFn = apply;
  emit({ needRefresh: true });
}

/** Hides the prompt until the next update is detected (the waiting worker stays waiting). */
export function dismissUpdate(): void {
  emit({ needRefresh: false });
}

/** Activates the waiting service worker; the page reloads once it has taken control. */
export async function applyUpdate(): Promise<void> {
  await applyFn?.();
}

export function subscribeUpdate(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getUpdateSnapshot(): Snapshot {
  return snapshot;
}

export function useServiceWorkerUpdate(): Snapshot {
  return useSyncExternalStore(subscribeUpdate, getUpdateSnapshot, getUpdateSnapshot);
}

/** How often an open tab asks the server for a new service worker (long-lived PWA sessions). */
export const UPDATE_CHECK_MS = 60 * 60 * 1000;

type RegisterSW = (options: RegisterSWOptions) => (reloadPage?: boolean) => Promise<void>;

type Env = {
  /** Reloads the page (window.location.reload in the app). */
  reload: () => void;
  /** navigator.serviceWorker in the app. */
  container: Pick<ServiceWorkerContainer, 'controller' | 'addEventListener'>;
};

/**
 * Connects vite-plugin-pwa's registerSW (prompt mode) to the update prompt. A waiting worker is
 * only activated from "Neu laden"; the page reloads once the new worker controls it.
 *
 * workbox-window reports only the first update found while a tab is open (and one already waiting
 * at start-up), so the registration's own `updatefound` is watched as well: a later deploy found
 * in the same long-lived tab shows the prompt again.
 */
export function wireServiceWorker(register: RegisterSW, env?: Partial<Env>): void {
  const reload = env?.reload ?? (() => window.location.reload());
  const container = env?.container ?? navigator.serviceWorker;
  let reloading = false;
  const reloadOnce = () => {
    if (reloading) return;
    reloading = true;
    reload();
  };
  const reloadWhenControlled = () =>
    container.addEventListener('controllerchange', reloadOnce, { once: true });

  const updateSW = register({
    immediate: true,
    onNeedRefresh() {
      setUpdateAvailable(async () => {
        reloadWhenControlled();
        await updateSW(true);
      });
    },
    onNeedReload: reloadOnce,
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        worker?.addEventListener('statechange', () => {
          // first install (no controller yet) needs no prompt; clientsClaim takes over
          if (worker.state !== 'installed' || !container.controller) return;
          setUpdateAvailable(async () => {
            reloadWhenControlled();
            registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
          });
        });
      });
      setInterval(() => {
        if (navigator.onLine) void registration.update().catch(() => undefined);
      }, UPDATE_CHECK_MS);
    },
  });
}

/** Test helper: back to "no update". */
export function resetUpdateForTest(): void {
  applyFn = null;
  emit({ needRefresh: false });
}
