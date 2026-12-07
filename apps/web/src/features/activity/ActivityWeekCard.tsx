import { useMemo } from 'react';
import { addDays, type DaySummary } from '@sumlife/shared';
import { Card } from '../../components/ui';
import { formatNumber, t } from '../../i18n';
import { weekdayShort } from '../insights/KcalWeekChart';
import { useActivityRange } from './data';

const fmt0 = (v: number) => formatNumber(Math.round(v));
const HEAD = 'py-1 pl-2 text-right align-bottom text-xs font-medium whitespace-nowrap';
const CELL = 'py-2 pl-2 text-right tabular-nums whitespace-nowrap';

/**
 * Fortschritt (INT-3): steps, active kcal, total kcal and workouts per day next to the kcal
 * eaten, for the shown week. Total kcal 0 means "not reported" and shows "–" (ADR-0035). Hidden when the week has no activity data at all. Without numbers (NUT-8) the
 * kcal columns are left out.
 */
export function ActivityWeekCard({
  weekStart,
  days,
  numbers,
}: {
  weekStart: string;
  /** Intake per day from the weekly summary (undefined while loading). */
  days: readonly DaySummary[] | undefined;
  numbers: boolean;
}) {
  const activity = useActivityRange(weekStart, addDays(weekStart, 6));
  const intake = useMemo(() => new Map((days ?? []).map((d) => [d.date, d])), [days]);
  if (!activity) return null;
  const withData = activity.filter((d) => d.hasData);
  if (withData.length === 0) return null;
  const withDay = withData.filter((d) => d.steps > 0 || d.active_kcal > 0);
  const avgSteps = withDay.length ? withDay.reduce((s, d) => s + d.steps, 0) / withDay.length : 0;
  const avgActive = withDay.length
    ? withDay.reduce((s, d) => s + d.active_kcal, 0) / withDay.length
    : 0;
  const none = t('activity.week.none');
  // total kcal only when a source reports it (ADR-0035); otherwise the column is all "–"
  const showTotal = numbers && activity.some((d) => d.total_kcal > 0);

  return (
    <Card title={t('activity.week.title')} data-testid="activity-week">
      <div className="flex flex-col gap-3">
        <div className="-mx-1 overflow-x-auto px-1">
          <table className="w-full text-sm">
            <caption className="sr-only">{t('activity.week.caption')}</caption>
            <thead>
              <tr className="text-left text-muted">
                <th scope="col" className="py-1 pr-1 align-bottom text-xs font-medium">
                  {t('activity.week.day')}
                </th>
                {numbers && (
                  <th scope="col" className={HEAD}>
                    {t('activity.week.eaten')}
                    <span className="block text-xs font-normal">{t('activity.week.kcalUnit')}</span>
                  </th>
                )}
                {numbers && (
                  <th scope="col" className={HEAD}>
                    {t('activity.week.active')}
                    <span className="block text-xs font-normal">{t('activity.week.kcalUnit')}</span>
                  </th>
                )}
                {showTotal && (
                  <th scope="col" className={HEAD}>
                    {t('activity.week.total')}
                    <span className="block text-xs font-normal">{t('activity.week.kcalUnit')}</span>
                  </th>
                )}
                <th scope="col" className={HEAD}>
                  {t('activity.week.steps')}
                </th>
                <th scope="col" className={HEAD}>
                  {t('activity.week.workouts')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {activity.map((d) => {
                const eaten = intake.get(d.date);
                return (
                  <tr key={d.date} data-testid="activity-week-row" data-date={d.date}>
                    <th scope="row" className="py-2 pr-1 text-left font-medium">
                      {weekdayShort(d.date)}
                    </th>
                    {numbers && (
                      <td className={CELL} data-testid="activity-week-eaten">
                        {eaten?.logged ? fmt0(eaten.nutrients.kcal) : none}
                      </td>
                    )}
                    {numbers && (
                      <td className={CELL} data-testid="activity-week-active">
                        {d.active_kcal > 0 ? fmt0(d.active_kcal) : none}
                      </td>
                    )}
                    {showTotal && (
                      <td className={CELL} data-testid="activity-week-total">
                        {d.total_kcal > 0 ? fmt0(d.total_kcal) : none}
                      </td>
                    )}
                    <td className={CELL} data-testid="activity-week-steps">
                      {d.steps > 0 ? fmt0(d.steps) : none}
                    </td>
                    <td className={CELL} data-testid="activity-week-workouts">
                      {d.workouts > 0
                        ? t('activity.week.workoutCount', { count: d.workouts })
                        : none}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {withDay.length > 0 && (
          <p className="text-sm text-muted" data-testid="activity-week-avg">
            {numbers
              ? t('activity.week.avg', {
                  steps: fmt0(avgSteps),
                  kcal: fmt0(avgActive),
                  days: withDay.length,
                })
              : t('activity.week.avgNoNumbers', { steps: fmt0(avgSteps), days: withDay.length })}
          </p>
        )}
      </div>
    </Card>
  );
}
