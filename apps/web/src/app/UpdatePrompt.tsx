import { useState } from 'react';
import { t } from '../i18n';
import { Button } from '../components/ui';
import { applyUpdate, dismissUpdate, useServiceWorkerUpdate } from './swUpdate';

/** "Update verfügbar" banner (ADR-0050). The new version is only activated on "Neu laden". */
export function UpdatePrompt() {
  const { needRefresh } = useServiceWorkerUpdate();
  const [busy, setBusy] = useState(false);
  if (!needRefresh) return null;
  return (
    <div className="fixed inset-x-0 top-14 z-40 flex justify-center px-4">
      <section
        role="status"
        aria-labelledby="sw-update-title"
        data-testid="sw-update-prompt"
        className="w-full max-w-content rounded-xl border border-border bg-surface p-3 shadow-lg"
      >
        <p id="sw-update-title" className="font-semibold">
          {t('pwa.updateAvailable')}
        </p>
        <p className="mt-1 text-sm text-muted">{t('pwa.updateHint')}</p>
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="ghost" onClick={dismissUpdate} disabled={busy}>
            {t('pwa.later')}
          </Button>
          <Button
            loading={busy}
            onClick={() => {
              setBusy(true);
              void applyUpdate().catch(() => setBusy(false));
            }}
          >
            {t('pwa.reload')}
          </Button>
        </div>
      </section>
    </div>
  );
}
