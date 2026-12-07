import { Link } from 'react-router';
import { ACTIVITY_ADJUST_FACTORS, workoutMinutes, type ActivityAdjust } from '@sumlife/shared';
import { Card } from '../../components/ui';
import { formatNumber, t } from '../../i18n';
import { workoutTypeKey, type DayActivityData } from './data';

const fmt0 = (v: number) => formatNumber(Math.round(v));

/** "+ 320 kcal durch Aktivität" under the day summary when the target was raised (INT-4). */
export function ActivityBonusNote({ bonus, adjust }: { bonus: number; adjust: ActivityAdjust }) {
  if (bonus <= 0) return null;
  return (
    <p className="text-sm" data-testid="activity-bonus">
      <span className="font-medium text-activity">
        <span aria-hidden="true">🔥 </span>
        {t('activity.bonus', { kcal: fmt0(bonus) })}
      </span>{' '}
      <span className="text-muted">
        {t('activity.bonusHint', { pct: ACTIVITY_ADJUST_FACTORS[adjust] * 100 })}
      </span>
    </p>
  );
}

/**
 * Heute: steps, active kcal, total kcal and workouts of the day (INT-3). Rendered only when
 * activity data exists. Total kcal is shown only when the source reported it (> 0, ADR-0035).
 * Without numbers (NUT-8) kcal values are hidden; steps and workouts stay.
 */
export function ActivityCard({
  activity,
  numbers,
}: {
  activity: DayActivityData | undefined;
  numbers: boolean;
}) {
  if (!activity) return null;
  const { day, workouts } = activity;
  if (!day && workouts.length === 0) return null;
  return (
    <Card
      title={t('activity.cardTitle')}
      aria-label={t('activity.cardTitle')}
      data-testid="activity-card"
      actions={
        <Link to="/einstellungen/aktivitaet" className="text-sm font-medium text-primary underline">
          {t('activity.changeSetting')}
        </Link>
      }
    >
      <div className="flex flex-col gap-3">
        {day && (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-surface-2 p-3">
              <dt className="sr-only">{t('activity.week.steps')}</dt>
              <dd className="text-lg font-semibold" data-testid="activity-steps">
                {t('activity.stepsValue', { steps: fmt0(day.steps) })}
              </dd>
            </div>
            {numbers && (
              <div className="rounded-xl bg-surface-2 p-3">
                <dt className="sr-only">{t('activity.week.active')}</dt>
                <dd className="text-lg font-semibold" data-testid="activity-active-kcal">
                  {t('activity.activeKcalValue', { kcal: fmt0(day.active_kcal) })}
                </dd>
              </div>
            )}
            {numbers && day.total_kcal > 0 && (
              <div className="rounded-xl bg-surface-2 p-3">
                <dt className="sr-only">{t('activity.week.total')}</dt>
                <dd className="text-lg font-semibold" data-testid="activity-total-kcal">
                  {t('activity.totalKcalValue', { kcal: fmt0(day.total_kcal) })}
                </dd>
              </div>
            )}
          </dl>
        )}
        {workouts.length > 0 && (
          <section className="flex flex-col gap-1">
            <h3 className="text-sm font-semibold">{t('activity.workoutsLabel')}</h3>
            <ul className="flex flex-col gap-1 text-sm" data-testid="activity-workouts">
              {workouts.map((w) => {
                const params = {
                  type: t(`activity.types.${workoutTypeKey(w.type)}`),
                  minutes: workoutMinutes(w),
                  kcal: fmt0(w.kcal),
                };
                return (
                  <li key={w.id} data-testid="activity-workout">
                    {numbers && w.kcal > 0
                      ? t('activity.workoutItemKcal', params)
                      : t('activity.workoutItem', params)}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </Card>
  );
}
