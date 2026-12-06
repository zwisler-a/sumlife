import type { BrowserContext, Page } from '@playwright/test';
import { api } from './pocketbase';
import type { TestUser } from './users';

/**
 * Signs a browser context in as `user` without the login UI: writes the PocketBase SDK auth
 * store (`localStorage.pocketbase_auth`) before any page script runs.
 */
export async function signInContext(context: BrowserContext, user: TestUser): Promise<void> {
  const res = await api<Record<string, unknown>>(`/api/collections/users/records/${user.id}`, {
    token: user.token,
  });
  if (res.status !== 200) throw new Error(`could not load user record (${res.status})`);
  const auth = JSON.stringify({ token: user.token, record: res.body });
  await context.addInitScript((value) => {
    if (!window.localStorage.getItem('pocketbase_auth')) {
      window.localStorage.setItem('pocketbase_auth', value);
    }
  }, auth);
}

/** Waits until the app opened the user's local database (`window.__sumlife`). */
export async function waitForDataSession(page: Page, userId: string): Promise<void> {
  await page.waitForFunction((id) => window.__sumlife?.userId() === id, userId);
}

/** Waits until the first sync finished and realtime subscriptions are active. */
export async function waitForSyncReady(page: Page, userId: string): Promise<void> {
  await waitForDataSession(page, userId);
  await page.waitForFunction(() => {
    const handle = window.__sumlife!;
    const status = handle.status() as { lastSyncedAt: number | null };
    return status.lastSyncedAt !== null && handle.realtimeActive();
  });
}

/** Waits until the service worker controls the page (needed for offline reloads). */
export async function waitForServiceWorker(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller) return;
    await new Promise<void>((resolve) =>
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
        once: true,
      }),
    );
  });
}

type DebugHandle = {
  userId: () => string | null;
  repo: (collection: string) => unknown;
  syncNow: () => Promise<void>;
  status: () => unknown;
  realtimeActive: () => boolean;
  signOut: () => Promise<void>;
};

declare global {
  interface Window {
    __sumlife?: DebugHandle;
  }
}
