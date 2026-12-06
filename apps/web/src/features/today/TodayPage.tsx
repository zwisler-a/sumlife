import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  addDays,
  dayQuality,
  daySummary,
  formatDateLongDe,
  groupByMeal,
  isLocalDate,
  toLocalDate,
  type LogEntryRecord,
  type MealGroup,
} from '@sumlife/shared';
import { Button, Card, Spinner } from '../../components/ui';
import { t } from '../../i18n';
import { useAddSheet } from '../../app/AddSheetContext';
import { CopyDialog, type CopyRequest } from '../logging/CopyDialog';
import { EditEntrySheet } from '../logging/EditEntrySheet';
import { parseDateParam, useDayEntries, useTargetForDate } from '../logging/data';
import { formatAmount, formatKcal } from '../logging/format';
import { DaySummaryCard } from './DaySummaryCard';
import { useNumbersVisible } from '../numbers/useNumbersVisible';
import { QualityFeedback } from '../numbers/QualityFeedback';
import { WaterCard } from '../water/WaterCard';
import { DayMicros } from '../micros/DayMicros';
import { useActivityAdjustedTarget } from '../activity/data';
import { ActivityBonusNote, ActivityCard } from '../activity/ActivityCard';
import { DayTypeToggle } from '../training-days/DayTypeToggle';
import { SaveMealTemplateButton } from '../recipes/SaveMealTemplateDialog';

/** Heute view (NUT-3): date switcher, remaining kcal + macros, four meals with entries. */
export default function TodayPage() {
  const [params, setParams] = useSearchParams();
  const date = parseDateParam(params.get('datum'));
  const today = toLocalDate();
  const entries = useDayEntries(date);
  const baseTarget = useTargetForDate(date);
  // T15 (INT-4): the target raised by active kcal per profiles.activity_adjust
  const adjusted = useActivityAdjustedTarget(date, baseTarget);
  const target = adjusted.target;
  const summary = useMemo(() => daySummary(entries ?? [], target), [entries, target]);
  const groups = useMemo(() => groupByMeal(entries ?? []), [entries]);
  const numbers = useNumbersVisible();
  const quality = useMemo(
    () => (numbers ? [] : dayQuality(entries ?? [], target)),
    [numbers, entries, target],
  );
  const [editing, setEditing] = useState<LogEntryRecord | null>(null);
  const [copy, setCopy] = useState<CopyRequest | null>(null);

  const goTo = (next: string) => {
    if (next === today) setParams({}, { replace: true });
    else setParams({ datum: next }, { replace: true });
  };

  return (
    <div className="flex flex-col gap-4">
      <DateSwitcher date={date} today={today} onChange={goTo} />
      <DayTypeToggle date={date} />
      {numbers ? (
        <DaySummaryCard
          summary={summary}
          hasTarget={target !== undefined}
          note={
            adjusted.bonus > 0 && (
              <ActivityBonusNote bonus={adjusted.bonus} adjust={adjusted.adjust} />
            )
          }
        />
      ) : (
        <QualityFeedback title={t('quality.dayTitle')} items={quality} testId="day-quality" />
      )}
      {entries === undefined ? (
        <Spinner />
      ) : (
        groups.map((group) => (
          <MealSection
            key={group.meal}
            date={date}
            group={group}
            numbers={numbers}
            onEdit={setEditing}
            onCopy={() => setCopy({ fromDate: date, entries: group.entries, meal: group.meal })}
          />
        ))
      )}
      <ActivityCard activity={adjusted.activity} numbers={numbers} />
      <WaterCard date={date} />
      {numbers && <DayMicros totals={summary.totals} fibreTarget={target?.fibre_g} />}
      {entries && entries.length > 0 && (
        <Button
          variant="secondary"
          className="self-start"
          onClick={() => setCopy({ fromDate: date, entries })}
        >
          {t('today.copyDay')}
        </Button>
      )}
      <EditEntrySheet entry={editing} onClose={() => setEditing(null)} />
      <CopyDialog request={copy} onClose={() => setCopy(null)} />
    </div>
  );
}

function relativeLabel(date: string, today: string): string {
  if (date === today) return t('today.relative.today');
  if (date === addDays(today, -1)) return t('today.relative.yesterday');
  if (date === addDays(today, 1)) return t('today.relative.tomorrow');
  return formatDateLongDe(date);
}

function DateSwitcher({
  date,
  today,
  onChange,
}: {
  date: string;
  today: string;
  onChange: (date: string) => void;
}) {
  const label = relativeLabel(date, today);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="ghost"
        size="icon"
        aria-label={t('today.previousDay')}
        onClick={() => onChange(addDays(date, -1))}
      >
        <span aria-hidden="true">‹</span>
      </Button>
      <div className="flex min-w-0 flex-1 flex-col items-center text-center">
        <h1 className="text-xl font-bold" data-testid="today-date">
          {label}
        </h1>
        {label !== formatDateLongDe(date) && (
          <p className="text-sm text-muted">{formatDateLongDe(date)}</p>
        )}
      </div>
      <label className="sr-only" htmlFor="today-date-input">
        {t('today.dateLabel')}
      </label>
      <input
        id="today-date-input"
        type="date"
        value={date}
        onChange={(e) => {
          if (isLocalDate(e.target.value)) onChange(e.target.value);
        }}
        className="w-10 min-h-tap cursor-pointer rounded-xl bg-transparent text-transparent [color-scheme:light_dark]"
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label={t('today.nextDay')}
        onClick={() => onChange(addDays(date, 1))}
      >
        <span aria-hidden="true">›</span>
      </Button>
      {date !== today && (
        <Button variant="secondary" onClick={() => onChange(today)}>
          {t('today.backToToday')}
        </Button>
      )}
    </div>
  );
}

function MealSection({
  date,
  group,
  numbers,
  onEdit,
  onCopy,
}: {
  date: string;
  group: MealGroup<LogEntryRecord>;
  numbers: boolean;
  onEdit: (entry: LogEntryRecord) => void;
  onCopy: () => void;
}) {
  const { open } = useAddSheet();
  const mealName = t(`common.meals.${group.meal}`);
  return (
    <Card
      aria-label={mealName}
      data-testid={`meal-${group.meal}`}
      title={mealName}
      actions={
        <div className="flex flex-wrap items-center gap-1">
          {numbers && (
            <span className="text-sm text-muted" data-testid={`meal-${group.meal}-kcal`}>
              {t('today.mealTotal', { kcal: Math.round(group.totals.kcal) })}
            </span>
          )}
          {group.entries.length > 0 && <SaveMealTemplateButton date={date} meal={group.meal} />}
          {group.entries.length > 0 && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('today.copyMeal', { meal: mealName })}
              onClick={onCopy}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <rect x="9" y="9" width="12" height="12" rx="2" />
                <path d="M5 15V5a2 2 0 0 1 2-2h10" />
              </svg>
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('today.addToMeal', { meal: mealName })}
            onClick={() => open({ meal: group.meal, date })}
          >
            <span aria-hidden="true" className="text-2xl leading-none">
              +
            </span>
          </Button>
        </div>
      }
    >
      {group.entries.length === 0 ? (
        <p className="text-sm text-muted">{t('today.emptyMeal')}</p>
      ) : (
        <ul className="-mx-2 divide-y divide-border">
          {group.entries.map((entry) => (
            <li
              key={entry.id}
              className="relative flex min-h-tap items-center justify-between gap-3 rounded-lg px-2 py-2 hover:bg-surface-2"
            >
              <span className="min-w-0">
                <button
                  type="button"
                  onClick={() => onEdit(entry)}
                  aria-label={t('today.editEntry', { name: entry.name })}
                  className="stretched block max-w-full truncate rounded-lg text-left"
                >
                  {entry.name}
                </button>
                {entry.input_method !== 'quick_add' && (
                  <span className="block text-sm text-muted">
                    {formatAmount(entry.quantity, entry.unit)}
                  </span>
                )}
              </span>
              {numbers && (
                <span className="shrink-0 text-sm text-muted">
                  {formatKcal(entry.nutrients.kcal)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
