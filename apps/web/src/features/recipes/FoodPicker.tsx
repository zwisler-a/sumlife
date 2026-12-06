import { useId, useState } from 'react';
import { rankFoods, type FoodRecord } from '@sumlife/shared';
import { Input, Spinner, cn } from '../../components/ui';
import { useDataSession, useLiveRecords } from '../../data';
import { formatNumber, t } from '../../i18n';
import { useFoodSearch } from '../search/useFoodSearch';
import { useNumbersVisible } from '../numbers/useNumbersVisible';

export type FoodPickerProps = {
  onPick: (food: FoodRecord) => void;
  /** Max results shown. */
  limit?: number;
};

/**
 * Merges local and server results: the user's own custom foods (from Dexie, so they work offline
 * and right after creation) come first, then server results; without a server answer (offline or
 * error) other locally cached foods fill in.
 */
export function mergeFoodResults(
  query: string,
  local: readonly FoodRecord[],
  server: readonly FoodRecord[],
  userId: string,
  serverAvailable: boolean,
  limit = 20,
): FoodRecord[] {
  const isOwn = (f: FoodRecord) => f.owner === userId;
  const own = rankFoods(query, local.filter(isOwn), { isOwn });
  const seen = new Set(own.map((f) => f.id));
  const rest = serverAvailable
    ? server
    : rankFoods(
        query,
        local.filter((f) => !isOwn(f)),
        {},
      );
  const merged = [...own];
  for (const food of rest) {
    if (seen.has(food.id) || food.deleted) continue;
    seen.add(food.id);
    merged.push(food);
  }
  return merged.slice(0, limit);
}

/** Food search for picking recipe ingredients (own foods first). */
export function FoodPicker({ onPick, limit = 15 }: FoodPickerProps) {
  const [query, setQuery] = useState('');
  const listId = useId();
  const session = useDataSession();
  const search = useFoodSearch(query, { limit });
  const numbers = useNumbersVisible();
  const local = useLiveRecords('foods', (repo) => repo.query(), []) ?? [];
  const trimmed = query.trim();
  const results = trimmed
    ? mergeFoodResults(
        trimmed,
        local,
        search.results,
        session?.userId ?? '',
        search.status !== 'error',
        limit,
      )
    : [];

  return (
    <div className="flex flex-col gap-2">
      <Input
        type="search"
        label={t('recipes.picker.search')}
        placeholder={t('recipes.picker.placeholder')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoComplete="off"
        aria-controls={listId}
      />
      {search.status === 'loading' && results.length === 0 && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Spinner size="sm" /> {t('recipes.picker.loading')}
        </p>
      )}
      {search.status === 'error' && <p className="text-sm text-muted">{search.error}</p>}
      {trimmed && search.status === 'success' && results.length === 0 && (
        <p className="text-sm text-muted">{t('recipes.picker.noResults')}</p>
      )}
      <ul id={listId} aria-label={t('recipes.picker.results')} className="flex flex-col gap-1">
        {results.map((food) => {
          const own = food.owner !== '' && food.owner === session?.userId;
          const label = food.brand ? `${food.name_de} (${food.brand})` : food.name_de;
          return (
            <li key={food.id}>
              <button
                type="button"
                onClick={() => {
                  onPick(food);
                  setQuery('');
                }}
                aria-label={t('recipes.picker.add', { name: label })}
                className={cn(
                  'flex min-h-tap w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left',
                  'bg-surface-2 hover:bg-surface',
                )}
              >
                <span className="flex flex-col">
                  <span className="font-medium">
                    {label}
                    {own && (
                      <span className="ml-2 rounded-full bg-primary px-2 text-xs text-primary-fg">
                        {t('recipes.picker.own')}
                      </span>
                    )}
                  </span>
                  {numbers && (
                    <span className="text-sm text-muted">
                      {t('recipes.picker.per100', {
                        kcal: formatNumber(Math.round(food.nutrients_per_100.kcal)),
                        unit: food.base_unit,
                      })}
                    </span>
                  )}
                </span>
                <span aria-hidden="true" className="text-xl">
                  +
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
