import PocketBase from 'pocketbase';

/**
 * The app always talks to PocketBase on its own origin: in production PocketBase serves the
 * built PWA; in dev/preview Vite proxies /api. VITE_PB_URL overrides this (e.g. the Android
 * shell pointing at a remote server, T14).
 */
export function pocketbaseUrl(): string {
  const override = import.meta.env.VITE_PB_URL as string | undefined;
  if (override) return override;
  return typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:8090';
}

export const pb = new PocketBase(pocketbaseUrl());
// Several components may fetch the same collection concurrently; don't cancel each other.
pb.autoCancellation(false);
