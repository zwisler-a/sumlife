import { useEffect } from 'react';
import { useSessionUser } from '../auth/session';
import { refreshPushSubscription } from './pushClient';

/**
 * Re-sends this browser's push subscription once per signed-in user and app start, so the server
 * has the current time zone (travel, DST is handled server side) and the right owner after an
 * account switch on the same device. Renders nothing.
 */
export function PushRefresher() {
  const user = useSessionUser();
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    void refreshPushSubscription();
  }, [userId]);
  return null;
}
