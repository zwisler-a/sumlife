import { useMemo, useState } from 'react';
import { rankFoods, type FoodRecord, type LogEntryRecord } from '@sumlife/shared';
import { Button, Input, Spinner } from '../../components/ui';
import { t } from '../../i18n';
import { useFoodSearch } from '../search/useFoodSearch';
import { useLocalFoods } from './data';
import { useNumbersVisible } from '../numbers/useNumbersVisible';
import { useDietPrefs } from '../flags/useDietPrefs';
import { ConflictBadge } from '../flags/FoodFlags';

export type SearchPanelProps = {
  latest: LogEntryRecord[] | undefined;
  onSelect: (food: FoodRecord) => void;
};

/**
 * "Suche" tab (LOG-1): local foods (own + cached) are ranked instantly while typing; server
 * results (catalog, own → recently used → catalog) are merged below without duplicates.
 * Open Food Facts can be searched on demand (DB-1).
 */
export function SearchPanel({ latest, onSelect }: SearchPanelProps) {
  const [query, setQuery] = useState('');
  const [offQuery, setOffQuery] = useState('');
  const localFoods = useLocalFoods();
  const server = useFoodSearch(query, { limit: 25 });
  const off = useFoodSearch(offQuery, { source: 'off', debounceMs: 0 });

  const recentIds = useMemo(() => new Set((latest ?? []).map((e) => e.food)), [latest]);
  const local = useMemo(() => {
    if (!localFoods || !query.trim()) return [];
    return rankFoods(query, localFoods, {
      isOwn: (f) => f.owner !== '',
      isRecent: (f) => recentIds.has(f.id),
      limit: 8,
    });
  }, [localFoods, query, recentIds]);
  const remote = useMemo(() => {
    const seen = new Set(local.map((f) => f.id));
    return server.results.filter((f) => !seen.has(f.id));
  }, [server.results, local]);
  const offResults = useMemo(() => {
    const seen = new Set([...local, ...remote].map((f) => f.id));
    return off.results.filter((f) => !seen.has(f.id));
  }, [off.results, local, remote]);

  const trimmed = query.trim();
  const offActive = offQuery !== '' && offQuery === trimmed;
  const nothing =
    trimmed !== '' &&
    server.status !== 'loading' &&
    local.length === 0 &&
    remote.length === 0 &&
    !(offActive && off.status === 'loading');

  return (
    <div className="flex flex-col gap-4">
      <Input
        label={t('logging.search.label')}
        type="search"
        value={query}
        placeholder={t('logging.search.placeholder')}
        autoComplete="off"
        enterKeyHint="search"
        onChange={(e) => setQuery(e.target.value)}
      />
      {!trimmed && <p className="text-sm text-muted">{t('logging.search.hint')}</p>}
      {local.length > 0 && (
        <ResultList title={t('logging.search.localTitle')} foods={local} onSelect={onSelect} />
      )}
      {remote.length > 0 && (
        <ResultList title={t('logging.search.serverTitle')} foods={remote} onSelect={onSelect} />
      )}
      {trimmed && server.status === 'loading' && remote.length === 0 && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Spinner size="sm" /> {t('logging.search.loading')}
        </p>
      )}
      {trimmed && server.status === 'error' && (
        <p role="status" className="text-sm text-muted">
          {server.error}
        </p>
      )}
      {nothing && server.status !== 'error' && (
        <p className="text-sm text-muted">{t('logging.search.empty')}</p>
      )}
      {offActive && offResults.length > 0 && (
        <ResultList title={t('logging.search.offTitle')} foods={offResults} onSelect={onSelect} />
      )}
      {offActive && off.status === 'error' && (
        <p role="status" className="text-sm text-muted">
          {off.error}
        </p>
      )}
      {trimmed.length >= 2 && !offActive && server.status !== 'error' && (
        <Button variant="ghost" className="self-start" onClick={() => setOffQuery(trimmed)}>
          {t('logging.search.searchOff')}
        </Button>
      )}
      {offActive && off.status === 'loading' && <Spinner size="sm" />}
    </div>
  );
}

function ResultList({
  title,
  foods,
  onSelect,
}: {
  title: string;
  foods: FoodRecord[];
  onSelect: (food: FoodRecord) => void;
}) {
  const numbers = useNumbersVisible();
  const prefs = useDietPrefs();
  return (
    <section aria-label={title}>
      <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{title}</h3>
      <ul className="divide-y divide-border rounded-xl border border-border">
        {foods.map((food) => (
          <li key={food.id}>
            <button
              type="button"
              onClick={() => onSelect(food)}
              className="flex min-h-tap w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-surface-2"
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">{food.name_de}</span>
                {food.brand && (
                  <span className="block truncate text-sm text-muted">{food.brand}</span>
                )}
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <ConflictBadge food={food} prefs={prefs} />
                {numbers && (
                  <span className="text-sm text-muted">
                    {t('logging.search.per100', {
                      kcal: Math.round(food.nutrients_per_100.kcal),
                      unit: food.base_unit,
                    })}
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
