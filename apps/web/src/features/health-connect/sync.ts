import { pb, pocketbaseUrl } from '../../api/pocketbase';
import type { DataSession } from '../../data';
import type { HealthBridge } from './bridge';
import { syncHealthConnect, type HealthSyncResult } from './importer';

/** Observable state of the foreground import (shown on the settings page). */
export type HealthSyncState = {
  running: boolean;
  result: HealthSyncResult | null;
  error: string | null;
};

let state: HealthSyncState = { running: false, result: null, error: null };
const listeners = new Set<() => void>();

function setState(next: Partial<HealthSyncState>) {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

export const healthSyncStore = {
  get: (): HealthSyncState => state,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Test helper. */
  reset() {
    state = { running: false, result: null, error: null };
  },
};

let inFlight: Promise<HealthSyncResult | null> | null = null;

/** Runs one foreground import (deduplicated while running). Never throws. */
export function runHealthSync(
  bridge: HealthBridge,
  session: DataSession,
): Promise<HealthSyncResult | null> {
  if (inFlight) return inFlight;
  setState({ running: true, error: null });
  inFlight = syncHealthConnect(bridge, session, {
    serverUrl: pocketbaseUrl(),
    token: pb.authStore.token,
  })
    .then((result) => {
      setState({ running: false, result });
      return result;
    })
    .catch((e: unknown) => {
      setState({ running: false, error: e instanceof Error ? e.message : String(e) });
      return null;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}
