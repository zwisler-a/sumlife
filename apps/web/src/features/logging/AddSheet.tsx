import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import {
  MEALS,
  buildFoodEntry,
  buildQuickAddEntry,
  foodFromEntry,
  formatDateLongDe,
  mealForTime,
  prefillQuantity,
  relogEntry,
  timeOfDay,
  toLocalDate,
  type FoodRecord,
  type InputMethod,
  type LoggableFood,
  type LogEntryRecord,
  type Meal,
} from '@sumlife/shared';
import { t } from '../../i18n';
import { Button, EmptyState, Select, Sheet, cn, useToast } from '../../components/ui';
import { ADD_SHEET_TABS, useAddSheet, type AddSheetTab } from '../../app/AddSheetContext';
import { useDataSession } from '../../data';
import { BarcodeCode, BarcodePanel } from './BarcodePanel';
import { QuantityForm, type QuantitySubmit } from './QuantityForm';
import { QuickAddForm, type QuickAddSubmit } from './QuickAddForm';
import { RecentPanel } from './RecentPanel';
import { SearchPanel } from './SearchPanel';
import {
  aiLoggedMessage,
  loadFood,
  loggedAt,
  parseDateParam,
  useLatestEntries,
  useLogActions,
} from './data';
import { PhotoPanel } from '../photo';
import { TextPanel } from '../text-logging';

/**
 * ARIA tabs keyboard pattern with manual activation (ADR-0057): Arrow keys, Home and End move
 * focus between the tabs; Enter/Space selects the focused tab (native button click). Focus does
 * not select, so arrowing past "Barcode" does not start the camera.
 */
function onTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
  const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]'));
  const current = tabs.indexOf(document.activeElement as HTMLElement);
  if (current < 0) return;
  const last = tabs.length - 1;
  const next =
    event.key === 'ArrowRight'
      ? (current + 1) % tabs.length
      : event.key === 'ArrowLeft'
        ? (current - 1 + tabs.length) % tabs.length
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? last
            : null;
  if (next === null) return;
  event.preventDefault();
  tabs[next]?.focus();
}

/** Add sheet opened by the central + button or a meal's "+" on the Heute view. */
export function AddSheet() {
  const { isOpen, close, request } = useAddSheet();
  const location = useLocation();
  const [params] = useSearchParams();
  // without an explicit date the sheet logs to the day shown on the Heute view
  const date =
    request.date ??
    (location.pathname === '/' ? parseDateParam(params.get('datum')) : toLocalDate());
  return (
    <Sheet open={isOpen} onClose={close} title={t('addSheet.title')}>
      {/* The sheet unmounts its content when closed, so each opening starts fresh. */}
      <AddSheetContent
        initialTab={request.tab ?? 'recent'}
        date={date}
        initialMeal={request.meal}
        initialAiItemId={request.aiItemId}
        onDone={close}
      />
    </Sheet>
  );
}

type Step =
  | { kind: 'tabs' }
  | {
      kind: 'quantity';
      food: LoggableFood;
      /** Set when the food is a real food record (cached locally on save). */
      record: FoodRecord | null;
      method: InputMethod;
      /** The entry this quantity screen started from (Zuletzt → Menge anpassen). */
      from?: LogEntryRecord;
      code?: string;
    }
  | { kind: 'quickAdd' };

function AddSheetContent({
  initialTab,
  date,
  initialMeal,
  initialAiItemId,
  onDone,
}: {
  initialTab: AddSheetTab;
  date: string;
  initialMeal: Meal | undefined;
  initialAiItemId?: string;
  onDone: () => void;
}) {
  const session = useDataSession();
  const toast = useToast();
  const { addEntries } = useLogActions();
  const latest = useLatestEntries();
  const [tab, setTab] = useState<AddSheetTab>(initialTab);
  const [meal, setMeal] = useState<Meal>(() => initialMeal ?? mealForTime(Date.now()));
  const [step, setStep] = useState<Step>({ kind: 'tabs' });
  // Focus management (WCAG 2.4.3, ADR-0068): a step change swaps the sheet's content, which
  // would drop focus to <body> outside the dialog. Coming back via "Zurück" focuses the search
  // field on the Suche tab, otherwise the selected tab; the quantity form focuses its Menge
  // field itself and Quick-Add its first field.
  const returnedToTabs = useRef(false);
  const tablistRef = useRef<HTMLDivElement>(null);
  const tabpanelRef = useRef<HTMLDivElement>(null);
  const quickAddRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (step.kind === 'quickAdd') {
      quickAddRef.current?.querySelector<HTMLElement>('input, select, textarea')?.focus();
      return;
    }
    if (step.kind !== 'tabs' || !returnedToTabs.current) return;
    returnedToTabs.current = false;
    const target =
      (tab === 'search'
        ? tabpanelRef.current?.querySelector<HTMLElement>('input[type="search"]')
        : null) ?? tablistRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    target?.focus();
    // runs on step changes only; `tab` is read at that moment
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.kind]);
  // an AI request (status or review) is open in the Foto/Text tab: it has its own meal picker
  const [aiDetail, setAiDetail] = useState(false);
  const [now] = useState(() => timeOfDay(Date.now()));
  const isToday = date === toLocalDate();

  const finish = useCallback(
    (name: string) => {
      toast.show({ message: t('logging.logged', { name }), variant: 'success', duration: 2500 });
      onDone();
    },
    [toast, onDone],
  );

  const finishAi = useCallback(
    (saved: LogEntryRecord[]) => {
      toast.show({
        message: aiLoggedMessage(saved),
        variant: 'success',
        duration: 2500,
      });
      onDone();
    },
    [toast, onDone],
  );

  const relog = async (entry: LogEntryRecord) => {
    try {
      const draft = relogEntry(entry, { date, meal, logged_at: loggedAt(date, now) });
      await addEntries([draft]);
      finish(entry.name);
    } catch {
      toast.show({ message: t('logging.errorSave'), variant: 'error' });
    }
  };

  const adjust = async (entry: LogEntryRecord) => {
    const record = session ? await loadFood(session, entry.food) : undefined;
    const food =
      record ??
      foodFromEntry(entry, `1 ${t('common.units.piece')}`, `1 ${t('common.units.serving')}`);
    if (!food) {
      setStep({ kind: 'quickAdd' });
      return;
    }
    setStep({
      kind: 'quantity',
      food,
      record: record ?? null,
      method: entry.input_method,
      from: entry,
    });
  };

  const selectFood = (food: FoodRecord, method: InputMethod, code?: string) =>
    setStep({ kind: 'quantity', food, record: food, method, code });

  const submitQuantity = async (
    s: Extract<Step, { kind: 'quantity' }>,
    { choice, meal: m, time }: QuantitySubmit,
  ) => {
    const draft = buildFoodEntry(s.food, choice, {
      date,
      meal: m,
      logged_at: loggedAt(date, time),
      input_method: s.method,
    });
    if (s.from && !s.record) {
      // derived from an entry: keep its name and recipe link
      draft.name = s.from.name;
      draft.recipe = s.from.recipe;
    }
    await addEntries([draft], s.record);
    finish(draft.name);
  };

  const submitQuickAdd = async ({ input, name, meal: m, time }: QuickAddSubmit) => {
    const draft = buildQuickAddEntry(input, {
      date,
      meal: m,
      logged_at: loggedAt(date, time),
      name,
    });
    await addEntries([draft]);
    finish(name);
  };

  const back = (
    <Button
      variant="ghost"
      onClick={() => {
        returnedToTabs.current = true;
        setStep({ kind: 'tabs' });
      }}
    >
      {t('logging.quantity.back')}
    </Button>
  );
  const dateLine = !isToday && (
    <p className="text-sm text-muted">{t('logging.forDate', { date: formatDateLongDe(date) })}</p>
  );

  if (step.kind === 'quantity') {
    const last = latest?.find((e) => e.food !== '' && e.food === step.food.id);
    const initial = step.from
      ? prefillQuantity(step.food, step.from)
      : prefillQuantity(step.food, last);
    return (
      <QuantityForm
        food={step.food}
        initial={initial}
        meal={meal}
        time={now}
        submitLabel={t('logging.quantity.submit')}
        onSubmit={(v) => submitQuantity(step, v)}
        secondary={back}
        autoFocusAmount
        header={
          <>
            {dateLine}
            {step.code && <BarcodeCode code={step.code} />}
          </>
        }
      />
    );
  }

  if (step.kind === 'quickAdd') {
    return (
      <div ref={quickAddRef} className="flex flex-col gap-3">
        <h3 className="text-lg font-semibold">{t('logging.quickAdd.title')}</h3>
        {dateLine}
        <QuickAddForm meal={meal} time={now} onSubmit={submitQuickAdd} secondary={back} />
      </div>
    );
  }

  return (
    <>
      {!aiDetail && (
        <div className="mb-3 flex items-end gap-3">
          <div className="flex-1">
            <Select<Meal>
              label={t('logging.mealLabel')}
              value={meal}
              options={MEALS.map((m) => ({ value: m, label: t(`common.meals.${m}`) }))}
              onChange={setMeal}
            />
          </div>
        </div>
      )}
      {dateLine && <div className="mb-3">{dateLine}</div>}
      <div
        ref={tablistRef}
        role="tablist"
        aria-label={t('addSheet.tabsLabel')}
        // wraps instead of scrolling sideways, so no chip is hidden off-screen (ADR-0057)
        className="mb-4 flex flex-wrap gap-1"
        onKeyDown={onTabKeyDown}
      >
        {ADD_SHEET_TABS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`add-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`add-panel-${id}`}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
            className={cn(
              'min-h-tap flex-auto rounded-full px-3 text-sm font-medium',
              tab === id ? 'bg-primary text-primary-fg' : 'bg-surface-2 text-fg',
            )}
          >
            {t(`addSheet.tabs.${id}`)}
          </button>
        ))}
      </div>
      <div
        ref={tabpanelRef}
        role="tabpanel"
        id={`add-panel-${tab}`}
        aria-labelledby={`add-tab-${tab}`}
      >
        {tab === 'recent' ? (
          <RecentPanel
            entries={latest}
            onRelog={(e) => void relog(e)}
            onAdjust={(e) => void adjust(e)}
            onQuickAdd={() => setStep({ kind: 'quickAdd' })}
          />
        ) : tab === 'search' ? (
          <SearchPanel latest={latest} onSelect={(f) => selectFood(f, 'search')} />
        ) : tab === 'barcode' ? (
          <BarcodePanel
            onFound={(food, code) => selectFood(food, 'barcode', code)}
            onQuickAdd={() => setStep({ kind: 'quickAdd' })}
          />
        ) : tab === 'photo' ? (
          <PhotoPanel
            date={date}
            meal={meal}
            initialItemId={initialTab === 'photo' ? initialAiItemId : undefined}
            onLogged={finishAi}
            onClose={onDone}
            onDetailChange={setAiDetail}
          />
        ) : tab === 'text' ? (
          <TextPanel
            date={date}
            meal={meal}
            initialItemId={initialTab === 'text' ? initialAiItemId : undefined}
            onLogged={finishAi}
            onClose={onDone}
            onDetailChange={setAiDetail}
          />
        ) : (
          <EmptyState title={t(`addSheet.tabs.${tab}`)} description={t('addSheet.placeholder')} />
        )}
      </div>
    </>
  );
}
