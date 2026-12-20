import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { templateTotals, type MealTemplateRecord } from '@sumlife/shared';
import { Button, Card, EmptyState, Spinner, cn, useToast } from '../../components/ui';
import { useDataSession, useLiveRecords } from '../../data';
import { formatNumber, t } from '../../i18n';
import { CUSTOM_FOOD_NEW_PATH, customFoodEditPath, ownFoods } from '../foods/actions';
import { byName } from './actions';
import { templatesTabPath, type TemplatesTab } from './paths';
import { LogTemplateDialog } from './LogTemplateDialog';
import { useNumbersVisible } from '../numbers/useNumbersVisible';
import {
  MealieRecipeDialog,
  MealieRecipesPanel,
  useMealieEnabled,
  type MealieRecipeRef,
} from '../mealie';

const TABS: readonly { id: TemplatesTab; label: () => string; mealie?: boolean }[] = [
  { id: 'vorlagen', label: () => t('templates.tabs.templates') },
  { id: 'lebensmittel', label: () => t('templates.tabs.foods') },
  // only when the server has Mealie set up (ADR-0088)
  { id: 'rezepte', label: () => t('mealie.tab'), mealie: true },
];

const linkButton =
  'inline-flex min-h-tap items-center justify-center rounded-xl bg-primary px-4 font-medium text-primary-fg hover:opacity-90';

/** Vorlagen: saved food sets, own foods (DB-3, DB-5) and recipes from Mealie (ADR-0088). */
export default function TemplatesPage() {
  const [params, setParams] = useSearchParams();
  const mealie = useMealieEnabled();
  const requested = params.get('tab');
  const tab: TemplatesTab =
    requested === 'lebensmittel'
      ? 'lebensmittel'
      : requested === 'rezepte' && mealie
        ? 'rezepte'
        : 'vorlagen';
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t('templates.title')}</h1>
      <div role="tablist" aria-label={t('templates.tabsLabel')} className="flex flex-wrap gap-1">
        {TABS.filter((x) => !x.mealie || mealie).map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`templates-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`templates-panel-${id}`}
            onClick={() => setParams(id === 'vorlagen' ? {} : { tab: id }, { replace: true })}
            className={cn(
              'min-h-tap rounded-full px-4 text-sm font-medium',
              tab === id ? 'bg-primary text-primary-fg' : 'bg-surface-2 text-fg',
            )}
          >
            {label()}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`templates-panel-${tab}`} aria-labelledby={`templates-tab-${tab}`}>
        {tab === 'vorlagen' && <TemplateList />}
        {tab === 'lebensmittel' && <OwnFoodList />}
        {tab === 'rezepte' && <MealieRecipes />}
      </div>
    </div>
  );
}

function MealieRecipes() {
  const [open, setOpen] = useState<MealieRecipeRef | null>(null);
  return (
    <>
      <MealieRecipesPanel onOpen={(r) => setOpen({ slug: r.slug, name: r.name })} />
      <MealieRecipeDialog recipe={open} onClose={() => setOpen(null)} />
    </>
  );
}

function Loading() {
  return (
    <div className="flex justify-center py-10">
      <Spinner />
    </div>
  );
}

function TemplateList() {
  const session = useDataSession();
  const toast = useToast();
  const templates = useLiveRecords('meal_templates', async (repo) =>
    (await repo.query()).sort(byName),
  );
  const [logging, setLogging] = useState<MealTemplateRecord | null>(null);
  const numbers = useNumbersVisible();

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">{t('templates.list.howTo')}</p>
      {templates === undefined ? (
        <Loading />
      ) : templates.length === 0 ? (
        <EmptyState
          title={t('templates.list.emptyTitle')}
          description={t('templates.list.emptyText')}
        />
      ) : (
        <ul className="flex flex-col gap-2" aria-label={t('templates.tabs.templates')}>
          {templates.map((tpl) => (
            <li key={tpl.id}>
              {/* wraps the buttons below the name when text is enlarged (200 %, WCAG 1.4.4) */}
              <Card as="article" className="flex flex-wrap items-center gap-2">
                <div className="flex min-w-0 grow basis-40 flex-col">
                  <span className="font-medium break-words">{tpl.name}</span>
                  <span className="text-sm text-muted">
                    {numbers
                      ? t('templates.list.summary', {
                          count: tpl.items.length,
                          kcal: formatNumber(Math.round(templateTotals(tpl.items).kcal)),
                        })
                      : t('templates.list.summaryNoNumbers', { count: tpl.items.length })}
                  </span>
                </div>
                <Button
                  aria-label={t('templates.list.logLabel', { name: tpl.name })}
                  onClick={() => setLogging(tpl)}
                >
                  {t('templates.list.log')}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('templates.list.deleteLabel', { name: tpl.name })}
                  onClick={async () => {
                    await session?.repo('meal_templates').softDelete(tpl.id);
                    toast.show({ message: t('templates.list.deleted') });
                  }}
                >
                  ✕
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <LogTemplateDialog template={logging} onClose={() => setLogging(null)} />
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
        state={{ returnTo: templatesTabPath('lebensmittel') }}
        className={linkButton}
      >
        {t('templates.foods.newFood')}
      </Link>
      {foods === undefined ? (
        <Loading />
      ) : foods.length === 0 ? (
        <EmptyState
          title={t('templates.foods.emptyTitle')}
          description={t('templates.foods.emptyText')}
        />
      ) : (
        <ul className="flex flex-col gap-2" aria-label={t('templates.tabs.foods')}>
          {foods.map((f) => (
            <li
              key={f.id}
              className="relative flex min-h-tap flex-col rounded-card border border-border bg-surface px-4 py-3 hover:bg-surface-2"
            >
              <span className="font-medium">
                <Link
                  to={customFoodEditPath(f.id)}
                  state={{ returnTo: templatesTabPath('lebensmittel') }}
                  aria-label={t('templates.foods.editLabel', { name: f.name_de })}
                  className="stretched rounded-card"
                >
                  {f.name_de}
                </Link>
                {f.brand && <span className="text-muted"> · {f.brand}</span>}
              </span>
              <span className="text-sm text-muted">
                {numbers
                  ? t('templates.foods.summary', {
                      kcal: formatNumber(Math.round(f.nutrients_per_100.kcal)),
                      unit: f.base_unit,
                    })
                  : t('templates.foods.summaryNoNumbers', { unit: f.base_unit })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
