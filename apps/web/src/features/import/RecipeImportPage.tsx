import { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { ClientResponseError } from 'pocketbase';
import type { FoodRecord } from '@sumlife/shared';
import { importRecipeFromUrl } from '../../api/sumlife';
import { Button, Card, Input, NumberField, Spinner, useToast } from '../../components/ui';
import { useDataSession } from '../../data';
import { t } from '../../i18n';
import { useLocalFoods } from '../logging/data';
import { FoodPicker, RECIPES_PATH, recipeEditPath, saveRecipe } from '../recipes';
import {
  confirmedItems,
  findCandidates,
  initialRows,
  selectFood,
  withCandidates,
  type IngredientRow,
} from './recipeImport';

type Draft = { name: string; yield_servings: number | null; source_url: string };

function errorMessage(error: unknown): string {
  if (error instanceof ClientResponseError) {
    if (error.status === 0) return t('imports.recipe.offline');
    const message = (error.response as { message?: unknown } | undefined)?.message;
    if (typeof message === 'string' && message.trim()) return message;
  }
  return t('imports.recipe.error');
}

/** Rezepte → Aus Webadresse importieren (DB-6): URL → draft → confirm food matches → recipe. */
export default function RecipeImportPage() {
  const id = useId();
  const session = useDataSession();
  const localFoods = useLocalFoods();
  const toast = useToast();
  const navigate = useNavigate();
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [rows, setRows] = useState<IngredientRow[]>([]);
  const [picking, setPicking] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const updateRow = (key: string, fn: (row: IngredientRow) => IngredientRow) =>
    setRows((list) => list.map((r) => (r.key === key ? fn(r) : r)));

  const load = async (e: FormEvent) => {
    e.preventDefault();
    setLoadError(null);
    if (!url.trim()) {
      setLoadError(t('imports.recipe.error'));
      return;
    }
    setLoading(true);
    try {
      const result = await importRecipeFromUrl(url.trim());
      const initial = initialRows(result.ingredients);
      setDraft({
        name: result.name,
        yield_servings: result.yield_servings,
        source_url: result.source_url,
      });
      setRows(initial);
      // one search after the other (the PocketBase client cancels parallel identical requests)
      for (const row of initial) {
        const candidates = await findCandidates(
          row.parsed,
          localFoods ?? [],
          session?.userId ?? '',
        );
        updateRow(row.key, (r) => withCandidates(r, candidates));
      }
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  const save = async () => {
    if (!draft || !session) return;
    setSaveError(null);
    if (!draft.name.trim()) return setSaveError(t('imports.recipe.nameMissing'));
    if (draft.yield_servings === null || draft.yield_servings < 1) {
      return setSaveError(t('imports.recipe.yieldInvalid'));
    }
    const items = confirmedItems(rows);
    if (items.length === 0) return setSaveError(t('imports.recipe.noneConfirmed'));
    setSaving(true);
    try {
      const recipe = await saveRecipe(session.repo, {
        name: draft.name,
        yield_servings: draft.yield_servings,
        items,
        source_url: draft.source_url,
      });
      toast.show({ message: t('imports.recipe.saved', { name: recipe.name }), variant: 'success' });
      void navigate(recipeEditPath(recipe.id));
    } catch {
      setSaveError(t('imports.recipe.saveError'));
    } finally {
      setSaving(false);
    }
  };

  const confirmedCount = confirmedItems(rows).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link to={RECIPES_PATH} className="text-sm text-primary underline">
          {t('imports.recipe.back')}
        </Link>
        <h1 className="text-2xl font-bold">{t('imports.recipe.title')}</h1>
      </div>
      {!draft ? (
        <>
          <p className="text-sm text-muted">{t('imports.recipe.intro')}</p>
          <Card>
            <form className="flex flex-col gap-3" onSubmit={(e) => void load(e)} noValidate>
              <Input
                type="url"
                inputMode="url"
                label={t('imports.recipe.url')}
                placeholder={t('imports.recipe.urlPlaceholder')}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                error={loadError ?? undefined}
                autoComplete="off"
              />
              <Button type="submit" loading={loading} className="self-start">
                {t('imports.recipe.load')}
              </Button>
            </form>
          </Card>
        </>
      ) : (
        <>
          <Card>
            <div className="flex flex-col gap-3">
              <Input
                label={t('imports.recipe.name')}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
              <NumberField
                label={t('imports.recipe.yield')}
                decimals={0}
                min={1}
                max={100}
                value={draft.yield_servings}
                onChange={(v) => setDraft({ ...draft, yield_servings: v })}
              />
              <p className="truncate text-sm text-muted">
                {t('imports.recipe.source', { url: draft.source_url })}
              </p>
            </div>
          </Card>
          <Card title={t('imports.recipe.ingredients')}>
            <p className="mb-3 text-sm text-muted">{t('imports.recipe.ingredientsHint')}</p>
            <ol className="flex flex-col gap-4" data-testid="import-ingredients">
              {rows.map((row) => (
                <IngredientEditor
                  key={row.key}
                  row={row}
                  idPrefix={`${id}-${row.key}`}
                  picking={picking === row.key}
                  onPickToggle={() => setPicking((p) => (p === row.key ? null : row.key))}
                  onSelect={(food) => {
                    updateRow(row.key, (r) => selectFood(r, food));
                    setPicking(null);
                  }}
                  onGrams={(grams) =>
                    updateRow(row.key, (r) => ({ ...r, grams, gramsEdited: true }))
                  }
                />
              ))}
            </ol>
          </Card>
          <p className="text-sm" data-testid="import-confirmed">
            {t('imports.recipe.confirmed', { count: confirmedCount, total: rows.length })}
          </p>
          {saveError && (
            <p role="alert" className="text-sm text-danger">
              {saveError}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button loading={saving} disabled={loading} onClick={() => void save()}>
              {t('imports.recipe.save')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setDraft(null);
                setRows([]);
                setSaveError(null);
              }}
            >
              {t('imports.recipe.restart')}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function foodLabel(food: FoodRecord): string {
  return food.brand ? `${food.name_de} (${food.brand})` : food.name_de;
}

function IngredientEditor({
  row,
  idPrefix,
  picking,
  onPickToggle,
  onSelect,
  onGrams,
}: {
  row: IngredientRow;
  idPrefix: string;
  picking: boolean;
  onPickToggle: () => void;
  onSelect: (food: FoodRecord | null) => void;
  onGrams: (grams: number | null) => void;
}) {
  const selectId = `${idPrefix}-food`;
  const candidates = row.candidates;
  const missingGrams = row.foodId !== '' && (row.grams === null || row.grams <= 0);
  return (
    <li
      className="flex flex-col gap-2 border-b border-border pb-4 last:border-0"
      data-testid="import-row"
    >
      <p className="font-medium">{row.parsed.text}</p>
      {candidates === undefined ? (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Spinner size="sm" /> {t('imports.recipe.searching')}
        </p>
      ) : (
        <div className="flex flex-col gap-1">
          <label htmlFor={selectId} className="text-sm font-medium">
            {t('imports.recipe.food', { text: row.parsed.text })}
          </label>
          <select
            id={selectId}
            value={row.foodId}
            onChange={(e) => onSelect(candidates.find((c) => c.id === e.target.value) ?? null)}
            className="min-h-tap w-full rounded-xl border border-border bg-surface px-3 text-base text-fg focus-visible:outline-2 focus-visible:outline-focus"
          >
            <option value="">{t('imports.recipe.skip')}</option>
            {candidates.map((food) => (
              <option key={food.id} value={food.id}>
                {foodLabel(food)}
              </option>
            ))}
          </select>
          {candidates.length === 0 && (
            <p className="text-sm text-muted">{t('imports.recipe.noMatch')}</p>
          )}
        </div>
      )}
      {row.foodId !== '' && (
        <NumberField
          label={t('imports.recipe.grams')}
          unit="g"
          decimals={1}
          min={0}
          max={10000}
          value={row.grams}
          onChange={onGrams}
          error={missingGrams ? t('imports.recipe.gramsMissing') : undefined}
        />
      )}
      <Button variant="ghost" className="self-start" onClick={onPickToggle} aria-expanded={picking}>
        {t('imports.recipe.search')}
      </Button>
      {picking && <FoodPicker limit={8} onPick={(food) => onSelect(food)} />}
    </li>
  );
}
