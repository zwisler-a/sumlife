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

export type SyncStatusView = {
  online: boolean;
  pending: number;
  error: boolean;
  /** Error details (German), shown as tooltip and to screen readers. */
  message?: string;
};

/**
 * Header indicator: Synchronisiert / Offline / n ausstehend / Fehler. The layout feeds it from
 * `useSyncStatus()` (T03); without a `status` prop it only shows online/offline.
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
  // all good: only a small dot (details on hover and for screen readers); text when it matters
  const quiet = !view.error && view.online && view.pending === 0;
  return (
    <p
      role="status"
      className="flex min-w-0 items-center gap-2 text-sm text-muted"
      aria-label={`${t('sync.label')}: ${label}${view.error && view.message ? ` – ${view.message}` : ''}`}
      title={view.error ? view.message : label}
      data-testid="sync-status"
      data-state={
        view.error ? 'error' : !view.online ? 'offline' : view.pending > 0 ? 'pending' : 'synced'
      }
    >
      <span
        aria-hidden="true"
        className={cn('shrink-0 rounded-full', quiet ? 'size-2 opacity-70' : 'size-2.5', color)}
      />
      {!quiet && (
        <span aria-hidden="true" className="min-w-0 break-words">
          {label}
        </span>
      )}
    </p>
  );
}
