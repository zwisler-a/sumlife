import { useSyncExternalStore } from 'react';
import { t } from '../i18n';
import { cn } from '../components/ui';

function subscribe(callback: () => void) {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

export function useOnlineStatus(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}

export type SyncStatusView = { online: boolean; pending: number; error: boolean };

/**
 * Header indicator. Placeholder in T01 (only online/offline); T03 replaces the data source
 * with `useSyncStatus()` and keeps this component's look.
 */
export function SyncStatusIndicator({ status }: { status?: SyncStatusView }) {
  const online = useOnlineStatus();
  const view = status ?? { online, pending: 0, error: false };
  const label = view.error
    ? t('sync.error')
    : !view.online
      ? t('sync.offline')
      : view.pending > 0
        ? t('sync.pending', { count: view.pending })
        : t('sync.synced');
  const color = view.error
    ? 'bg-danger'
    : !view.online
      ? 'bg-warning'
      : view.pending > 0
        ? 'bg-warning'
        : 'bg-success';
  return (
    <p
      role="status"
      className="flex items-center gap-2 text-sm text-muted"
      aria-label={`${t('sync.label')}: ${label}`}
      data-testid="sync-status"
    >
      <span aria-hidden="true" className={cn('size-2.5 rounded-full', color)} />
      <span aria-hidden="true">{label}</span>
    </p>
  );
}
