import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  recipeItemFromFood,
  recipePerServing,
  recipeTotalGrams,
  recipeTotals,
  validateRecipe,
  type FoodRecord,
  type RecipeIssue,
  type RecipeItem,
  type RecipeRecord,
} from '@sumlife/shared';
import {
  Button,
  Card,
  Dialog,
  EmptyState,
  Input,
  NumberField,
  Spinner,
  useToast,
} from '../../components/ui';
import { useDataSession, useLiveRecords, type DataSession } from '../../data';
import { formatNumber, t } from '../../i18n';
import { saveRecipe } from './actions';
import { FoodPicker } from './FoodPicker';
import { NutrientSummary } from './NutrientSummary';
import { RECIPES_PATH } from './paths';

type DraftItem = Omit<RecipeItem, 'grams'> & { key: string; grams: number | null };

/** Default amount for a new ingredient: its first serving, else 100 g/ml. */
function defaultGrams(food: FoodRecord): number {
  return food.servings?.[0]?.grams ?? 100;
}

/** `/rezepte/neu` and `/rezepte/:id`. */
export default function RecipeEditorPage() {
  const { id } = useParams();
  const session = useDataSession();
  // undefined = loading, null = missing or deleted
  const recipe = useLiveRecords(
    'recipes',
    async (repo) => (id ? ((await repo.get(id)) ?? null) : null),
    [id],
  );
  if (!session || recipe === undefined) {
    return (
      <div className="flex justify-center py-10">
        <Spinner />
      </div>
    );
  }
  if (id && !recipe) return <EmptyState title={t('recipes.editor.notFound')} />;
  return <RecipeEditor key={recipe?.id ?? 'new'} session={session} recipe={recipe ?? undefined} />;
}

function RecipeEditor({ session, recipe }: { session: DataSession; recipe?: RecipeRecord }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [name, setName] = useState(recipe?.name ?? '');
  const [yieldServings, setYield] = useState<number | null>(recipe?.yield_servings ?? 1);
  const [items, setItems] = useState<DraftItem[]>(
    () => recipe?.items.map((i, n) => ({ ...i, key: `${i.food_id}-${n}` })) ?? [],
  );
  const [issues, setIssues] = useState<RecipeIssue[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const complete = items.filter((i): i is DraftItem & { grams: number } => (i.grams ?? 0) > 0);
  const totals = recipeTotals(complete);
  const perServing =
    yieldServings && yieldServings > 0 ? recipePerServing(complete, yieldServings) : null;

  const addFood = (food: FoodRecord) => {
    const item = recipeItemFromFood(food, defaultGrams(food));
    setItems((list) => [...list, { ...item, key: `${food.id}-${Date.now()}` }]);
    // logged/used catalog foods are cached locally so the recipe can be edited offline later
    if (food.owner === '') void session.repo('foods').cache(food);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found = validateRecipe({ name, yield_servings: yieldServings, items });
    setIssues(found);
    if (found.length > 0 || yieldServings === null) return;
    setSaving(true);
    try {
      await saveRecipe(session.repo, {
        id: recipe?.id,
        name,
        yield_servings: yieldServings,
        items: items.map(({ key: _key, grams, ...rest }) => ({ ...rest, grams: grams ?? 0 })),
      });
      toast.show({ message: t('recipes.editor.saved'), variant: 'success' });
      void navigate(RECIPES_PATH);
    } finally {
      setSaving(false);
    }
  };

  const err = (issue: RecipeIssue) =>
    issues.includes(issue) ? t(`recipes.editor.errors.${issue}`) : undefined;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">
        {recipe ? t('recipes.editor.editTitle') : t('recipes.editor.newTitle')}
      </h1>
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        <Card>
          <div className="flex flex-col gap-3">
            <Input
              label={t('recipes.editor.name')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              error={err('name')}
              autoComplete="off"
            />
            <NumberField
              label={t('recipes.editor.yield')}
              value={yieldServings}
              onChange={setYield}
              min={0}
              max={100}
              decimals={1}
              error={err('yield')}
            />
          </div>
        </Card>

        <Card title={t('recipes.editor.ingredients')}>
          {items.length === 0 ? (
            <p className="mb-3 text-sm text-muted">{t('recipes.editor.noIngredients')}</p>
          ) : (
            <ul className="mb-3 flex flex-col gap-3">
              {items.map((item) => (
                <li key={item.key} className="flex items-end gap-2">
                  <div className="flex-1">
                    <NumberField
                      label={t('recipes.editor.grams', { name: item.name })}
                      value={item.grams}
                      onChange={(v) =>
                        setItems((list) =>
                          list.map((i) => (i.key === item.key ? { ...i, grams: v } : i)),
                        )
                      }
                      unit="g"
                      min={0}
                      max={100_000}
                      decimals={1}
                    />
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('recipes.editor.remove', { name: item.name })}
                    onClick={() => setItems((list) => list.filter((i) => i.key !== item.key))}
                  >
                    ✕
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {(err('items') ?? err('grams')) && (
            <p role="alert" className="mb-3 text-sm text-danger">
              {err('items') ?? err('grams')}
            </p>
          )}
          <FoodPicker onPick={addFood} />
        </Card>

        <div className="flex flex-col gap-2">
          {perServing && (
            <NutrientSummary
              title={t('recipes.editor.perServingTitle')}
              nutrients={perServing}
              testId="recipe-per-serving"
            />
          )}
          <NutrientSummary title={t('recipes.editor.totalTitle')} nutrients={totals} />
          <p className="text-sm text-muted">
            {t('recipes.editor.totalWeight', {
              grams: formatNumber(recipeTotalGrams(complete), { maximumFractionDigits: 1 }),
            })}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={saving} className="flex-1">
            {t('recipes.editor.save')}
          </Button>
          <Button variant="secondary" onClick={() => void navigate(RECIPES_PATH)}>
            {t('common.cancel')}
          </Button>
          {recipe && (
            <Button variant="danger" onClick={() => setConfirmDelete(true)}>
              {t('recipes.editor.delete')}
            </Button>
          )}
        </div>
      </form>

      {recipe && (
        <Dialog
          open={confirmDelete}
          onClose={() => setConfirmDelete(false)}
          title={t('recipes.editor.deleteConfirmTitle')}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirmDelete(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="danger"
                onClick={async () => {
                  await session.repo('recipes').softDelete(recipe.id);
                  toast.show({ message: t('recipes.editor.deleted') });
                  void navigate(RECIPES_PATH, { replace: true });
                }}
              >
                {t('common.delete')}
              </Button>
            </>
          }
        >
          <p>{t('recipes.editor.deleteConfirmText', { name: recipe.name })}</p>
        </Dialog>
      )}
    </div>
  );
}
