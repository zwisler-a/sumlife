import { useEffect, useMemo, useRef, useState } from 'react';
import {
  MEALS,
  defaultQuantity,
  foodDisplayName,
  formatDateLongDe,
  isLowConfidence,
  nutrientsForQuantity,
  reviewItemNutrients,
  reviewTotals,
  timeOfDay,
  toLocalDate,
  validateReviewItems,
  type AiConfidence,
  type AiReviewItem,
  type FoodRecord,
  type LogEntryRecord,
  type Meal,
} from '@sumlife/shared';
import { Button, Card, Input, NumberField, Select, cn } from '../../components/ui';
import { useDataSession } from '../../data';
import { formatNumber, t } from '../../i18n';
import { loggedAt, useLatestEntries } from '../logging/data';
import { formatKcal } from '../logging/format';
import { SearchPanel } from '../logging/SearchPanel';
import { useNumbersVisible } from '../numbers/useNumbersVisible';
import { confirmReview, type ConfirmContext } from './confirm';

const CONFIDENCE_CLASS: Record<AiConfidence, string> = {
  high: 'bg-primary-soft text-fg',
  medium: 'bg-surface-2 text-fg',
  low: 'bg-warning text-bg',
};

export function ConfidenceBadge({ level }: { level: AiConfidence }) {
  return (
    <span
      data-testid="confidence-badge"
      data-level={level}
      className={cn('rounded-full px-2 py-0.5 text-xs font-medium', CONFIDENCE_CLASS[level])}
    >
      <span className="sr-only">
        {t('aiLogging.confidence.label', { level: t(`aiLogging.confidence.${level}`) })}
      </span>
      <span aria-hidden="true">{t(`aiLogging.confidence.${level}`)}</span>
    </span>
  );
}

function ImagePreview({ image }: { image: Blob }) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (typeof URL.createObjectURL !== 'function' || !ref.current) return;
    const u = URL.createObjectURL(image);
    ref.current.src = u;
    return () => URL.revokeObjectURL(u);
  }, [image]);
  return (
    <img
      ref={ref}
      alt={t('aiLogging.photo.preview')}
      className="max-h-40 w-full rounded-xl object-cover"
    />
  );
}

/** Review row for a food picked via search (amount: its default quantity in g/ml). */
function rowFromFood(food: FoodRecord, key: string): AiReviewItem {
  const def = defaultQuantity(food);
  let grams = 100;
  try {
    grams = Math.round(nutrientsForQuantity(food, def).grams) || 100;
  } catch {
    // keep 100 g
  }
  return {
    key,
    name: foodDisplayName(food),
    grams,
    confidence: null,
    nutrients_per_100: food.nutrients_per_100,
    matched_food_id: food.id,
    base_unit: food.base_unit,
  };
}

export type AiReviewProps = {
  initialItems: AiReviewItem[];
  notes?: string;
  image?: Blob;
  date: string;
  meal: Meal;
  inputMethod: ConfirmContext['input_method'];
  onConfirmed: (saved: LogEntryRecord[]) => void;
  onDiscard: () => void;
};

/**
 * Review list for AI results (LOG-9/LOG-10): edit names and amounts, remove or add items, see
 * confidence (low highlighted) and totals, then confirm to log everything at once.
 */
export function AiReview({
  initialItems,
  notes,
  image,
  date,
  meal: initialMeal,
  inputMethod,
  onConfirmed,
  onDiscard,
}: AiReviewProps) {
  const session = useDataSession();
  const latest = useLatestEntries();
  const [items, setItems] = useState<AiReviewItem[]>(initialItems);
  const [meal, setMeal] = useState<Meal>(initialMeal);
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<Map<string, FoodRecord>>(() => new Map());
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [nextKey, setNextKey] = useState(0);

  const totals = useMemo(() => reviewTotals(items), [items]);
  // NUT-8 "Keine Zahlen": no kcal/macros on the review (ADR-0028, ADR-0066)
  const numbers = useNumbersVisible();
  const issues = useMemo(() => validateReviewItems(items), [items]);
  const issueFor = (key: string, issue: 'name' | 'grams') =>
    showErrors && issues.some((i) => i.key === key && i.issue === issue);
  const hasLow = items.some(isLowConfidence);

  const patch = (key: string, change: Partial<AiReviewItem>) =>
    setItems((rows) => rows.map((r) => (r.key === key ? { ...r, ...change } : r)));

  const addFood = (food: FoodRecord) => {
    setItems((rows) => [...rows, rowFromFood(food, `user-${nextKey}`)]);
    setNextKey((k) => k + 1);
    setPicked((m) => new Map(m).set(food.id, food));
    setAdding(false);
  };

  const confirm = async () => {
    if (issues.length > 0) {
      setShowErrors(true);
      return;
    }
    if (!session) return;
    setSaving(true);
    setSaveError(false);
    try {
      const time = timeOfDay(Date.now());
      const saved = await confirmReview(
        session,
        items,
        { date, meal, logged_at: loggedAt(date, time), input_method: inputMethod },
        picked,
      );
      onConfirmed(saved);
    } catch {
      setSaveError(true);
      setSaving(false);
    }
  };

  if (adding) {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-lg font-semibold">{t('aiLogging.review.addTitle')}</h3>
          <Button variant="ghost" onClick={() => setAdding(false)}>
            {t('aiLogging.review.addCancel')}
          </Button>
        </div>
        <SearchPanel latest={latest} onSelect={addFood} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="ai-review">
      <div>
        <h3 className="text-lg font-semibold">{t('aiLogging.review.title')}</h3>
        <p className="text-sm text-muted">{t('aiLogging.review.hint')}</p>
        {date !== toLocalDate() && (
          <p className="text-sm text-muted">
            {t('aiLogging.review.forDate', { date: formatDateLongDe(date) })}
          </p>
        )}
      </div>
      {image && <ImagePreview image={image} />}
      {notes && (
        <p className="rounded-xl bg-surface-2 p-3 text-sm">
          <span className="font-medium">{t('aiLogging.review.notes')}: </span>
          {notes}
        </p>
      )}
      {hasLow && (
        <p className="text-sm font-medium text-warning">{t('aiLogging.review.lowHint')}</p>
      )}
      {items.length === 0 && <p className="text-sm text-muted">{t('aiLogging.review.empty')}</p>}
      <ul className="flex flex-col gap-2" aria-label={t('aiLogging.review.title')}>
        {items.map((item, index) => {
          const low = isLowConfidence(item);
          const kcal = reviewItemNutrients(item).kcal;
          const label = item.name.trim() || String(index + 1);
          return (
            <li key={item.key}>
              <Card
                as="div"
                data-testid="ai-review-item"
                data-low={low || undefined}
                className={cn('flex flex-col gap-2 p-3', low && 'border-2 border-warning')}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {item.confidence ? (
                    <ConfidenceBadge level={item.confidence} />
                  ) : (
                    <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs">
                      {t('aiLogging.review.matched')}
                    </span>
                  )}
                  {numbers && (
                    <span className="ml-auto text-sm font-medium" data-testid="ai-review-kcal">
                      {formatKcal(kcal)}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-[1fr_7rem_auto] items-end gap-2">
                  <Input
                    label={t('aiLogging.review.name')}
                    aria-label={t('aiLogging.review.nameOf', { n: index + 1 })}
                    value={item.name}
                    onChange={(e) =>
                      patch(item.key, {
                        name: e.target.value,
                        // a renamed AI item no longer is the matched food: it gets its own AI food
                        ...(item.confidence ? { matched_food_id: undefined } : {}),
                      })
                    }
                    error={issueFor(item.key, 'name') ? t('aiLogging.review.errorName') : undefined}
                  />
                  <NumberField
                    label={t('aiLogging.review.amount')}
                    aria-label={t('aiLogging.review.amountOf', { name: label })}
                    value={item.grams}
                    unit={t(`common.units.${item.base_unit}`)}
                    min={0}
                    max={5000}
                    decimals={1}
                    onChange={(grams) => patch(item.key, { grams })}
                    error={
                      issueFor(item.key, 'grams') ? t('aiLogging.review.errorGrams') : undefined
                    }
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('aiLogging.review.remove', { name: label })}
                    onClick={() => setItems((rows) => rows.filter((r) => r.key !== item.key))}
                  >
                    <span aria-hidden="true">✕</span>
                  </Button>
                </div>
                {numbers && (
                  <p className="text-xs text-muted" data-testid="ai-review-kcal-per-100">
                    {t('aiLogging.review.kcalPer100', {
                      kcal: Math.round(item.nutrients_per_100.kcal),
                    })}
                  </p>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
      <Button variant="secondary" onClick={() => setAdding(true)} className="self-start">
        {t('aiLogging.review.add')}
      </Button>
      {numbers && (
        <p className="text-base font-semibold" data-testid="ai-review-total">
          {t('aiLogging.review.total')}: {formatKcal(totals.kcal)} ·{' '}
          {formatNumber(totals.protein_g, { maximumFractionDigits: 1 })} g{' '}
          {t('aiLogging.review.protein')}
        </p>
      )}
      <Select<Meal>
        label={t('logging.mealLabel')}
        value={meal}
        options={MEALS.map((m) => ({ value: m, label: t(`common.meals.${m}`) }))}
        onChange={setMeal}
      />
      {showErrors && issues.some((i) => i.issue === 'empty') && (
        <p role="alert" className="text-sm text-danger">
          {t('aiLogging.review.errorEmpty')}
        </p>
      )}
      {saveError && (
        <p role="alert" className="text-sm text-danger">
          {t('aiLogging.review.errorSave')}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void confirm()} loading={saving}>
          {items.length > 1
            ? t('aiLogging.review.confirmCount', { count: items.length })
            : t('aiLogging.review.confirm')}
        </Button>
        <Button variant="secondary" onClick={onDiscard} disabled={saving}>
          {t('aiLogging.review.discard')}
        </Button>
      </div>
    </div>
  );
}
