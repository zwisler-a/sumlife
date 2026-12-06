import { useEffect } from 'react';
import { useSessionUser } from '../auth/session';
import { refreshPushSubscription } from './pushClient';

/**
 * Re-sends this browser's push subscription once per signed-in user and app start, so the server
 * has the current time zone (travel, DST is handled server side). A subscription left behind by a
 * different account is unsubscribed instead (ADR-0067). Renders nothing.
 */
export function PushRefresher() {
  const user = useSessionUser();
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    void refreshPushSubscription(userId);
  }, [userId]);
  return null;
}
