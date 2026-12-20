import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  addDays,
  chronologicalEntries,
  dayQuality,
  daySummary,
  formatDateLongDe,
  groupEntries,
  isLocalDate,
  timeOfDay,
  toLocalDate,
  type EntryGroup,
  type LogEntryRecord,
} from '@sumlife/shared';
import { Button, Card, Spinner, cn } from '../../components/ui';
import { t } from '../../i18n';
import { useAddSheet } from '../../app/AddSheetContext';
import { CopyDialog, type CopyRequest } from '../logging/CopyDialog';
import { EditEntrySheet } from '../logging/EditEntrySheet';
import { parseDateParam, useDayEntries, useTargetForDate } from '../logging/data';
import { formatAmount, formatKcal } from '../logging/format';
import { DaySummaryCard } from './DaySummaryCard';
import { useNumbersVisible } from '../numbers/useNumbersVisible';
import { QualityFeedback } from '../numbers/QualityFeedback';
import { DayMicros } from '../micros/DayMicros';
import { useActivityAdjustedTarget } from '../activity/data';
import { ActivityBonusNote, ActivityCard } from '../activity/ActivityCard';
import { DayTypeToggle } from '../training-days/DayTypeToggle';
import { SaveTemplateDialog } from '../templates/SaveTemplateDialog';

/**
 * Heute view (NUT-3, LOG-4): date switcher, remaining kcal + macros and one chronological list
 * of the day's entries (no meal categories, ADR-0070). A selection mode copies selected entries
 * to another date or saves them as a Vorlage.
 */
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
  const list = useMemo(() => chronologicalEntries(entries ?? []), [entries]);
  const numbers = useNumbersVisible();
  // tips are shown in both modes; with numbers they sit below the entries (ADR-0073)
  const quality = useMemo(() => dayQuality(entries ?? [], target), [entries, target]);
  const [editing, setEditing] = useState<LogEntryRecord | null>(null);
  const [copy, setCopy] = useState<CopyRequest | null>(null);
  const [template, setTemplate] = useState<LogEntryRecord[] | null>(null);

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
          activeKcal={adjusted.activity?.day?.active_kcal ?? 0}
          bonus={adjusted.bonus}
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
        <EntryList
          // a new day starts without a selection
          key={date}
          date={date}
          entries={list}
          numbers={numbers}
          onEdit={setEditing}
          onCopy={(selected) => setCopy({ fromDate: date, entries: selected, selection: true })}
          onSaveTemplate={setTemplate}
        />
      )}
      {numbers && list.length > 0 && (
        <QualityFeedback title={t('today.tipsTitle')} items={quality} testId="day-tips" />
      )}
      <ActivityCard activity={adjusted.activity} numbers={numbers} />
      {numbers && <DayMicros totals={summary.totals} fibreTarget={target?.fibre_g} />}
      {list.length > 0 && (
        <Button
          variant="secondary"
          className="self-start"
          onClick={() => setCopy({ fromDate: date, entries: list })}
        >
          {t('today.copyDay')}
        </Button>
      )}
      <EditEntrySheet entry={editing} onClose={() => setEditing(null)} />
      <CopyDialog request={copy} onClose={() => setCopy(null)} />
      <SaveTemplateDialog
        open={template !== null}
        entries={template ?? []}
        onClose={() => setTemplate(null)}
      />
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

function EntryList({
  date,
  entries,
  numbers,
  onEdit,
  onCopy,
  onSaveTemplate,
}: {
  date: string;
  entries: LogEntryRecord[];
  numbers: boolean;
  onEdit: (entry: LogEntryRecord) => void;
  onCopy: (selected: LogEntryRecord[]) => void;
  onSaveTemplate: (selected: LogEntryRecord[]) => void;
}) {
  const { open } = useAddSheet();
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  // entries deleted meanwhile (e.g. on another device) drop out of the selection
  const selected = entries.filter((e) => selectedIds.has(e.id));
  const allSelected = entries.length > 0 && selected.length === entries.length;

  // one row per logging action (ADR-0075)
  const groups = useMemo(() => groupEntries(entries), [entries]);
  /** Toggles entries; several ids (a group) are all selected unless all already are. */
  const toggle = (ids: readonly string[]) =>
    setSelectedIds((current) => {
      const next = new Set(current);
      const allOn = ids.every((id) => next.has(id));
      for (const id of ids) {
        if (allOn) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  const stopSelecting = () => {
    setSelecting(false);
    setSelectedIds(new Set());
  };

  return (
    <Card
      aria-label={t('today.entriesTitle')}
      data-testid="day-entries"
      title={t('today.entriesTitle')}
      actions={
        <div className="flex flex-wrap items-center gap-1">
          {numbers && groups.length > 0 && (
            // the count is extra information: only where there is room for it
            <span className="hidden text-sm text-muted sm:inline" data-testid="day-entries-count">
              {groups.length === 1
                ? t('today.entriesCountOne')
                : t('today.entriesCount', { count: groups.length })}
            </span>
          )}
          {entries.length > 0 && (
            <Button
              variant="ghost"
              aria-pressed={selecting}
              onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
            >
              {selecting ? t('today.select.done') : t('today.select.start')}
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('today.add')}
            onClick={() => open({ date })}
          >
            <span aria-hidden="true" className="text-2xl leading-none">
              +
            </span>
          </Button>
        </div>
      }
    >
      {entries.length === 0 ? (
        <p className="text-sm text-muted">{t('today.empty')}</p>
      ) : (
        <ul className="-mx-2 divide-y divide-border">
          {groups.map((group) =>
            group.entries.length === 1 ? (
              <EntryRow
                key={group.key}
                entry={group.entries[0]!}
                numbers={numbers}
                selecting={selecting}
                checked={selectedIds.has(group.key)}
                onToggle={() => toggle([group.key])}
                onEdit={onEdit}
              />
            ) : (
              <GroupRow
                key={group.key}
                group={group}
                numbers={numbers}
                selecting={selecting}
                selectedIds={selectedIds}
                onToggle={toggle}
                onEdit={onEdit}
              />
            ),
          )}
        </ul>
      )}
      {selecting && entries.length > 0 && (
        <div
          role="toolbar"
          aria-label={t('today.select.toolbar')}
          className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3"
        >
          <span className="text-sm text-muted" aria-live="polite" data-testid="selection-count">
            {t('today.select.count', { count: selected.length })}
          </span>
          <Button
            variant="ghost"
            onClick={() =>
              setSelectedIds(allSelected ? new Set() : new Set(entries.map((e) => e.id)))
            }
          >
            {allSelected ? t('today.select.none') : t('today.select.all')}
          </Button>
          <Button
            variant="secondary"
            disabled={selected.length === 0}
            onClick={() => {
              onCopy(selected);
              stopSelecting();
            }}
          >
            {t('today.select.copy')}
          </Button>
          <Button
            variant="secondary"
            disabled={selected.length === 0}
            onClick={() => {
              onSaveTemplate(selected);
              stopSelecting();
            }}
          >
            {t('today.select.saveTemplate')}
          </Button>
        </div>
      )}
    </Card>
  );
}

/** One entry: time, name (opens the edit sheet), amount and kcal. Nested rows omit the time. */
function EntryRow({
  entry,
  numbers,
  selecting,
  checked,
  onToggle,
  onEdit,
  nested = false,
}: {
  entry: LogEntryRecord;
  numbers: boolean;
  selecting: boolean;
  checked: boolean;
  onToggle: () => void;
  onEdit: (entry: LogEntryRecord) => void;
  nested?: boolean;
}) {
  const time = timeOfDay(entry.logged_at);
  return (
    <li
      data-testid="day-entry"
      className={cn(
        'relative flex min-h-tap items-center justify-between gap-3 rounded-lg px-2 py-2 hover:bg-surface-2',
        checked && 'bg-primary-soft',
      )}
    >
      {selecting && (
        <input
          id={`select-${entry.id}`}
          type="checkbox"
          className="relative z-10 size-5 shrink-0 accent-primary"
          checked={checked}
          onChange={onToggle}
          aria-label={t('today.select.entry', { name: entry.name, time })}
        />
      )}
      {nested ? (
        <span className="w-12 shrink-0" aria-hidden="true" />
      ) : (
        <time
          dateTime={time}
          className="w-12 shrink-0 text-sm tabular-nums text-muted"
          data-testid="day-entry-time"
        >
          {time}
        </time>
      )}
      <span className="min-w-0 flex-1">
        {selecting ? (
          // the label covers the row, so tapping anywhere toggles the checkbox
          <label
            htmlFor={`select-${entry.id}`}
            className="stretched block max-w-full cursor-pointer break-words line-clamp-2"
          >
            {entry.name}
          </label>
        ) : (
          <button
            type="button"
            onClick={() => onEdit(entry)}
            aria-label={t('today.editEntry', { name: entry.name })}
            className="stretched block max-w-full break-words line-clamp-2 rounded-lg text-left"
          >
            {entry.name}
          </button>
        )}
        {entry.input_method !== 'quick_add' && (
          <span className="block text-sm text-muted">
            {formatAmount(entry.quantity, entry.unit)}
          </span>
        )}
      </span>
      {numbers && (
        <span
          className={cn('shrink-0 text-sm tabular-nums', nested ? 'text-muted' : 'font-medium')}
        >
          {formatKcal(entry.nutrients.kcal)}
        </span>
      )}
      {/* lines up with the expand arrow of group rows */}
      <span aria-hidden="true" className="w-3 shrink-0" />
    </li>
  );
}

/**
 * Several entries from one logging action (a photo, a text, a Vorlage, a copy): one row with
 * the names, the count and the total kcal; tapping it shows the single entries (ADR-0075).
 */
function GroupRow({
  group,
  numbers,
  selecting,
  selectedIds,
  onToggle,
  onEdit,
}: {
  group: EntryGroup<LogEntryRecord>;
  numbers: boolean;
  selecting: boolean;
  selectedIds: ReadonlySet<string>;
  onToggle: (ids: readonly string[]) => void;
  onEdit: (entry: LogEntryRecord) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const time = timeOfDay(group.logged_at);
  const ids = group.entries.map((e) => e.id);
  const selectedCount = ids.filter((id) => selectedIds.has(id)).length;
  const all = selectedCount === ids.length;
  const names = group.entries.map((e) => e.name).join(', ');
  const panelId = `group-${group.key}`;
  return (
    <li data-testid="day-group" data-count={group.entries.length}>
      <div
        className={cn(
          'relative flex min-h-tap items-center justify-between gap-3 rounded-lg px-2 py-2 hover:bg-surface-2',
          all && 'bg-primary-soft',
        )}
      >
        {selecting && (
          <input
            type="checkbox"
            className="relative z-10 size-5 shrink-0 accent-primary"
            checked={all}
            ref={(el) => {
              if (el) el.indeterminate = selectedCount > 0 && !all;
            }}
            onChange={() => onToggle(ids)}
            aria-label={t('today.select.entry', { name: names, time })}
          />
        )}
        <time
          dateTime={time}
          className="w-12 shrink-0 text-sm tabular-nums text-muted"
          data-testid="day-entry-time"
        >
          {time}
        </time>
        <span className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={panelId}
            onClick={() => setExpanded((v) => !v)}
            className="stretched block max-w-full rounded-lg text-left"
          >
            <span className="line-clamp-2 break-words">{names}</span>
          </button>
          <span className="block text-sm text-muted">
            {t('today.group.summary', {
              method: t(`today.group.methods.${group.input_method}`),
              count: group.entries.length,
            })}
          </span>
        </span>
        {numbers && (
          <span className="shrink-0 text-sm font-medium tabular-nums" data-testid="day-group-kcal">
            {formatKcal(group.totals.kcal)}
          </span>
        )}
        <span
          aria-hidden="true"
          className={cn(
            'w-3 shrink-0 text-center text-lg leading-none text-muted transition-transform',
            expanded && 'rotate-90',
          )}
        >
          ›
        </span>
      </div>
      {expanded && (
        <ul id={panelId} className="ml-4 border-l-2 border-border pl-1">
          {group.entries.map((entry) => (
            <EntryRow
              key={entry.id}
              entry={entry}
              numbers={numbers}
              selecting={selecting}
              checked={selectedIds.has(entry.id)}
              onToggle={() => onToggle([entry.id])}
              onEdit={onEdit}
              nested
            />
          ))}
        </ul>
      )}
    </li>
  );
}
