import { useState, type FormEvent, type ReactNode } from 'react';
import {
  ALLERGEN_KEYS,
  DIET_FLAG_KEYS,
  NUTRIENT_KEYS,
  emptyCustomFoodDraft,
  validateCustomFood,
  type CustomFoodDraft,
  type CustomFoodIssue,
} from '@sumlife/shared';
import { Button, Card, Input, NumberField, Select, Sheet } from '../../components/ui';
import { t } from '../../i18n';
import { BarcodeScanner } from '../barcode';
import { CheckGroup } from '../flags/CheckGroup';
import { isValidBarcodeInput } from './actions';

export type CustomFoodFormProps = {
  initial?: CustomFoodDraft;
  /** Shows a hint that values were read from a label photo. */
  fromLabel?: boolean;
  onSubmit: (draft: CustomFoodDraft) => Promise<void> | void;
  onCancel?: () => void;
  /** Rendered next to the submit button (e.g. delete). */
  extraActions?: ReactNode;
};

const ISSUE_FIELD: Partial<Record<CustomFoodIssue, string>> = {
  name: 'name',
  energy: 'kcal',
  barcode: 'barcode',
};

/**
 * Custom food form (DB-3): values per 100 g/ml as printed on EU labels, optional brand, barcode
 * (typed or scanned) and servings. Used for new foods, editing and label-photo prefill (T11).
 */
export function CustomFoodForm({
  initial,
  fromLabel,
  onSubmit,
  onCancel,
  extraActions,
}: CustomFoodFormProps) {
  const [draft, setDraft] = useState<CustomFoodDraft>(() => initial ?? emptyCustomFoodDraft());
  const [issues, setIssues] = useState<CustomFoodIssue[]>([]);
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);

  const has = (issue: CustomFoodIssue) => issues.includes(issue);
  const err = (issue: CustomFoodIssue) => (has(issue) ? t(`foods.errors.${issue}`) : undefined);
  const unit = draft.base_unit;

  const setNutrient = (key: (typeof NUTRIENT_KEYS)[number], value: number | null) =>
    setDraft((d) => ({ ...d, nutrients: { ...d.nutrients, [key]: value } }));

  const setServing = (index: number, patch: Partial<CustomFoodDraft['servings'][number]>) =>
    setDraft((d) => ({
      ...d,
      servings: d.servings.map((s, i) => (i === index ? { ...s, ...patch } : s)),
    }));

  const toggleFlag = (list: 'allergens' | 'diet_flags', key: string, on: boolean) =>
    setDraft((d) => ({
      ...d,
      [list]: on ? [...d[list].filter((k) => k !== key), key] : d[list].filter((k) => k !== key),
    }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found = validateCustomFood(draft, isValidBarcodeInput);
    setIssues(found);
    if (found.length > 0) {
      const field = found.map((i) => ISSUE_FIELD[i]).find(Boolean);
      if (field) document.getElementById(`food-${field}`)?.focus();
      return;
    }
    setSaving(true);
    try {
      await onSubmit(draft);
    } finally {
      setSaving(false);
    }
  };

  const generalIssues = (['macros', 'subtotal', 'serving_label', 'serving_grams'] as const).filter(
    has,
  );

  return (
    <>
      {/* the scanner sheet stays outside the form: its manual entry is a form of its own */}
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        {fromLabel && (
          <p role="status" className="rounded-xl bg-surface-2 px-3 py-2 text-sm">
            {t('foods.prefilledHint')}
          </p>
        )}
        <Card>
          <div className="flex flex-col gap-3">
            <Input
              id="food-name"
              label={t('foods.name')}
              value={draft.name_de}
              onChange={(e) => setDraft({ ...draft, name_de: e.target.value })}
              error={err('name')}
              autoComplete="off"
              required
            />
            <Input
              id="food-brand"
              label={t('foods.brand')}
              value={draft.brand}
              onChange={(e) => setDraft({ ...draft, brand: e.target.value })}
              autoComplete="off"
            />
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <Input
                  id="food-barcode"
                  label={t('foods.barcode')}
                  value={draft.barcode}
                  inputMode="numeric"
                  onChange={(e) => setDraft({ ...draft, barcode: e.target.value })}
                  error={err('barcode')}
                  autoComplete="off"
                />
              </div>
              <Button variant="secondary" onClick={() => setScanning(true)}>
                {t('foods.scanBarcode')}
              </Button>
            </div>
            <Select
              label={t('foods.baseUnit')}
              value={draft.base_unit}
              options={[
                { value: 'g', label: t('foods.per100g') },
                { value: 'ml', label: t('foods.per100ml') },
              ]}
              onChange={(v) => setDraft({ ...draft, base_unit: v })}
            />
          </div>
        </Card>

        <Card title={t('foods.nutritionPer100', { unit })}>
          <div className="grid grid-cols-2 gap-3">
            {NUTRIENT_KEYS.map((key) => (
              <NumberField
                key={key}
                id={`food-${key}`}
                label={t(`foods.nutrients.${key}`)}
                value={draft.nutrients[key]}
                onChange={(v) => setNutrient(key, v)}
                unit={key === 'kcal' ? 'kcal' : key === 'kj' ? 'kJ' : 'g'}
                min={0}
                max={key === 'kcal' ? 900 : key === 'kj' ? 3800 : 100}
                decimals={key === 'salt_g' ? 2 : 1}
                error={key === 'kcal' ? err('energy') : undefined}
                hint={key === 'kcal' ? t('foods.energyHint') : undefined}
              />
            ))}
          </div>
        </Card>

        <Card title={t('foods.servings')}>
          <p className="mb-3 text-sm text-muted">{t('foods.servingsHint')}</p>
          <ul className="flex flex-col gap-3">
            {draft.servings.map((s, index) => (
              <li key={index} className="flex items-end gap-2">
                <div className="flex-1">
                  <Input
                    label={t('foods.servingLabel', { index: index + 1 })}
                    value={s.label}
                    onChange={(e) => setServing(index, { label: e.target.value })}
                  />
                </div>
                <div className="w-28">
                  <NumberField
                    label={t('foods.servingGrams', { index: index + 1 })}
                    value={s.grams}
                    onChange={(v) => setServing(index, { grams: v })}
                    unit={unit}
                    min={0}
                    decimals={1}
                  />
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('foods.removeServing', { index: index + 1 })}
                  onClick={() =>
                    setDraft((d) => ({ ...d, servings: d.servings.filter((_, i) => i !== index) }))
                  }
                >
                  ✕
                </Button>
              </li>
            ))}
          </ul>
          <Button
            variant="secondary"
            className="mt-3"
            onClick={() =>
              setDraft((d) => ({ ...d, servings: [...d.servings, { label: '', grams: null }] }))
            }
          >
            {t('foods.addServing')}
          </Button>
        </Card>

        <Card title={t('foods.flagsTitle')}>
          <p className="mb-3 text-sm text-muted">{t('foods.flagsHint')}</p>
          <div className="flex flex-col gap-3">
            <p className="text-sm font-medium">{t('foods.dietFlags')}</p>
            <CheckGroup
              label={t('foods.dietFlags')}
              options={DIET_FLAG_KEYS.map((k) => ({ value: k, label: t(`flags.diet.${k}`) }))}
              selected={draft.diet_flags}
              onChange={(k, on) => toggleFlag('diet_flags', k, on)}
            />
            <p className="text-sm font-medium">{t('foods.allergens')}</p>
            <CheckGroup
              label={t('foods.allergens')}
              options={ALLERGEN_KEYS.map((k) => ({ value: k, label: t(`flags.allergens.${k}`) }))}
              selected={draft.allergens}
              onChange={(k, on) => toggleFlag('allergens', k, on)}
            />
          </div>
        </Card>

        {generalIssues.length > 0 && (
          <ul role="alert" className="flex flex-col gap-1 text-sm text-danger">
            {generalIssues.map((i) => (
              <li key={i}>{t(`foods.errors.${i}`)}</li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={saving} className="flex-1">
            {t('foods.save')}
          </Button>
          {onCancel && (
            <Button variant="secondary" onClick={onCancel}>
              {t('common.cancel')}
            </Button>
          )}
          {extraActions}
        </div>
      </form>

      <Sheet open={scanning} onClose={() => setScanning(false)} title={t('foods.scanTitle')}>
        {scanning && (
          <BarcodeScanner
            onDetected={(r) => {
              setDraft((d) => ({ ...d, barcode: r.code }));
              setScanning(false);
            }}
          />
        )}
      </Sheet>
    </>
  );
}
