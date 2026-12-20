// Whether the server has Mealie set up (ADR-0088). Asked once per app start and remembered in
// localStorage, so the Rezepte tab also shows offline (the list then explains it needs a
// connection). Without a signed-in session nothing is fetched.
import { useEffect, useState } from 'react';
import { pb } from '../../api/pocketbase';
import { getMealieConfig } from './mealieApi';

const STORAGE_KEY = 'sumlife.mealie.enabled';

let pending: Promise<boolean> | null = null;

function remembered(): boolean {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function remember(enabled: boolean) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // storage full or blocked: just ask again next time
  }
}

/** Loads the flag once per app start; falls back to the remembered value when offline. */
export function loadMealieEnabled(): Promise<boolean> {
  if (!pb.authStore.isValid) return Promise.resolve(remembered());
  pending ??= getMealieConfig().then(
    (enabled) => {
      remember(enabled);
      return enabled;
    },
    () => {
      pending = null;
      return remembered();
    },
  );
  return pending;
}

/** Test helper: forget the cached answer. */
export function resetMealieConfigCache() {
  pending = null;
}

/**
 * Like `useMealieEnabled`, but `undefined` until the server answered when nothing is remembered
 * yet, so the Rezepte page does not flash its "not set up" hint (ADR-0089).
 */
export function useMealieStatus(): boolean | undefined {
  const [enabled, setEnabled] = useState<boolean | undefined>(() =>
    remembered() ? true : undefined,
  );
  useEffect(() => {
    let alive = true;
    void loadMealieEnabled().then((value) => {
      if (alive) setEnabled(value);
    });
    return () => {
      alive = false;
    };
  }, []);
  return enabled;
}

/** true when the Rezepte (Mealie) UI should be shown. */
export function useMealieEnabled(): boolean {
  return useMealieStatus() ?? false;
}
