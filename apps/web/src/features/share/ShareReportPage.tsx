import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { ClientResponseError } from 'pocketbase';
import { MEALS, formatDateDe, type Meal, type ShareReport } from '@sumlife/shared';
import { fetchShareReport } from '../../api/sumlife';
import { Card, Spinner } from '../../components/ui';
import { formatNumber, t } from '../../i18n';

type State =
  | { status: 'loading' }
  | { status: 'ready'; report: ShareReport }
  | { status: 'error'; message: string };

function errorMessage(error: unknown): string {
  if (error instanceof ClientResponseError) {
    if (error.status === 404) return t('share.report.notFound');
    if (error.status === 410) return t('share.report.expired');
  }
  return t('share.report.error');
}

function formatDateTime(value: string | number): string {
  const ms = typeof value === 'number' ? value : Date.parse(value.replace(' ', 'T'));
  if (Number.isNaN(ms)) return String(value);
  return new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' }).format(ms);
}

const mealLabel = (meal: string) =>
  (MEALS as readonly string[]).includes(meal) ? t(`common.meals.${meal as Meal}`) : meal;

const fmt = (v: number, digits = 0) => formatNumber(v, { maximumFractionDigits: digits });

/**
 * Public read-only report behind a share link (ACC-10, `/share/:token`): works without an account;
 * shows daily intake vs targets, weights and target versions of the shared range.
 */
export default function ShareReportPage() {
  const { token = '' } = useParams();
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    fetchShareReport(token, controller.signal)
      .then((report) => setState({ status: 'ready', report }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ status: 'error', message: errorMessage(error) });
      });
    return () => controller.abort();
  }, [token]);

  if (state.status === 'loading') {
    return (
      <p className="flex items-center gap-2 text-muted">
        <Spinner size="sm" /> {t('share.report.loading')}
      </p>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold">{t('share.report.title')}</h1>
        <p role="alert" className="text-danger" data-testid="share-error">
          {state.message}
        </p>
      </div>
    );
  }
  return <Report report={state.report} />;
}

function Report({ report }: { report: ShareReport }) {
  const logged = report.days.filter((d) => d.entries.length > 0);
  const avg = (key: 'kcal' | 'protein_g') =>
    logged.length ? logged.reduce((s, d) => s + d.nutrients[key], 0) / logged.length : 0;
  const firstWeight = report.weights[0];
  const lastWeight = report.weights[report.weights.length - 1];
  const dayTypes = report.days.some((d) => d.day_type !== 'all');

  return (
    <div className="flex flex-col gap-4" data-testid="share-report">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">{t('share.report.title')}</h1>
        {report.owner_name && (
          <p className="text-lg">{t('share.report.of', { name: report.owner_name })}</p>
        )}
        <p className="text-muted">
          {t('share.report.range', {
            from: formatDateDe(report.from_date),
            to: formatDateDe(report.to_date),
          })}
        </p>
        <p className="text-sm text-muted">
          {t('share.report.readOnly', { date: formatDateTime(report.expires_at) })}
        </p>
      </header>

      <Card title={t('share.report.overview')}>
        <dl className="grid grid-cols-2 gap-3 text-sm" data-testid="share-overview">
          <div>
            <dt className="text-muted">{t('share.report.loggedDays')}</dt>
            <dd className="text-lg font-semibold">
              {t('share.report.loggedDaysValue', {
                logged: logged.length,
                total: report.days.length,
              })}
            </dd>
          </div>
          <div>
            <dt className="text-muted">{t('share.report.avgKcal')}</dt>
            <dd className="text-lg font-semibold">{fmt(avg('kcal'))} kcal</dd>
          </div>
          <div>
            <dt className="text-muted">{t('share.report.avgProtein')}</dt>
            <dd className="text-lg font-semibold">{fmt(avg('protein_g'))} g</dd>
          </div>
          {firstWeight && lastWeight && (
            <div>
              <dt className="text-muted">{t('share.report.weightChange')}</dt>
              <dd className="text-lg font-semibold">
                {t('share.report.weightChangeValue', {
                  from: fmt(firstWeight.weight_kg, 1),
                  to: fmt(lastWeight.weight_kg, 1),
                })}
              </dd>
            </div>
          )}
        </dl>
      </Card>

      <Card title={t('share.report.daily')}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm" data-testid="share-days">
            <caption className="sr-only">{t('share.report.dailyCaption')}</caption>
            <thead>
              <tr className="text-muted">
                <th scope="col" className="py-1 pr-2 font-medium">
                  {t('share.report.columns.date')}
                </th>
                <th scope="col" className="py-1 pr-2 text-right font-medium">
                  {t('share.report.columns.kcal')}
                </th>
                <th scope="col" className="py-1 pr-2 text-right font-medium">
                  {t('share.report.columns.target')}
                </th>
                <th scope="col" className="py-1 pr-2 text-right font-medium">
                  {t('share.report.columns.protein')}
                </th>
                <th scope="col" className="py-1 pr-2 text-right font-medium">
                  {t('share.report.columns.carbs')}
                </th>
                <th scope="col" className="py-1 pr-2 text-right font-medium">
                  {t('share.report.columns.fat')}
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  {t('share.report.columns.fibre')}
                </th>
              </tr>
            </thead>
            <tbody>
              {report.days.map((day) => (
                <tr key={day.date} className="border-t border-border" data-date={day.date}>
                  <th scope="row" className="py-1 pr-2 font-normal">
                    {formatDateDe(day.date)}
                    {dayTypes && (
                      <span className="block text-xs text-muted">
                        {t(`share.report.dayTypes.${day.day_type}`)}
                      </span>
                    )}
                  </th>
                  <td className="py-1 pr-2 text-right" data-testid="day-kcal">
                    {day.entries.length === 0 ? (
                      <span className="text-muted">{t('share.report.noEntries')}</span>
                    ) : (
                      fmt(day.nutrients.kcal)
                    )}
                  </td>
                  <td className="py-1 pr-2 text-right text-muted" data-testid="day-target">
                    {day.target ? fmt(day.target.kcal) : '–'}
                  </td>
                  {(['protein_g', 'carbs_g', 'fat_g', 'fibre_g'] as const).map((key) => (
                    <td key={key} className="py-1 pr-2 text-right last:pr-0">
                      {day.entries.length === 0 ? '–' : `${fmt(day.nutrients[key])} g`}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {logged.length > 0 && (
        <Card title={t('share.report.entries')}>
          <div className="flex flex-col gap-2">
            {logged.map((day) => (
              <details key={day.date} className="rounded-xl bg-surface-2 px-3 py-2">
                <summary className="min-h-tap cursor-pointer content-center font-medium">
                  {t('share.report.showEntries', { date: formatDateDe(day.date) })}
                </summary>
                <ul className="mt-2 flex flex-col gap-1 text-sm">
                  {day.entries.map((e, i) => (
                    <li key={i} className="flex justify-between gap-2">
                      <span>
                        {mealLabel(e.meal)} · {e.name} ({fmt(e.grams)} g)
                      </span>
                      <span className="shrink-0 text-muted">{fmt(e.kcal)} kcal</span>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
          </div>
        </Card>
      )}

      <Card title={t('share.report.weights')}>
        {report.weights.length === 0 ? (
          <p className="text-sm text-muted">{t('share.report.noWeights')}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm" data-testid="share-weights">
            {report.weights.map((w) => (
              <li key={w.measured_at} className="flex justify-between gap-2">
                <span>{formatDateTime(w.measured_at)}</span>
                <span>
                  {fmt(w.weight_kg, 1)} kg
                  {w.body_fat_pct > 0 && (
                    <span className="text-muted">
                      {' · '}
                      {t('share.report.bodyFat', { value: fmt(w.body_fat_pct, 1) })}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={t('share.report.targets')}>
        {report.targets.length === 0 ? (
          <p className="text-sm text-muted">{t('share.report.noTargets')}</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm" data-testid="share-targets">
            {report.targets.map((target, i) => (
              <li key={i}>
                <span className="font-medium">
                  {t(`share.report.dayTypes.${target.day_type}`)} ·{' '}
                  {t('share.report.targetFrom', { date: formatDateDe(target.valid_from) })}
                </span>
                <span className="block text-muted">
                  {t('share.report.targetValues', {
                    kcal: fmt(target.kcal),
                    protein: fmt(target.protein_g),
                    carbs: fmt(target.carbs_g),
                    fat: fmt(target.fat_g),
                    fibre: fmt(target.fibre_g),
                  })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="text-center text-xs text-muted">{t('share.report.footer')}</p>
    </div>
  );
}
