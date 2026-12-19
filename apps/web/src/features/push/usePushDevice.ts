import { useCallback, useEffect, useState } from 'react';
import { fetchPushConfig, sendTestPush } from '../../api/sumlife';
import {
  currentSubscription,
  detectPlatform,
  disablePush,
  enablePush,
  pushApisAvailable,
} from './pushClient';

export type PushDeviceStatus =
  'loading' | 'unsupported' | 'ios-install' | 'not-configured' | 'denied' | 'off' | 'on';

export type PushAction = 'enable' | 'disable' | 'test';

/** Result of an action, mapped to a German message by the page. */
export type PushOutcome =
  | 'enabled'
  | 'disabled'
  | 'denied'
  | 'unsupported'
  | 'not_configured'
  | 'test_sent'
  | 'test_failed'
  | 'error';

/** Status when the browser lacks the Push APIs: iOS Safari only has them after installing. */
export function unsupportedStatus(platform = detectPlatform()): PushDeviceStatus {
  return platform.ios && !platform.standalone ? 'ios-install' : 'unsupported';
}

/** The server's Pushy channel (PUSHY_URL) is available; false when offline or unknown. */
async function detectPushy(): Promise<boolean> {
  try {
    return (await fetchPushConfig()).pushy === true;
  } catch {
    return false;
  }
}

async function detectStatus(): Promise<PushDeviceStatus> {
  if (!pushApisAvailable()) return unsupportedStatus();
  let configured = true;
  try {
    configured = (await fetchPushConfig()).enabled;
  } catch {
    // offline: fall back to the local subscription state
  }
  const subscription = await currentSubscription().catch(() => null);
  if (subscription && Notification.permission === 'granted') return 'on';
  if (!configured) return 'not-configured';
  if (Notification.permission === 'denied') return 'denied';
  return 'off';
}

/** Push state of this browser plus enable/disable/test actions; `pushy`: Pushy is available. */
export function usePushDevice() {
  const [status, setStatus] = useState<PushDeviceStatus>('loading');
  const [busy, setBusy] = useState<PushAction | null>(null);
  const [pushy, setPushy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void detectStatus().then((s) => {
      if (!cancelled) setStatus(s);
    });
    void detectPushy().then((available) => {
      if (!cancelled) setPushy(available);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const run = useCallback(async (action: PushAction): Promise<PushOutcome> => {
    setBusy(action);
    try {
      if (action === 'enable') {
        const result = await enablePush();
        setStatus(
          result === 'enabled'
            ? 'on'
            : result === 'denied'
              ? 'denied'
              : result === 'not_configured'
                ? 'not-configured'
                : unsupportedStatus(),
        );
        return result;
      }
      if (action === 'disable') {
        await disablePush();
        setStatus('off');
        return 'disabled';
      }
      const result = await sendTestPush();
      return result.sent > 0 ? 'test_sent' : 'test_failed';
    } catch {
      return 'error';
    } finally {
      setBusy(null);
    }
  }, []);

  return { status, busy, run, pushy };
}
