import { useEffect } from 'react';
import { pb } from '../../api/pocketbase';
import { useDataSession, useLiveRecords } from '../../data';
import { getHealthBridge } from './bridge';
import { runHealthSync } from './sync';

/** Minimum time between two imports triggered by the app coming back to the foreground. */
export const RESUME_SYNC_INTERVAL_MS = 60_000;

/**
 * Inside the Android shell: imports Health Connect data on app open and whenever the app comes
 * back to the foreground, keeps the native background worker's account and token up to date,
 * and signs the worker out with the user. Renders nothing; does nothing in a browser.
 */
export function HealthConnectAutoSync() {
  const session = useDataSession();
  const sources = useLiveRecords(
    'profiles',
    async (r) => {
      const profiles = await r.query();
      return JSON.stringify(profiles.find((p) => p.owner === session?.userId)?.sources ?? null);
    },
    [session?.userId],
  );

  useEffect(() => {
    const bridge = getHealthBridge();
    if (!bridge) return;
    if (!session) {
      void bridge
        .configure({ serverUrl: '', userId: '', token: '', sources: null })
        .catch(() => {});
      return;
    }
    let last = 0;
    const run = (force: boolean) => {
      if (!force && Date.now() - last < RESUME_SYNC_INTERVAL_MS) return;
      last = Date.now();
      void runHealthSync(bridge, session);
    };
    run(true);

    const onVisible = () => {
      if (document.visibilityState === 'visible') run(false);
    };
    document.addEventListener('visibilitychange', onVisible);
    // Token refreshes: hand the new token to the background worker.
    const unsubscribe = pb.authStore.onChange((token) => {
      if (!token) return;
      void runHealthSync(bridge, session);
    });
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      unsubscribe();
    };
    // `sources` re-runs the import when the profile arrives or the source choice changes.
  }, [session, sources]);

  return null;
}
