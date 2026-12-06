import { useMemo, useState } from 'react';
import {
  MEALS,
  combinedFoodFlags,
  recipePortionEntry,
  toLocalDate,
  type Meal,
  type RecipeRecord,
} from '@sumlife/shared';
import { Button, Dialog, Input, NumberField, Select, useToast } from '../../components/ui';
import { useDataSession } from '../../data';
import { formatNumber, t } from '../../i18n';
import { logRecipePortion, mealForTime, undoEntries } from './actions';
import { useNumbersVisible } from '../numbers/useNumbersVisible';
import { useDietPrefs } from '../flags/useDietPrefs';
import { ConflictWarning, FoodFlagChips } from '../flags/FoodFlags';

export type LogRecipeDialogProps = {
  recipe: RecipeRecord | null;
  onClose: () => void;
  date?: string;
  meal?: Meal;
};

/** Logs n portions of a recipe to a date + meal (DB-4). */
export function LogRecipeDialog({ recipe, onClose, date, meal }: LogRecipeDialogProps) {
  return (
    <Dialog
      open={recipe !== null}
      onClose={onClose}
      title={recipe ? t('recipes.log.title', { name: recipe.name }) : ''}
    >
      {recipe && (
        <LogRecipeForm key={recipe.id} recipe={recipe} onClose={onClose} date={date} meal={meal} />
      )}
    </Dialog>
  );
}

function LogRecipeForm({
  recipe,
  onClose,
  date: initialDate,
  meal: initialMeal,
}: LogRecipeDialogProps & { recipe: RecipeRecord }) {
  const session = useDataSession();
  const toast = useToast();
  const [portions, setPortions] = useState<number | null>(1);
  const [date, setDate] = useState(initialDate ?? toLocalDate());
  const [meal, setMeal] = useState<Meal>(initialMeal ?? mealForTime());
  const [error, setError] = useState<string>();
  const numbers = useNumbersVisible();
  const prefs = useDietPrefs();
  // NUT-7: allergens of any ingredient; diet flags only when every ingredient has them
  const flags = useMemo(() => combinedFoodFlags(recipe.items), [recipe.items]);
  const valid = portions !== null && portions > 0;
  const preview = valid
    ? recipePortionEntry(recipe, portions, { date, meal, logged_at: 0 }).nutrients
    : null;
  const g = (v: number) => formatNumber(v, { maximumFractionDigits: 1 });

  const submit = async () => {
    if (!session || !valid || !date) {
      setError(t('recipes.log.invalid'));
      return;
    }
    const entry = await logRecipePortion(session.repo, recipe, portions, {
      date,
      meal,
      logged_at: Date.now(),
    });
    toast.show({
      message: t('recipes.log.logged', { name: recipe.name }),
      variant: 'success',
      action: {
        label: t('common.undo'),
        onAction: () => void undoEntries(session.repo, [entry]),
      },
    });
    onClose();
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
      <FoodFlagChips food={flags} />
      <ConflictWarning food={flags} prefs={prefs} />
      <NumberField
        label={t('recipes.log.portions')}
        value={portions}
        onChange={(v) => {
          setPortions(v);
          setError(undefined);
        }}
        min={0}
        max={100}
        decimals={2}
        error={error}
      />
      <Input
        type="date"
        label={t('recipes.log.date')}
        value={date}
        onChange={(e) => setDate(e.target.value)}
        required
      />
      <Select
        label={t('recipes.log.meal')}
        value={meal}
        options={MEALS.map((m) => ({ value: m, label: t(`common.meals.${m}`) }))}
        onChange={setMeal}
      />
      {numbers && preview && (
        <p className="text-sm text-muted" data-testid="recipe-log-preview">
          {t('recipes.log.preview', {
            kcal: formatNumber(Math.round(preview.kcal)),
            protein: g(preview.protein_g),
            carbs: g(preview.carbs_g),
            fat: g(preview.fat_g),
          })}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" className="flex-1">
          {t('recipes.log.submit')}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}
