import { Link } from 'react-router';
import { ACTIVITY_ADJUST_FACTORS, workoutMinutes, type ActivityAdjust } from '@sumlife/shared';
import { Card, cn } from '../../components/ui';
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

/** One figure: the value large, its unit small below (e.g. "6.000" / "Schritte"). */
function Tile({
  label,
  value,
  unit,
  testId,
  tone,
}: {
  label: string;
  value: string;
  unit: string;
  testId: string;
  tone?: 'activity';
}) {
  return (
    <div className={cn('min-w-0 rounded-xl px-3 py-2', tone ? 'bg-activity-soft' : 'bg-surface-2')}>
      <dt className="sr-only">{label}</dt>
      <dd data-testid={testId} className="break-words">
        <span className="text-lg font-semibold tabular-nums">{value}</span>{' '}
        <span className="block text-xs text-muted">{unit}</span>
      </dd>
    </div>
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
          <dl className="grid grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))] gap-2">
            <Tile
              label={t('activity.week.steps')}
              value={fmt0(day.steps)}
              unit={t('activity.stepsUnit')}
              testId="activity-steps"
            />
            {numbers && (
              <Tile
                label={t('activity.week.active')}
                value={fmt0(day.active_kcal)}
                unit={t('activity.activeUnit')}
                testId="activity-active-kcal"
                tone="activity"
              />
            )}
            {numbers && day.total_kcal > 0 && (
              <Tile
                label={t('activity.week.total')}
                value={fmt0(day.total_kcal)}
                unit={t('activity.totalUnit')}
                testId="activity-total-kcal"
              />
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
