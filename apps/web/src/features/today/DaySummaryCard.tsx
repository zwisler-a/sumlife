import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { DayProgress, MacroProgress } from '@sumlife/shared';
import { Card, cn } from '../../components/ui';
import { formatNumber, t } from '../../i18n';

const fmt0 = (v: number) => formatNumber(Math.round(v));
const fmt1 = (v: number) => formatNumber(v, { maximumFractionDigits: 1 });

/** Remaining calories (ring) and macro bars against the target valid on the day (NUT-3). */
export function DaySummaryCard({
  summary,
  hasTarget,
  note,
}: {
  summary: DayProgress;
  hasTarget: boolean;
  /** Optional line below the ring, e.g. the activity bonus (T15). */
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

  return (
    <Card aria-label={t('today.summaryTitle')} data-testid="day-summary">
      <p className="sr-only">{text}</p>
      <div aria-hidden="true" className="flex flex-wrap items-center gap-4">
        <Ring ratio={hasTarget ? kcal.ratio : 0} over={over}>
          {hasTarget ? (
            <>
              <span className="text-2xl font-bold" data-testid="kcal-remaining">
                {fmt0(Math.abs(kcal.remaining))}
              </span>
              <span className="text-xs text-muted">
                {over ? t('today.kcalOver') : t('today.kcalRemaining')}
              </span>
            </>
          ) : (
            <span className="text-2xl font-bold">{fmt0(kcal.eaten)}</span>
          )}
        </Ring>
        <div className="flex min-w-0 grow basis-40 flex-col gap-2">
          <p className="text-sm text-muted" data-testid="kcal-eaten">
            {hasTarget
              ? t('today.eatenOfTarget', { eaten: fmt0(kcal.eaten), target: fmt0(kcal.target) })
              : t('today.eatenNoTarget', { eaten: fmt0(kcal.eaten) })}
          </p>
          <MacroBar label={t('today.macros.protein')} p={summary.protein_g} show={hasTarget} />
          <MacroBar label={t('today.macros.carbs')} p={summary.carbs_g} show={hasTarget} />
          <MacroBar label={t('today.macros.fat')} p={summary.fat_g} show={hasTarget} />
        </div>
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

function Ring({ ratio, over, children }: { ratio: number; over: boolean; children: ReactNode }) {
  const r = 42;
  const circumference = 2 * Math.PI * r;
  const shown = Math.min(1, Math.max(0, ratio));
  return (
    <div className="relative mx-auto size-28 max-w-full shrink-0">
      <svg viewBox="0 0 100 100" className="size-full -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="10" className="stroke-surface-2" />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={`${shown * circumference} ${circumference}`}
          className={over ? 'stroke-danger' : 'stroke-primary'}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">{children}</div>
    </div>
  );
}

function MacroBar({ label, p, show }: { label: string; p: MacroProgress; show: boolean }) {
  const width = show ? Math.min(100, p.ratio * 100) : 0;
  return (
    <div>
      <div className="flex flex-wrap justify-between gap-x-2 text-xs">
        <span className="font-medium">{label}</span>
        <span className="text-muted">
          {show
            ? t('today.macroProgress', { eaten: fmt1(p.eaten), target: fmt0(p.target) })
            : t('today.macroEaten', { eaten: fmt1(p.eaten) })}
        </span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-2">
        <div
          className={cn(
            'h-full rounded-full',
            p.remaining < 0 && show ? 'bg-danger' : 'bg-primary',
          )}
          style={{ width: `${width}%` }}
        />
      </div>
    </div>
  );
}
