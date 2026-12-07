import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { DayProgress, MacroProgress } from '@sumlife/shared';
import { Card, cn } from '../../components/ui';
import { formatNumber, t } from '../../i18n';

const fmt0 = (v: number) => formatNumber(Math.round(v));
const fmt1 = (v: number) => formatNumber(v, { maximumFractionDigits: 1 });

type Macro = 'protein' | 'carbs' | 'fat';
const MACROS: { key: Macro; field: 'protein_g' | 'carbs_g' | 'fat_g'; kcalPerGram: number }[] = [
  { key: 'protein', field: 'protein_g', kcalPerGram: 4 },
  { key: 'carbs', field: 'carbs_g', kcalPerGram: 4 },
  { key: 'fat', field: 'fat_g', kcalPerGram: 9 },
];
const STROKE: Record<Macro | 'other', string> = {
  protein: 'stroke-protein',
  carbs: 'stroke-carbs',
  fat: 'stroke-fat',
  other: 'stroke-muted',
};
const BG: Record<Macro, string> = { protein: 'bg-protein', carbs: 'bg-carbs', fat: 'bg-fat' };

/**
 * Tagesbilanz (NUT-3, ADR-0073): a ring whose arc shows the eaten kcal split by macro colour,
 * with the part of the target that comes from activity marked in the activity colour; eaten /
 * target / active kcal next to it and one coloured bar per macro.
 */
export function DaySummaryCard({
  summary,
  hasTarget,
  activeKcal = 0,
  bonus = 0,
  note,
}: {
  summary: DayProgress;
  hasTarget: boolean;
  /** Active kcal of the day from Health Connect (0 = none reported). */
  activeKcal?: number;
  /** kcal added to the target because of activity (T15); marked on the ring. */
  bonus?: number;
  /** Optional line below, e.g. the activity bonus explanation (T15). */
  note?: ReactNode;
}) {
  const { kcal } = summary;
  const over = hasTarget && kcal.remaining < 0;
  const text = hasTarget
    ? t(over ? 'today.summaryTextOver' : 'today.summaryText', {
        eaten: fmt0(kcal.eaten),
        target: fmt0(kcal.target),
        remaining: fmt0(Math.abs(kcal.remaining)),
        protein: fmt1(summary.protein_g.eaten),
        proteinTarget: fmt0(summary.protein_g.target),
        carbs: fmt1(summary.carbs_g.eaten),
        carbsTarget: fmt0(summary.carbs_g.target),
        fat: fmt1(summary.fat_g.eaten),
        fatTarget: fmt0(summary.fat_g.target),
      })
    : t('today.eatenNoTarget', { eaten: fmt0(kcal.eaten) });

  // the eaten kcal split by macro; kcal without macros (e.g. Quick-Add) shown neutral
  const parts = MACROS.map((m) => ({
    key: m.key as Macro | 'other',
    kcal: Math.max(0, summary[m.field].eaten) * m.kcalPerGram,
  }));
  const macroKcal = parts.reduce((sum, p) => sum + p.kcal, 0);
  const otherKcal = Math.max(0, kcal.eaten - macroKcal);
  // rounding in food data leaves a few kcal without macros: only show a real gap (Quick-Add)
  if (otherKcal > kcal.eaten * 0.05) parts.push({ key: 'other', kcal: otherKcal });
  const partTotal = parts.reduce((sum, p) => sum + p.kcal, 0);

  return (
    <Card aria-label={t('today.summaryTitle')} data-testid="day-summary">
      <p className="sr-only">{text}</p>
      <div aria-hidden="true" className="flex flex-wrap items-center gap-5">
        <Ring
          fill={hasTarget ? Math.min(1, kcal.ratio) : kcal.eaten > 0 ? 1 : 0}
          parts={partTotal > 0 ? parts.map((p) => ({ ...p, share: p.kcal / partTotal })) : []}
          bonusShare={hasTarget && kcal.target > 0 ? Math.min(1, bonus / kcal.target) : 0}
        >
          {hasTarget ? (
            <>
              <span
                className={cn('text-3xl font-bold tabular-nums', over && 'text-danger')}
                data-testid="kcal-remaining"
              >
                {fmt0(Math.abs(kcal.remaining))}
              </span>
              <span className="text-xs text-muted">
                {over ? t('today.kcalOver') : t('today.kcalRemaining')}
              </span>
            </>
          ) : (
            <>
              <span className="text-3xl font-bold tabular-nums">{fmt0(kcal.eaten)}</span>
              <span className="text-xs text-muted">kcal</span>
            </>
          )}
        </Ring>
        <div className="flex min-w-0 grow basis-40 flex-col gap-3">
          <p className="text-sm text-muted" data-testid="kcal-eaten">
            {hasTarget
              ? t('today.eatenOfTarget', { eaten: fmt0(kcal.eaten), target: fmt0(kcal.target) })
              : t('today.eatenNoTarget', { eaten: fmt0(kcal.eaten) })}
          </p>
          {(hasTarget || activeKcal > 0) && (
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(7.5rem,1fr))] gap-2">
              {hasTarget && <Stat label={t('today.stats.target')} value={fmt0(kcal.target)} />}
              {activeKcal > 0 && (
                <Stat
                  label={t('today.stats.active')}
                  value={fmt0(activeKcal)}
                  icon="🔥"
                  tone="activity"
                  testId="summary-active-kcal"
                />
              )}
            </dl>
          )}
        </div>
      </div>
      <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-3">
        {MACROS.map((m) => (
          <MacroBar
            key={m.key}
            macro={m.key}
            label={t(`today.macros.${m.key}`)}
            p={summary[m.field]}
            show={hasTarget}
          />
        ))}
      </div>
      {note && <div className="mt-3">{note}</div>}
      {!hasTarget && (
        <p className="mt-3 text-sm text-muted">
          {t('today.noTarget')}{' '}
          <Link to="/einstellungen/ziele" className="font-medium text-primary underline">
            {t('today.setTarget')}
          </Link>
        </p>
      )}
    </Card>
  );
}

function Stat({
  label,
  value,
  icon,
  tone,
  testId,
}: {
  label: string;
  value: string;
  icon?: string;
  tone?: 'activity';
  testId?: string;
}) {
  return (
    <div
      className={cn(
        'rounded-xl px-3 py-2',
        tone === 'activity' ? 'bg-activity-soft' : 'bg-surface-2',
      )}
      data-testid={testId}
    >
      <dt className={cn('text-xs', tone === 'activity' ? 'text-fg' : 'text-muted')}>
        {icon && <span className="mr-1">{icon}</span>}
        {label}
      </dt>
      <dd className="font-semibold tabular-nums">{value} kcal</dd>
    </div>
  );
}

/**
 * Track = target. The last `bonusShare` of the track (the kcal added by activity) is tinted in
 * the activity colour; the arc over it is split into macro-coloured segments.
 */
function Ring({
  fill,
  parts,
  bonusShare,
  children,
}: {
  fill: number;
  parts: { key: Macro | 'other'; share: number }[];
  bonusShare: number;
  children: ReactNode;
}) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const shown = Math.max(0, Math.min(1, fill));
  const segments = parts
    .filter((p) => p.share > 0)
    .reduce<{ key: Macro | 'other'; length: number; offset: number }[]>((acc, p) => {
      const prev = acc[acc.length - 1];
      const offset = prev ? prev.offset + prev.length : 0;
      return [...acc, { key: p.key, length: p.share * shown * c, offset }];
    }, []);
  return (
    <div className="relative mx-auto size-36 max-w-full shrink-0">
      <svg viewBox="0 0 100 100" className="size-full -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="9" className="stroke-surface-2" />
        {bonusShare > 0 && (
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            strokeWidth="9"
            strokeDasharray={`${bonusShare * c} ${c}`}
            strokeDashoffset={-(1 - bonusShare) * c}
            className="stroke-activity opacity-30"
            data-testid="ring-activity"
          />
        )}
        {segments.map((s) => (
          <circle
            key={s.key}
            cx="50"
            cy="50"
            r={r}
            fill="none"
            strokeWidth="9"
            strokeDasharray={`${s.length} ${c}`}
            strokeDashoffset={-s.offset}
            className={STROKE[s.key]}
          />
        ))}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">{children}</div>
    </div>
  );
}

function MacroBar({
  macro,
  label,
  p,
  show,
}: {
  macro: Macro;
  label: string;
  p: MacroProgress;
  show: boolean;
}) {
  const width = show ? Math.min(100, p.ratio * 100) : 0;
  return (
    <div className="min-w-0">
      <div className="flex flex-col text-xs">
        <span className="flex min-w-0 items-center gap-1.5 font-medium">
          <span className={cn('inline-block size-2.5 shrink-0 rounded-full', BG[macro])} />
          {label}
        </span>
        <span className="text-muted tabular-nums">
          {show
            ? t('today.macroProgress', { eaten: fmt1(p.eaten), target: fmt0(p.target) })
            : t('today.macroEaten', { eaten: fmt1(p.eaten) })}
        </span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-2">
        <div
          className={cn('h-full rounded-full', p.remaining < 0 && show ? 'bg-danger' : BG[macro])}
          style={{ width: `${width}%` }}
        />
      </div>
    </div>
  );
}
