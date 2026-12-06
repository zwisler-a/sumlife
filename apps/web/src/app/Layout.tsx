import { Outlet } from 'react-router';
import { t } from '../i18n';
import { BottomNav } from './BottomNav';
import { SyncStatusIndicator } from './SyncStatusIndicator';
import { AddSheet } from '../features/logging/AddSheet';
import { useSyncStatus } from '../data/hooks';
import { AiDoneBadge } from '../features/photo';
import { PushRefresher } from '../features/push/PushRefresher';
import { DocumentTitle } from './DocumentTitle';

/** Main app layout: header with sync status, centred content, bottom nav with + button. */
export function AppLayout() {
  const sync = useSyncStatus();
  return (
    <div className="min-h-dvh pb-28">
      <DocumentTitle />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-surface focus:p-2"
      >
        {t('nav.skipToContent')}
      </a>
      <header className="sticky top-0 z-30 border-b border-border bg-bg/95 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex h-12 max-w-content items-center justify-between px-4">
          <span className="text-lg font-bold text-primary">{t('common.appName')}</span>
          <div className="flex items-center gap-2">
            <AiDoneBadge />
            <SyncStatusIndicator
              status={{
                online: sync.online,
                pending: sync.pending,
                error: sync.error !== null,
                message: sync.error ?? undefined,
              }}
            />
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-content px-4 py-4">
        <Outlet />
      </main>
      <BottomNav />
      <AddSheet />
      <PushRefresher />
    </div>
  );
}

/** Layout for pages without navigation (login, registration, onboarding). */
export function BareLayout() {
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-content flex-col px-4 py-8">
      <DocumentTitle />
      <p className="mb-6 text-xl font-bold text-primary">{t('common.appName')}</p>
      <Outlet />
    </main>
  );
}
