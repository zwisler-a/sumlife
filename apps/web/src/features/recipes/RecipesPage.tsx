import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { templateTotals, type MealTemplateRecord, type RecipeRecord } from '@sumlife/shared';
import { Button, Card, EmptyState, Spinner, cn, useToast } from '../../components/ui';
import { useDataSession, useLiveRecords } from '../../data';
import { formatNumber, t } from '../../i18n';
import { CUSTOM_FOOD_NEW_PATH, customFoodEditPath, ownFoods } from '../foods/actions';
import { byName, logMealTemplate, nowTarget, undoEntries } from './actions';
import { LogRecipeDialog } from './LogRecipeDialog';
import { RECIPE_NEW_PATH, recipeEditPath, recipesTabPath, type RecipesTab } from './paths';
import { SaveMealTemplateDialog } from './SaveMealTemplateDialog';
import { useNumbersVisible } from '../numbers/useNumbersVisible';

const TABS: readonly { id: RecipesTab; label: () => string }[] = [
  { id: 'rezepte', label: () => t('recipes.tabs.recipes') },
  { id: 'mahlzeiten', label: () => t('recipes.tabs.meals') },
  { id: 'lebensmittel', label: () => t('recipes.tabs.foods') },
];

const linkButton =
  'inline-flex min-h-tap items-center justify-center rounded-xl bg-primary px-4 font-medium text-primary-fg hover:opacity-90';

/** Rezepte: recipes, saved meals and own foods (DB-3, DB-4, DB-5). */
export default function RecipesPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: RecipesTab = raw === 'mahlzeiten' || raw === 'lebensmittel' ? raw : 'rezepte';
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t('recipes.title')}</h1>
      <div role="tablist" aria-label={t('recipes.tabsLabel')} className="flex flex-wrap gap-1">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`recipes-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`recipes-panel-${id}`}
            onClick={() => setParams(id === 'rezepte' ? {} : { tab: id }, { replace: true })}
            className={cn(
              'min-h-tap rounded-full px-4 text-sm font-medium',
              tab === id ? 'bg-primary text-primary-fg' : 'bg-surface-2 text-fg',
            )}
          >
            {label()}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`recipes-panel-${tab}`} aria-labelledby={`recipes-tab-${tab}`}>
        {tab === 'rezepte' && <RecipeList />}
        {tab === 'mahlzeiten' && <MealTemplateList />}
        {tab === 'lebensmittel' && <OwnFoodList />}
      </div>
    </div>
  );
}

function Loading() {
  return (
    <div className="flex justify-center py-10">
      <Spinner />
    </div>
  );
}

function RecipeList() {
  const recipes = useLiveRecords('recipes', async (repo) => (await repo.query()).sort(byName));
  const [logging, setLogging] = useState<RecipeRecord | null>(null);
  const numbers = useNumbersVisible();
  return (
    <div className="flex flex-col gap-3">
      <Link to={RECIPE_NEW_PATH} className={linkButton}>
        {t('recipes.list.newRecipe')}
      </Link>
      {/* T16 (DB-6): import from a URL */}
      <Link to="/rezepte/import" className="self-start text-sm text-primary underline">
        {t('imports.recipe.link')}
      </Link>
      {recipes === undefined ? (
        <Loading />
      ) : recipes.length === 0 ? (
        <EmptyState
          title={t('recipes.list.emptyTitle')}
          description={t('recipes.list.emptyText')}
        />
      ) : (
        <ul className="flex flex-col gap-2" aria-label={t('recipes.tabs.recipes')}>
          {recipes.map((r) => (
            <li key={r.id}>
              <Card as="article" className="relative flex items-center gap-3">
                <div className="flex min-h-tap flex-1 flex-col justify-center">
                  <Link
                    to={recipeEditPath(r.id)}
                    className="stretched self-start rounded-card font-medium"
                    aria-label={t('recipes.list.editLabel', { name: r.name })}
                  >
                    {r.name}
                  </Link>
                  <span className="text-sm text-muted">
                    {numbers
                      ? t('recipes.list.perServing', {
                          kcal: formatNumber(Math.round(r.nutrients_per_serving?.kcal ?? 0)),
                          servings: formatNumber(r.yield_servings),
                        })
                      : t('recipes.list.servings', { servings: formatNumber(r.yield_servings) })}
                  </span>
                </div>
                <Button
                  className="relative"
                  variant="secondary"
                  aria-label={t('recipes.list.logLabel', { name: r.name })}
                  onClick={() => setLogging(r)}
                >
                  {t('recipes.list.log')}
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <LogRecipeDialog recipe={logging} onClose={() => setLogging(null)} />
    </div>
  );
}

function MealTemplateList() {
  const session = useDataSession();
  const toast = useToast();
  const templates = useLiveRecords('meal_templates', async (repo) =>
    (await repo.query()).sort(byName),
  );
  const [saving, setSaving] = useState(false);
  const numbers = useNumbersVisible();

  const logNow = async (template: MealTemplateRecord) => {
    if (!session) return;
    const created = await logMealTemplate(session.repo, template, nowTarget(template.meal));
    toast.show({
      message: t('recipes.meals.logged', { name: template.name }),
      variant: 'success',
      action: { label: t('common.undo'), onAction: () => void undoEntries(session.repo, created) },
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <Button onClick={() => setSaving(true)}>{t('recipes.meals.saveFromDiary')}</Button>
      {templates === undefined ? (
        <Loading />
      ) : templates.length === 0 ? (
        <EmptyState
          title={t('recipes.meals.emptyTitle')}
          description={t('recipes.meals.emptyText')}
        />
      ) : (
        <ul className="flex flex-col gap-2" aria-label={t('recipes.tabs.meals')}>
          {templates.map((tpl) => (
            <li key={tpl.id}>
              <Card as="article" className="flex items-center gap-2">
                <div className="flex flex-1 flex-col">
                  <span className="font-medium">{tpl.name}</span>
                  <span className="text-sm text-muted">
                    {numbers
                      ? t('recipes.meals.summary', {
                          meal: t(`common.meals.${tpl.meal}`),
                          count: tpl.items.length,
                          kcal: formatNumber(Math.round(templateTotals(tpl.items).kcal)),
                        })
                      : t('recipes.meals.summaryNoNumbers', {
                          meal: t(`common.meals.${tpl.meal}`),
                          count: tpl.items.length,
                        })}
                  </span>
                </div>
                <Button
                  aria-label={t('recipes.meals.logLabel', { name: tpl.name })}
                  onClick={() => void logNow(tpl)}
                >
                  {t('recipes.meals.log')}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('recipes.meals.deleteLabel', { name: tpl.name })}
                  onClick={async () => {
                    await session?.repo('meal_templates').softDelete(tpl.id);
                    toast.show({ message: t('recipes.meals.deleted') });
                  }}
                >
                  ✕
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <SaveMealTemplateDialog open={saving} onClose={() => setSaving(false)} />
    </div>
  );
}

function OwnFoodList() {
  const session = useDataSession();
  const foods = useLiveRecords('foods', (repo) => (session ? ownFoods(repo, session.userId) : []), [
    session?.userId,
  ]);
  const numbers = useNumbersVisible();
  return (
    <div className="flex flex-col gap-3">
      <Link
        to={CUSTOM_FOOD_NEW_PATH}
        state={{ returnTo: recipesTabPath('lebensmittel') }}
        className={linkButton}
      >
        {t('recipes.foods.newFood')}
      </Link>
      {foods === undefined ? (
        <Loading />
      ) : foods.length === 0 ? (
        <EmptyState
          title={t('recipes.foods.emptyTitle')}
          description={t('recipes.foods.emptyText')}
        />
      ) : (
        <ul className="flex flex-col gap-2" aria-label={t('recipes.tabs.foods')}>
          {foods.map((f) => (
            <li
              key={f.id}
              className="relative flex min-h-tap flex-col rounded-card border border-border bg-surface px-4 py-3 hover:bg-surface-2"
            >
              <span className="font-medium">
                <Link
                  to={customFoodEditPath(f.id)}
                  state={{ returnTo: recipesTabPath('lebensmittel') }}
                  aria-label={t('recipes.foods.editLabel', { name: f.name_de })}
                  className="stretched rounded-card"
                >
                  {f.name_de}
                </Link>
                {f.brand && <span className="text-muted"> · {f.brand}</span>}
              </span>
              <span className="text-sm text-muted">
                {numbers
                  ? t('recipes.foods.summary', {
                      kcal: formatNumber(Math.round(f.nutrients_per_100.kcal)),
                      unit: f.base_unit,
                    })
                  : t('recipes.foods.summaryNoNumbers', { unit: f.base_unit })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
