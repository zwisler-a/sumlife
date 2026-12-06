import { useId } from 'react';
import { parseLocalDate, type DaySummary } from '@sumlife/shared';
import { formatNumber, t } from '../../i18n';

const W = 320;
const H = 160;
const PAD = { left: 8, right: 8, top: 12, bottom: 22 };
const WEEKDAY = new Intl.DateTimeFormat('de-DE', { weekday: 'short' });

export function weekdayShort(date: string): string {
  return WEEKDAY.format(parseLocalDate(date)).replace('.', '');
}

/** Text alternative: "Mo 1.800 kcal, Di 2.200 kcal, Sa nicht eingetragen, …". */
export function kcalChartSummary(days: readonly DaySummary[]): string {
  const parts = days.map((d) =>
    d.logged
      ? t('insights.chart.day', {
          day: weekdayShort(d.date),
          value: formatNumber(Math.round(d.nutrients.kcal)),
        })
      : t('insights.chart.dayEmpty', { day: weekdayShort(d.date) }),
  );
  return t('insights.chart.summary', { days: parts.join(', ') });
}

/** Bars of daily kcal (Mon–Sun) with the day's target as a dashed marker. */
export function KcalWeekChart({ days }: { days: readonly DaySummary[] }) {
  const summaryId = useId();
  const max = Math.max(
    1,
    ...days.map((d) => d.nutrients.kcal),
    ...days.map((d) => d.target?.kcal ?? 0),
  );
  const top = max * 1.1;
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const slot = innerW / days.length;
  const barW = slot * 0.6;
  const y = (kcal: number) => PAD.top + (1 - kcal / top) * innerH;

  return (
    <figure className="flex flex-col gap-2" data-testid="kcal-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full"
        role="img"
        aria-label={t('insights.chart.title')}
        aria-describedby={summaryId}
      >
        <line
          x1={PAD.left}
          x2={W - PAD.right}
          y1={y(0)}
          y2={y(0)}
          stroke="var(--sl-border)"
          strokeWidth={1}
        />
        {days.map((d, i) => {
          const cx = PAD.left + slot * i + slot / 2;
          const over = d.target ? d.nutrients.kcal > d.target.kcal * 1.1 : false;
          return (
            <g key={d.date}>
              {d.logged && (
                <rect
                  x={cx - barW / 2}
                  y={y(d.nutrients.kcal)}
                  width={barW}
                  height={Math.max(0, y(0) - y(d.nutrients.kcal))}
                  rx={3}
                  fill={over ? 'var(--sl-warning)' : 'var(--sl-primary)'}
                />
              )}
              {d.target && (
                <line
                  x1={cx - slot / 2 + 2}
                  x2={cx + slot / 2 - 2}
                  y1={y(d.target.kcal)}
                  y2={y(d.target.kcal)}
                  stroke="var(--sl-fg)"
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                />
              )}
              <text x={cx} y={H - 6} textAnchor="middle" fontSize={11} fill="var(--sl-muted)">
                {weekdayShort(d.date)}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption id={summaryId} className="sr-only" data-testid="kcal-chart-summary">
        {kcalChartSummary(days)}
      </figcaption>
    </figure>
  );
}
