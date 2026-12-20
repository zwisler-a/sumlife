import { useMemo, type ReactNode } from 'react';
import { frequentFoods, recentFoods, type LogEntryRecord, type RecentFood } from '@sumlife/shared';
import { Button, Spinner } from '../../components/ui';
import { t } from '../../i18n';
import { formatAmount, formatKcal } from './format';
import { useNumbersVisible } from '../numbers/useNumbersVisible';

export type RecentPanelProps = {
  entries: LogEntryRecord[] | undefined;
  onRelog: (entry: LogEntryRecord) => void;
  onAdjust: (entry: LogEntryRecord) => void;
  onQuickAdd: () => void;
  /** Shown below the Quick-Add button: the Vorlagen section (ADR-0089). */
  templates?: ReactNode;
};

/** "Zuletzt" tab: recent and frequent foods, one tap re-logs with the last quantity (LOG-5). */
export function RecentPanel({
  entries,
  onRelog,
  onAdjust,
  onQuickAdd,
  templates,
}: RecentPanelProps) {
  const recent = useMemo(() => (entries ? recentFoods(entries, 8) : []), [entries]);
  const frequent = useMemo(() => {
    if (!entries) return [];
    const shown = new Set(recent.map((r) => r.key));
    return frequentFoods(entries, 12)
      .filter((f) => !shown.has(f.key))
      .slice(0, 6);
  }, [entries, recent]);

  return (
    <div className="flex flex-col gap-4">
      <Button variant="secondary" onClick={onQuickAdd} className="self-start">
        {t('logging.quickAddOpen')}
      </Button>
      {templates}
      {entries === undefined ? (
        <Spinner />
      ) : recent.length === 0 ? (
        <p className="text-muted">{t('logging.recentEmpty')}</p>
      ) : (
        <>
          <FoodList
            title={t('logging.recentTitle')}
            items={recent}
            onRelog={onRelog}
            onAdjust={onAdjust}
          />
          {frequent.length > 0 && (
            <FoodList
              title={t('logging.frequentTitle')}
              items={frequent}
              onRelog={onRelog}
              onAdjust={onAdjust}
            />
          )}
        </>
      )}
    </div>
  );
}

function FoodList({
  title,
  items,
  onRelog,
  onAdjust,
}: {
  title: string;
  items: RecentFood<LogEntryRecord>[];
  onRelog: (entry: LogEntryRecord) => void;
  onAdjust: (entry: LogEntryRecord) => void;
}) {
  const numbers = useNumbersVisible();
  return (
    <section aria-label={title}>
      <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{title}</h3>
      <ul className="divide-y divide-border rounded-xl border border-border">
        {items.map(({ key, last }) => {
          const amount = formatAmount(last.quantity, last.unit);
          return (
            <li key={key} className="flex items-center">
              <div className="relative flex min-h-tap min-w-0 flex-1 items-center justify-between gap-3 px-3 py-2 hover:bg-surface-2">
                <span className="min-w-0">
                  <button
                    type="button"
                    onClick={() => onRelog(last)}
                    aria-label={t('logging.relog', { name: last.name, amount })}
                    className="stretched block max-w-full truncate text-left font-medium"
                  >
                    {last.name}
                  </button>
                  <span className="block text-sm text-muted">{amount}</span>
                </span>
                {numbers && (
                  <span className="shrink-0 text-sm text-muted">
                    {formatKcal(last.nutrients.kcal)}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => onAdjust(last)}
                aria-label={t('logging.adjustFor', { name: last.name })}
                className="inline-flex size-tap shrink-0 items-center justify-center text-muted hover:bg-surface-2"
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                </svg>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
