import { useCallback, useEffect, useState } from 'react';
import { isLocalDate, timeOfDay, toLocalDate, type MealieRecipe } from '@sumlife/shared';
import { Button, Dialog, Input, NumberField, Spinner, useToast } from '../../components/ui';
import { useDataSession } from '../../data';
import { formatNumber, t } from '../../i18n';
import { useNumbersVisible } from '../numbers/useNumbersVisible';
import { logTarget, undoEntries } from '../templates/actions';
import { logMealieRecipe, perServing } from './actions';
import { getMealieRecipe } from './mealieApi';
import { MealieImage } from './MealieImage';

const MAX_PORTIONS = 20;

export type MealieRecipeRef = { slug: string; name: string };

function serverMessage(err: unknown): string {
  const message =
    err && typeof err === 'object' && 'message' in err ? String(err.message) : t('mealie.error');
  return /[äöüß]|Mealie|Rezept/.test(message) ? message : t('mealie.error');
}

/** Recipe dialog on the Rezepte page (ADR-0089): details, servings, portions, date and time, log. */
export function MealieRecipeDialog({
  recipe,
  onClose,
}: {
  recipe: MealieRecipeRef | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={recipe !== null} onClose={onClose} title={recipe?.name ?? ''}>
      {recipe && (
        <MealieRecipeForm
          key={recipe.slug}
          slug={recipe.slug}
          onDone={onClose}
          onCancel={onClose}
        />
      )}
    </Dialog>
  );
}

/**
 * Detail + log form of a Mealie recipe (ADR-0088). With `date`/`time` given (add sheet) those are
 * used and not shown; otherwise the form has its own date and time fields (default today, now).
 */
export function MealieRecipeForm({
  slug,
  date: fixedDate,
  time: fixedTime,
  onDone,
  onCancel,
  cancelLabel,
}: {
  slug: string;
  date?: string;
  time?: string;
  onDone: () => void;
  onCancel: () => void;
  cancelLabel?: string;
}) {
  const session = useDataSession();
  const toast = useToast();
  const numbers = useNumbersVisible();
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    attempt: number;
    recipe: MealieRecipe | null;
    error: string | null;
  } | null>(null);
  const current = loaded && loaded.attempt === attempt ? loaded : null;
  const recipe = current?.recipe ?? null;
  const error = current?.error ?? null;
  const [servings, setServings] = useState<number | null>(null);
  const [portions, setPortions] = useState<number | null>(1);
  const [now] = useState(() => timeOfDay(Date.now()));
  const [date, setDate] = useState(() => fixedDate ?? toLocalDate());
  const [time, setTime] = useState(() => fixedTime ?? now);
  const [busy, setBusy] = useState(false);
  const [estimating, setEstimating] = useState(false);

  // a retry bumps `attempt`; the spinner shows until that attempt has answered
  const load = useCallback(() => setAttempt((a) => a + 1), []);

  useEffect(() => {
    let alive = true;
    getMealieRecipe(slug).then(
      (r) => {
        if (!alive) return;
        setLoaded({ attempt, recipe: r, error: null });
        setServings((s) => s ?? r.servings);
      },
      (err: unknown) => {
        if (alive) setLoaded({ attempt, recipe: null, error: serverMessage(err) });
      },
    );
    return () => {
      alive = false;
    };
  }, [slug, attempt]);

  if (error) {
    return (
      <div className="flex flex-col gap-3" role="alert">
        <p className="text-sm text-danger">{error}</p>
        <div className="flex gap-2">
          <Button onClick={load}>{t('mealie.retry')}</Button>
          <Button variant="secondary" onClick={onCancel}>
            {cancelLabel ?? t('common.cancel')}
          </Button>
        </div>
      </div>
    );
  }
  if (!recipe) {
    return (
      <div className="flex flex-col items-center gap-2 py-8" role="status">
        <Spinner />
        <p className="text-sm text-muted">{t('mealie.detail.loading')}</p>
      </div>
    );
  }

  const estimate = async () => {
    if (estimating) return;
    setEstimating(true);
    try {
      const updated = await getMealieRecipe(slug, { estimate: true });
      setLoaded({ attempt, recipe: updated, error: null });
    } catch (err) {
      setLoaded({
        attempt,
        recipe: { ...recipe, estimate_error: serverMessage(err) },
        error: null,
      });
    } finally {
      setEstimating(false);
    }
  };

  const nutrients = servings ? perServing(recipe, servings) : null;
  const canLog =
    nutrients !== null && portions !== null && portions > 0 && isLocalDate(fixedDate ?? date);
  const sourceLabel =
    recipe.nutrition_source === 'mealie'
      ? t('mealie.detail.sourceMealie')
      : recipe.nutrition_source === 'estimate'
        ? t('mealie.detail.sourceEstimate')
        : null;

  const submit = async () => {
    if (!session || !canLog || !servings || !portions) return;
    setBusy(true);
    try {
      const entry = await logMealieRecipe(
        session.repo,
        recipe,
        servings,
        portions,
        logTarget(fixedDate ?? date, fixedTime ?? time),
      );
      toast.show({
        message: t('mealie.detail.logged', { name: recipe.name }),
        variant: 'success',
        action: {
          label: t('common.undo'),
          onAction: () => void undoEntries(session.repo, [entry]),
        },
      });
      onDone();
    } catch {
      toast.show({ message: t('mealie.detail.errorSave'), variant: 'error' });
    } finally {
      setBusy(false);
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
      aria-label={recipe.name}
    >
      {recipe.image && <MealieImage id={recipe.id} hasImage size="min" className="h-40 w-full" />}
      {recipe.description && <p className="text-sm text-muted">{recipe.description}</p>}
      <section aria-label={t('mealie.detail.ingredients')}>
        <h3 className="font-semibold">{t('mealie.detail.ingredients')}</h3>
        {recipe.ingredients.length === 0 ? (
          <p className="text-sm text-muted">{t('mealie.detail.noIngredients')}</p>
        ) : (
          <ul className="list-disc pl-5 text-sm">
            {recipe.ingredients.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        )}
      </section>
      <NumberField
        label={t('mealie.detail.servingsMade')}
        value={servings}
        onChange={setServings}
        min={0.25}
        max={100}
        hint={
          recipe.servings_source === 'default'
            ? t('mealie.detail.servingsHintDefault')
            : t('mealie.detail.servingsHint', { servings: formatNumber(recipe.mealie_servings) })
        }
      />
      <div data-testid="mealie-nutrients" className="rounded-card bg-surface-2 p-3 text-sm">
        {!recipe.nutrients_total ? (
          <div className="flex flex-col items-start gap-2">
            {recipe.estimate_error && !estimating && (
              <p role="alert" className="text-danger">
                {recipe.estimate_error}
              </p>
            )}
            <p className="text-muted" role="status">
              {estimating ? t('mealie.detail.estimating') : t('mealie.detail.noNutrients')}
            </p>
            {recipe.ingredients.length > 0 && (
              <Button type="button" variant="secondary" loading={estimating} onClick={estimate}>
                {recipe.estimate_error ? t('mealie.retry') : t('mealie.detail.estimate')}
              </Button>
            )}
          </div>
        ) : (
          <>
            <p className="font-medium">
              {t('mealie.detail.perServing')}
              {sourceLabel && (
                <span
                  data-testid="mealie-source"
                  className="ml-2 rounded-full bg-surface px-2 py-0.5 text-xs text-muted"
                  title={
                    recipe.nutrition_source === 'estimate'
                      ? t('mealie.detail.sourceEstimateHint')
                      : undefined
                  }
                >
                  {sourceLabel}
                </span>
              )}
            </p>
            {numbers && nutrients && (
              <>
                <p>{t('mealie.detail.kcal', { kcal: formatNumber(nutrients.kcal) })}</p>
                <p className="text-muted">
                  {t('mealie.detail.macros', {
                    protein: formatNumber(nutrients.protein_g),
                    carbs: formatNumber(nutrients.carbs_g),
                    fat: formatNumber(nutrients.fat_g),
                  })}
                </p>
              </>
            )}
            {recipe.nutrition_source === 'estimate' && (
              <p className="mt-1 text-xs text-muted">{t('mealie.detail.sourceEstimateHint')}</p>
            )}
          </>
        )}
      </div>
      <NumberField
        label={t('mealie.detail.portions')}
        value={portions}
        onChange={setPortions}
        min={0.25}
        max={MAX_PORTIONS}
        error={portions === null ? t('mealie.detail.portionsInvalid') : undefined}
      />
      {numbers && nutrients && portions && (
        <p className="text-sm" data-testid="mealie-total">
          {t('mealie.detail.total')}:{' '}
          {t('mealie.detail.kcal', { kcal: formatNumber(Math.round(nutrients.kcal * portions)) })}
        </p>
      )}
      {fixedDate === undefined && (
        <div className="grid grid-cols-2 gap-3">
          <Input
            type="date"
            label={t('mealie.detail.date')}
            value={date}
            required
            onChange={(e) => setDate(e.target.value)}
          />
          <Input
            type="time"
            label={t('mealie.detail.time')}
            value={time}
            required
            onChange={(e) => setTime(e.target.value || now)}
          />
        </div>
      )}
      {recipe.mealie_url && (
        <a
          href={recipe.mealie_url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm text-primary underline"
        >
          {t('mealie.detail.openInMealie')}
        </a>
      )}
      <div className="flex gap-2">
        <Button type="submit" className="flex-1" loading={busy} disabled={!canLog}>
          {t('mealie.detail.log')}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          {cancelLabel ?? t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}
