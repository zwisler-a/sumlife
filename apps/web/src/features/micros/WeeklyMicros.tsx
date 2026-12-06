import { useMemo } from 'react';
import { addDays, periodQuality, weeklyMicros, type LogEntryRecord } from '@sumlife/shared';
import { Card, Spinner } from '../../components/ui';
import { t } from '../../i18n';
import { useLiveRecords } from '../../data';
import { useTargetForDate } from '../logging/data';
import { QualityFeedback } from '../numbers/QualityFeedback';
import { MicroTable } from './MicroTable';

/** Log entries of the week starting `weekStart` (live). undefined while loading. */
export function useWeekEntries(weekStart: string): LogEntryRecord[] | undefined {
  const end = addDays(weekStart, 6);
  const result = useLiveRecords(
    'log_entries',
    async (repo) => ({
      weekStart,
      rows: await repo.query(null, {
        where: (table) => table.where('date').between(weekStart, end, true, true),
      }),
    }),
    [weekStart, end],
  );
  return result?.weekStart === weekStart ? result.rows : undefined;
}

/** Fortschritt: daily average micronutrients of the week (NUT-6). */
export function WeeklyMicrosCard({ weekStart }: { weekStart: string }) {
  const entries = useWeekEntries(weekStart);
  const target = useTargetForDate(addDays(weekStart, 6));
  const result = useMemo(
    () => (entries ? weeklyMicros(entries, weekStart) : undefined),
    [entries, weekStart],
  );
  return (
    <Card
      title={t('micros.weekTitle')}
      aria-label={t('micros.weekTitle')}
      data-testid="week-micros"
    >
      {!result ? (
        <Spinner />
      ) : result.average === null ? (
        <p className="text-sm text-muted">{t('micros.weekEmpty')}</p>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted">
            {result.loggedDays === 1
              ? t('micros.weekHintOne')
              : t('micros.weekHint', { count: result.loggedDays })}
          </p>
          <MicroTable totals={result.average} fibreTarget={target?.fibre_g} />
        </div>
      )}
    </Card>
  );
}

/** Fortschritt in "Keine Zahlen" mode: food-quality feedback for the week (NUT-8). */
export function WeeklyQualityCard({ weekStart }: { weekStart: string }) {
  const entries = useWeekEntries(weekStart);
  const target = useTargetForDate(addDays(weekStart, 6));
  const items = useMemo(() => periodQuality(entries ?? [], target), [entries, target]);
  return <QualityFeedback title={t('quality.weekTitle')} items={items} testId="week-quality" />;
}
