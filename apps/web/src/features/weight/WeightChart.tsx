import { useId } from 'react';
import { formatDateDe, toLocalDate } from '@sumlife/shared';
import { t } from '../../i18n';
import { formatKg, formatSignedKg } from './weightData';

export type ChartPoint = { measured_at: number; weight_kg: number; trend_kg: number };

const W = 320;
const H = 180;
const PAD = { left: 36, right: 10, top: 10, bottom: 24 };
const SHORT_DATE = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });

/** Text alternative of the chart (architecture: "charts have a text summary"). */
export function weightChartSummary(points: readonly ChartPoint[]): string {
  if (points.length === 0) return t('weight.empty');
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (points.length === 1) {
    return t('weight.chart.summaryOne', {
      date: formatDateDe(toLocalDate(first.measured_at)),
      weight: formatKg(first.weight_kg),
    });
  }
  const weights = points.map((p) => p.weight_kg);
  const base = t('weight.chart.summary', {
    from: formatDateDe(toLocalDate(first.measured_at)),
    to: formatDateDe(toLocalDate(last.measured_at)),
    count: points.length,
    min: formatKg(Math.min(...weights)),
    max: formatKg(Math.max(...weights)),
    trend: formatKg(last.trend_kg),
  });
  const change = t('weight.chart.summaryChange', {
    delta: formatSignedKg(last.trend_kg - first.trend_kg),
  });
  return `${base} ${change}`;
}

/**
 * Lightweight SVG line chart: raw measurements as dots, the smoothed trend as a line.
 * Scales to the container width; colours come from the theme tokens.
 */
export function WeightChart({ points }: { points: readonly ChartPoint[] }) {
  const summaryId = useId();
  const summary = weightChartSummary(points);
  if (points.length === 0) return null;

  const values = points.flatMap((p) => [p.weight_kg, p.trend_kg]);
  let yMin = Math.floor(Math.min(...values) - 0.5);
  let yMax = Math.ceil(Math.max(...values) + 0.5);
  if (yMax - yMin < 2) {
    yMin -= 1;
    yMax += 1;
  }
  const tMin = points[0]!.measured_at;
  const tMax = points[points.length - 1]!.measured_at;
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const x = (ms: number) =>
    tMax === tMin ? PAD.left + innerW / 2 : PAD.left + ((ms - tMin) / (tMax - tMin)) * innerW;
  const y = (kg: number) => PAD.top + (1 - (kg - yMin) / (yMax - yMin)) * innerH;
  const ticks = [yMin, (yMin + yMax) / 2, yMax];
  const trendPath = points
    .map(
      (p, i) => `${i === 0 ? 'M' : 'L'}${x(p.measured_at).toFixed(1)},${y(p.trend_kg).toFixed(1)}`,
    )
    .join(' ');

  return (
    <figure className="flex flex-col gap-2" data-testid="weight-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full"
        role="img"
        aria-label={t('weight.chart.title')}
        aria-describedby={summaryId}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(tick)}
              y2={y(tick)}
              stroke="var(--sl-border)"
              strokeWidth={1}
            />
            <text
              x={PAD.left - 4}
              y={y(tick) + 4}
              textAnchor="end"
              fontSize={10}
              fill="var(--sl-muted)"
            >
              {formatKg(tick)}
            </text>
          </g>
        ))}
        <text x={PAD.left} y={H - 6} fontSize={10} fill="var(--sl-muted)">
          {SHORT_DATE.format(new Date(tMin))}
        </text>
        {tMax !== tMin && (
          <text x={W - PAD.right} y={H - 6} textAnchor="end" fontSize={10} fill="var(--sl-muted)">
            {SHORT_DATE.format(new Date(tMax))}
          </text>
        )}
        {points.map((p, i) => (
          <circle
            key={i}
            cx={x(p.measured_at)}
            cy={y(p.weight_kg)}
            r={3}
            fill="var(--sl-muted)"
            opacity={0.7}
            data-testid="weight-point"
          />
        ))}
        {points.length > 1 && (
          <path
            d={trendPath}
            fill="none"
            stroke="var(--sl-primary)"
            strokeWidth={2.5}
            strokeLinejoin="round"
            strokeLinecap="round"
            data-testid="weight-trend-line"
          />
        )}
      </svg>
      <div className="flex gap-4 text-xs text-muted" aria-hidden="true">
        <span className="flex items-center gap-1">
          <span className="inline-block size-2 rounded-full bg-muted" />
          {t('weight.chart.legendWeight')}
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-0.5 w-4 bg-primary" />
          {t('weight.chart.legendTrend')}
        </span>
      </div>
      <figcaption id={summaryId} className="text-sm text-muted" data-testid="weight-chart-summary">
        {summary}
      </figcaption>
    </figure>
  );
}
