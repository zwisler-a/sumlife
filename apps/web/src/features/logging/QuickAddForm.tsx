import { useState, type FormEvent, type ReactNode } from 'react';
import { MEALS, type Meal, type QuickAddInput } from '@sumlife/shared';
import { Button, Input, NumberField, Select } from '../../components/ui';
import { t } from '../../i18n';

export type QuickAddSubmit = { input: QuickAddInput; name: string; meal: Meal; time: string };

export type QuickAddFormProps = {
  meal: Meal;
  time: string;
  initial?: { name: string; kcal: number; protein_g: number; carbs_g: number; fat_g: number };
  submitLabel?: string;
  onSubmit: (value: QuickAddSubmit) => void | Promise<void>;
  secondary?: ReactNode;
};

/** Quick-add (LOG-7): calories and optional macros without a food item. Also edits them. */
export function QuickAddForm({
  meal: initialMeal,
  time: initialTime,
  initial,
  submitLabel,
  onSubmit,
  secondary,
}: QuickAddFormProps) {
  const [name, setName] = useState(initial?.name ?? t('logging.quickAdd.defaultName'));
  const [kcal, setKcal] = useState<number | null>(initial?.kcal ?? null);
  const [protein, setProtein] = useState<number | null>(initial?.protein_g || null);
  const [carbs, setCarbs] = useState<number | null>(initial?.carbs_g || null);
  const [fat, setFat] = useState<number | null>(initial?.fat_g || null);
  const [meal, setMeal] = useState<Meal>(initialMeal);
  const [time, setTime] = useState(initialTime);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (kcal === null) {
      setError(t('logging.quickAdd.kcalRequired'));
      return;
    }
    setBusy(true);
    try {
      await onSubmit({
        input: { kcal, protein_g: protein, carbs_g: carbs, fat_g: fat },
        name: name.trim() || t('logging.quickAdd.defaultName'),
        meal,
        time,
      });
    } catch {
      setError(t('logging.errorSave'));
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-4"
      aria-label={t('logging.quickAdd.title')}
    >
      <Input
        label={t('logging.quickAdd.name')}
        value={name}
        maxLength={80}
        onChange={(e) => setName(e.target.value)}
      />
      <NumberField
        label={t('logging.quickAdd.kcal')}
        unit="kcal"
        value={kcal}
        min={0}
        max={20000}
        decimals={0}
        error={error}
        onChange={(v) => {
          setKcal(v);
          setError(undefined);
        }}
      />
      <div className="grid grid-cols-3 gap-3">
        <NumberField
          label={t('logging.quickAdd.protein')}
          unit="g"
          value={protein}
          min={0}
          max={2000}
          decimals={1}
          onChange={setProtein}
        />
        <NumberField
          label={t('logging.quickAdd.carbs')}
          unit="g"
          value={carbs}
          min={0}
          max={2000}
          decimals={1}
          onChange={setCarbs}
        />
        <NumberField
          label={t('logging.quickAdd.fat')}
          unit="g"
          value={fat}
          min={0}
          max={2000}
          decimals={1}
          onChange={setFat}
        />
      </div>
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
          {submitLabel ?? t('logging.quickAdd.submit')}
        </Button>
      </div>
    </form>
  );
}
