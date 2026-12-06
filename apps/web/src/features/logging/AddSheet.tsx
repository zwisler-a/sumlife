import { useState } from 'react';
import { t } from '../../i18n';
import { EmptyState, Sheet, cn } from '../../components/ui';
import { ADD_SHEET_TABS, useAddSheet, type AddSheetTab } from '../../app/AddSheetContext';
import { BarcodeScanPanel } from '../barcode';

/** Add sheet opened by the central + button. Tabs are placeholders until T07/T11 fill them. */
export function AddSheet() {
  const { isOpen, close, request } = useAddSheet();
  return (
    <Sheet open={isOpen} onClose={close} title={t('addSheet.title')}>
      {/* The sheet unmounts its content when closed, so each opening starts on request.tab. */}
      <AddSheetTabs initialTab={request.tab ?? 'recent'} />
    </Sheet>
  );
}

function AddSheetTabs({ initialTab }: { initialTab: AddSheetTab }) {
  const [tab, setTab] = useState<AddSheetTab>(initialTab);
  return (
    <>
      <div
        role="tablist"
        aria-label={t('addSheet.tabsLabel')}
        className="mb-4 flex gap-1 overflow-x-auto"
      >
        {ADD_SHEET_TABS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`add-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`add-panel-${id}`}
            onClick={() => setTab(id)}
            className={cn(
              'min-h-tap shrink-0 rounded-full px-4 text-sm font-medium',
              tab === id ? 'bg-primary text-primary-fg' : 'bg-surface-2 text-fg',
            )}
          >
            {t(`addSheet.tabs.${id}`)}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`add-panel-${tab}`} aria-labelledby={`add-tab-${tab}`}>
        {tab === 'barcode' ? (
          <BarcodeScanPanel />
        ) : (
          <EmptyState title={t(`addSheet.tabs.${tab}`)} description={t('addSheet.placeholder')} />
        )}
      </div>
    </>
  );
}
