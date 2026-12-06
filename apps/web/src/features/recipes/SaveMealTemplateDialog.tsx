import { useState } from 'react';
import {
  MEALS,
  formatDateDe,
  isLocalDate,
  templateTotals,
  toLocalDate,
  type Meal,
} from '@sumlife/shared';
import { Button, Dialog, Input, Select, useToast } from '../../components/ui';
import { useDataSession, useLiveRecords } from '../../data';
import { formatNumber, t } from '../../i18n';
import { mealForTime, saveMealTemplate } from './actions';
import { useNumbersVisible } from '../numbers/useNumbersVisible';

export type SaveMealTemplateDialogProps = {
  open: boolean;
  onClose: () => void;
  /** Date and meal to save; when given they are preselected (Heute passes the shown meal). */
  date?: string;
  meal?: Meal;
  onSaved?: (templateId: string) => void;
};

/** "Save current meal as template" (DB-5): snapshot of the diary entries of one meal. */
export function SaveMealTemplateDialog({ open, onClose, ...rest }: SaveMealTemplateDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title={t('recipes.meals.saveTitle')}>
      {open && <SaveMealTemplateForm onClose={onClose} {...rest} />}
    </Dialog>
  );
}

function SaveMealTemplateForm({
  onClose,
  date: initialDate,
  meal: initialMeal,
  onSaved,
}: Omit<SaveMealTemplateDialogProps, 'open'>) {
  const session = useDataSession();
  const toast = useToast();
  const [date, setDate] = useState(initialDate ?? toLocalDate());
  const [meal, setMeal] = useState<Meal>(initialMeal ?? mealForTime());
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const numbers = useNumbersVisible();

  const entries =
    useLiveRecords(
      'log_entries',
      async (repo) =>
        isLocalDate(date)
          ? (await repo.byIndex('[date+meal]', [date, meal])).sort(
              (a, b) => a.logged_at - b.logged_at,
            )
          : [],
      [date, meal],
    ) ?? [];

  const defaultName = isLocalDate(date)
    ? t('recipes.meals.defaultName', {
        meal: t(`common.meals.${meal}`),
        date: formatDateDe(date),
      })
    : '';
  const shownName = nameTouched ? name : defaultName;
  const kcal = templateTotals(entries).kcal;

  const submit = async () => {
    if (!session || entries.length === 0) return;
    if (shownName.trim() === '') {
      setError(t('recipes.meals.nameRequired'));
      return;
    }
    setSaving(true);
    try {
      const saved = await saveMealTemplate(session.repo, { name: shownName, meal, entries });
      toast.show({ message: t('recipes.meals.saved'), variant: 'success' });
      onSaved?.(saved.id);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      noValidate
    >
      <Input
        type="date"
        label={t('recipes.meals.date')}
        value={date}
        onChange={(e) => setDate(e.target.value)}
      />
      <Select
        label={t('recipes.meals.meal')}
        value={meal}
        options={MEALS.map((m) => ({ value: m, label: t(`common.meals.${m}`) }))}
        onChange={setMeal}
      />
      <section aria-label={t('recipes.meals.entries')}>
        <h3 className="mb-1 text-sm font-semibold">{t('recipes.meals.entries')}</h3>
        {entries.length === 0 ? (
          <p className="text-sm text-muted">{t('recipes.meals.noEntries')}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {entries.map((e) => (
              <li key={e.id}>
                {numbers
                  ? t('recipes.entry', {
                      name: e.name,
                      kcal: formatNumber(Math.round(e.nutrients.kcal)),
                    })
                  : e.name}
              </li>
            ))}
          </ul>
        )}
        {entries.length > 0 && (
          <p className="mt-1 text-sm font-medium">
            {numbers
              ? t('recipes.meals.summary', {
                  meal: t(`common.meals.${meal}`),
                  count: entries.length,
                  kcal: formatNumber(Math.round(kcal)),
                })
              : t('recipes.meals.summaryNoNumbers', {
                  meal: t(`common.meals.${meal}`),
                  count: entries.length,
                })}
          </p>
        )}
      </section>
      <Input
        label={t('recipes.meals.name')}
        value={shownName}
        onChange={(e) => {
          setNameTouched(true);
          setName(e.target.value);
          setError(undefined);
        }}
        error={error}
        autoComplete="off"
      />
      <div className="flex gap-2">
        <Button type="submit" className="flex-1" loading={saving} disabled={entries.length === 0}>
          {t('recipes.meals.save')}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}

/**
 * Icon button in each Heute meal section (DB-5, ADR-0024/0039): opens the save dialog with that
 * date and meal preselected.
 */
export function SaveMealTemplateButton({ date, meal }: { date: string; meal: Meal }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label={t('recipes.meals.saveMealLabel', { meal: t(`common.meals.${meal}`) })}
        onClick={() => setOpen(true)}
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
          <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z" />
        </svg>
      </Button>
      <SaveMealTemplateDialog open={open} onClose={() => setOpen(false)} date={date} meal={meal} />
    </>
  );
}
