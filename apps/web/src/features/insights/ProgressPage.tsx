import { useSearchParams } from 'react-router';
import {
  addDays,
  isLocalDate,
  parseLocalDate,
  startOfWeek,
  toLocalDate,
  type WeeklySummary,
} from '@sumlife/shared';
import { Button, Card, Spinner } from '../../components/ui';
import { formatNumber, t } from '../../i18n';
import { WeightCard } from '../weight/WeightCard';
import { formatKg, formatSignedKg } from '../weight/weightData';
import { KcalWeekChart } from './KcalWeekChart';
import { useWeeklySummary } from './useWeeklySummary';
import { useNumbersVisible } from '../numbers/useNumbersVisible';
import { WeeklyMicrosCard, WeeklyQualityCard } from '../micros/WeeklyMicros';
import { ActivityWeekCard } from '../activity/ActivityWeekCard';

const RANGE_DATE = new Intl.DateTimeFormat('de-DE', {
  day: 'numeric',
  month: 'short',
});
const RANGE_DATE_YEAR = new Intl.DateTimeFormat('de-DE', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

function weekLabel(weekStart: string): string {
  return t('insights.week.range', {
    from: RANGE_DATE.format(parseLocalDate(weekStart)),
    to: RANGE_DATE_YEAR.format(parseLocalDate(addDays(weekStart, 6))),
  });
}

const kcal = (v: number) => formatNumber(Math.round(v));
const pct = (v: number) => formatNumber(Math.round(v));

function Stat({
  label,
  value,
  hint,
  testId,
}: {
  label: string;
  value: string;
  hint?: string;
  testId: string;
}) {
  return (
    <div className="flex flex-col gap-0.5 rounded-xl bg-surface-2 p-3" data-testid={testId}>
      <dt className="text-xs font-medium tracking-wide text-muted uppercase">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
      {hint && <dd className="text-xs text-muted">{hint}</dd>}
    </div>
  );
}

function kcalHint(s: WeeklySummary): string {
  if (s.avgTargetKcal === null) return t('insights.noTarget');
  const target = t('insights.ofTarget', { value: kcal(s.avgTargetKcal) });
  if (s.avgKcal === null) return target;
  const diff = Math.round(s.avgKcal - s.avgTargetKcal);
  const text =
    diff === 0
      ? t('insights.onTarget')
      : diff > 0
        ? t('insights.diffOver', { value: kcal(diff) })
        : t('insights.diffUnder', { value: kcal(-diff) });
  return `${target} · ${text}`;
}

function streakText(streak: number): string {
  if (streak === 0) return t('insights.streakNone');
  if (streak === 1) return t('insights.streakOne');
  return t('insights.streakValue', { count: streak });
}

const MACROS = [
  { key: 'protein', grams: 'protein_g', label: 'insights.protein', color: 'bg-protein' },
  { key: 'carbs', grams: 'carbs_g', label: 'insights.carbs', color: 'bg-carbs' },
  { key: 'fat', grams: 'fat_g', label: 'insights.fat', color: 'bg-fat' },
] as const;

function MacroSplit({ summary }: { summary: WeeklySummary }) {
  const split = summary.macroSplit;
  if (!split || !summary.avgMacros) {
    return <p className="text-sm text-muted">{t('insights.noMacros')}</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-3 overflow-hidden rounded-full" aria-hidden="true">
        {MACROS.map((m) => (
          <div key={m.key} className={m.color} style={{ width: `${split[m.key]}%` }} />
        ))}
      </div>
      <ul className="flex flex-col gap-1 text-sm" data-testid="macro-split">
        {MACROS.map((m) => {
          const params = {
            name: t(m.label),
            pct: pct(split[m.key]),
            grams: formatNumber(Math.round(summary.avgMacros![m.grams])),
          };
          return (
            <li key={m.key} className="flex items-center gap-2">
              <span className={`inline-block size-2 rounded-full ${m.color}`} aria-hidden="true" />
              {summary.targetMacroSplit
                ? t('insights.macroRow', {
                    ...params,
                    target: pct(summary.targetMacroSplit[m.key]),
                  })
                : t('insights.macroRowNoTarget', params)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function WeeklySummaryView({ summary, numbers }: { summary: WeeklySummary; numbers: boolean }) {
  const focus = summary.focus;
  return (
    <div className="flex flex-col gap-4">
      {/* an odd last tile spans the row instead of leaving a gap */}
      <dl className="grid grid-cols-2 gap-3 [&>*:last-child:nth-child(odd)]:col-span-2">
        {numbers && (
          <Stat
            testId="summary-kcal"
            label={t('insights.avgKcal')}
            value={
              summary.avgKcal === null
                ? '–'
                : t('insights.avgKcalValue', { value: kcal(summary.avgKcal) })
            }
            hint={kcalHint(summary)}
          />
        )}
        <Stat
          testId="summary-streak"
          label={t('insights.streak')}
          value={streakText(summary.streak)}
          hint={t('insights.loggedDays', { count: summary.loggedDays, total: 7 })}
        />
        <Stat
          testId="summary-weight"
          label={t('insights.weightTrend')}
          value={
            summary.weightDelta
              ? t('insights.weightDelta', { delta: formatSignedKg(summary.weightDelta.delta_kg) })
              : '–'
          }
          hint={
            summary.weightDelta
              ? t('insights.weightDeltaHint', {
                  start: formatKg(summary.weightDelta.start_kg),
                  end: formatKg(summary.weightDelta.end_kg),
                })
              : t('insights.noWeight')
          }
        />
      </dl>
      {numbers && <KcalWeekChart days={summary.days} />}
      {numbers && (
        <section className="flex flex-col gap-2">
          <h3 className="font-semibold">{t('insights.macros')}</h3>
          <MacroSplit summary={summary} />
        </section>
      )}
      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">{t('insights.topFoods')}</h3>
        {summary.topFoods.length === 0 ? (
          <p className="text-sm text-muted">{t('insights.noFoods')}</p>
        ) : (
          <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm" data-testid="top-foods">
            {summary.topFoods.map((f) => (
              <li key={f.key}>
                <span className="font-medium">{f.name}</span>{' '}
                <span className="text-muted">
                  {numbers
                    ? t('insights.topFoodItem', { count: f.count, kcal: kcal(f.kcal) })
                    : t('quality.topFoodItem', { count: f.count })}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
      {numbers && (
        <section
          className="flex flex-col gap-1 rounded-xl border border-primary bg-primary-soft p-3"
          data-testid="summary-focus"
        >
          <h3 className="font-semibold">{t('insights.focus.title')}</h3>
          <p>{t(`insights.focus.${focus.kind}`, { count: focus.count, total: focus.total })}</p>
        </section>
      )}
    </div>
  );
}

export default function ProgressPage() {
  const [params, setParams] = useSearchParams();
  const today = toLocalDate();
  const currentWeek = startOfWeek(today);
  const requested = params.get('woche');
  const weekStart = requested && isLocalDate(requested) ? startOfWeek(requested) : currentWeek;
  const summary = useWeeklySummary(weekStart, today);
  const isCurrent = weekStart === currentWeek;
  const numbers = useNumbersVisible();

  const goTo = (start: string) => {
    if (start >= currentWeek) setParams({}, { replace: true });
    else setParams({ woche: start }, { replace: true });
  };

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t('insights.title')}</h1>
      <Card title={t('insights.week.title')} data-testid="weekly-summary">
        <div className="mb-4 flex items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => goTo(addDays(weekStart, -7))}
            aria-label={t('insights.week.previous')}
          >
            <span aria-hidden="true">‹</span>
          </Button>
          <p className="text-center font-medium" aria-live="polite" data-testid="week-label">
            {isCurrent ? `${t('insights.week.current')} · ` : ''}
            {weekLabel(weekStart)}
          </p>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => goTo(addDays(weekStart, 7))}
            disabled={isCurrent}
            aria-label={t('insights.week.next')}
          >
            <span aria-hidden="true">›</span>
          </Button>
        </div>
        {!isCurrent && (
          <Button variant="secondary" block className="mb-4" onClick={() => goTo(currentWeek)}>
            {t('insights.week.toCurrent')}
          </Button>
        )}
        {summary ? <WeeklySummaryView summary={summary} numbers={numbers} /> : <Spinner />}
      </Card>
      <ActivityWeekCard weekStart={weekStart} days={summary?.days} numbers={numbers} />
      {numbers ? (
        <WeeklyMicrosCard weekStart={weekStart} />
      ) : (
        <WeeklyQualityCard weekStart={weekStart} />
      )}
      <WeightCard />
    </div>
  );
}
