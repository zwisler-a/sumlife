import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  MEALS,
  availableUnits,
  nutrientsForQuantity,
  type LoggableFood,
  type Meal,
  type QuantityChoice,
  type Unit,
} from '@sumlife/shared';
import { Button, Input, NumberField, Select } from '../../components/ui';
import { formatNumber, t } from '../../i18n';
import { useNumbersVisible } from '../numbers/useNumbersVisible';
import { useDietPrefs } from '../flags/useDietPrefs';
import { ConflictWarning, FoodFlagChips } from '../flags/FoodFlags';

export type QuantitySubmit = { choice: QuantityChoice; meal: Meal; time: string };

export type QuantityFormProps = {
  food: LoggableFood;
  initial: QuantityChoice;
  meal: Meal;
  time: string;
  submitLabel: string;
  onSubmit: (value: QuantitySubmit) => void | Promise<void>;
  /** Extra buttons next to the submit button (e.g. Zurück, Löschen). */
  secondary?: ReactNode;
  /** Content above the form (e.g. the scanned barcode). */
  header?: ReactNode;
  /**
   * Focus (and select) the Menge field on mount. Set when the form replaces another panel inside
   * an open dialog, so focus does not fall to <body> (WCAG 2.4.3, ADR-0068).
   */
  autoFocusAmount?: boolean;
};

const fmt1 = (v: number) => formatNumber(v, { maximumFractionDigits: 1 });

function safePreview(food: LoggableFood, choice: QuantityChoice) {
  try {
    return nutrientsForQuantity(food, choice);
  } catch {
    return null;
  }
}

/** Quantity screen (LOG-3/LOG-4): amount + unit/serving, live nutrient preview, meal and time. */
export function QuantityForm({
  food,
  initial,
  meal: initialMeal,
  time: initialTime,
  submitLabel,
  onSubmit,
  secondary,
  header,
  autoFocusAmount = false,
}: QuantityFormProps) {
  const amountRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!autoFocusAmount) return;
    const input = amountRef.current;
    input?.focus();
    // typing replaces the prefilled amount right away
    input?.select();
  }, [autoFocusAmount]);
  const [quantity, setQuantity] = useState<number | null>(initial.quantity);
  const [unit, setUnit] = useState<Unit>(initial.unit);
  const [servingLabel, setServingLabel] = useState(
    initial.servingLabel ?? food.servings?.[0]?.label ?? '',
  );
  const [meal, setMeal] = useState<Meal>(initialMeal);
  const [time, setTime] = useState(initialTime);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const numbers = useNumbersVisible();
  const prefs = useDietPrefs();

  const units = useMemo(
    () => availableUnits({ base_unit: food.base_unit, servings: food.servings }),
    [food],
  );
  const choice: QuantityChoice | null =
    quantity !== null && quantity > 0
      ? { quantity, unit, servingLabel: unit === 'serving' ? servingLabel : undefined }
      : null;
  const preview = choice ? safePreview(food, choice) : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!choice || !preview) {
      setError(t('logging.quantity.invalid'));
      return;
    }
    setBusy(true);
    try {
      await onSubmit({ choice, meal, time });
    } catch {
      setError(t('logging.errorSave'));
      setBusy(false);
    }
  };

  const servings = food.servings ?? [];
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" aria-label={food.name_de}>
      {header}
      <div>
        <h3 className="text-lg font-semibold">{food.name_de}</h3>
        {food.brand && <p className="text-sm text-muted">{food.brand}</p>}
        {numbers && (
          <p className="text-sm text-muted">
            {t('logging.search.per100', {
              kcal: Math.round(food.nutrients_per_100.kcal),
              unit: food.base_unit,
            })}
          </p>
        )}
        <FoodFlagChips food={food} />
      </div>
      <ConflictWarning food={food} prefs={prefs} />
      <div className="grid grid-cols-2 gap-3">
        <NumberField
          ref={amountRef}
          label={t('logging.quantity.amount')}
          value={quantity}
          onChange={(v) => {
            setQuantity(v);
            setError(undefined);
          }}
          min={0}
          max={100000}
          decimals={2}
          error={error}
        />
        <Select<Unit>
          label={t('logging.quantity.unit')}
          value={unit}
          options={units.map((u) => ({ value: u, label: t(`logging.units.${u}`) }))}
          onChange={(u) => {
            // keep the amount meaningful: 1 piece/serving, or the current amount in g/ml
            const grams = preview ? Math.round(preview.grams) : 0;
            setQuantity(u === 'piece' || u === 'serving' ? 1 : grams > 0 ? grams : 100);
            setUnit(u);
            setError(undefined);
          }}
        />
      </div>
      {unit === 'serving' && servings.length > 1 && (
        <Select
          label={t('logging.quantity.serving')}
          value={servingLabel}
          options={servings.map((s) => ({
            value: s.label,
            label: `${s.label} (${fmt1(s.grams)} ${food.base_unit})`,
          }))}
          onChange={setServingLabel}
        />
      )}
      <section
        aria-label={t('logging.quantity.preview')}
        aria-live="polite"
        className="rounded-xl bg-surface-2 p-3"
        data-testid="quantity-preview"
      >
        {preview ? (
          <>
            {numbers && (
              <>
                <p className="text-2xl font-bold">
                  {t('logging.quantity.previewKcal', {
                    kcal: Math.round(preview.nutrients.kcal),
                  })}
                </p>
                <p className="text-sm text-muted">
                  {t('logging.quantity.previewMacros', {
                    protein: fmt1(preview.nutrients.protein_g),
                    carbs: fmt1(preview.nutrients.carbs_g),
                    fat: fmt1(preview.nutrients.fat_g),
                  })}
                </p>
              </>
            )}
            {(unit !== food.base_unit || !numbers) && (
              <p className="text-sm text-muted">
                {t('logging.quantity.grams', { grams: fmt1(preview.grams), unit: food.base_unit })}
              </p>
            )}
          </>
        ) : (
          <p className="text-muted">{t('logging.quantity.invalid')}</p>
        )}
      </section>
      <div className="grid grid-cols-2 gap-3">
        <Select<Meal>
          label={t('logging.mealLabel')}
          value={meal}
          options={MEALS.map((m) => ({ value: m, label: t(`common.meals.${m}`) }))}
          onChange={setMeal}
        />
        <Input
          label={t('logging.quantity.time')}
          type="time"
          value={time}
          required
          onChange={(e) => setTime(e.target.value || initialTime)}
        />
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {secondary}
        <Button type="submit" loading={busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
