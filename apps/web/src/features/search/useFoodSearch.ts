// Food search data layer (T04). UI lives in the logging feature (T07); this hook only fetches.
import type { FoodRecord } from '@sumlife/shared';
import { ClientResponseError } from 'pocketbase';
import { useEffect, useState } from 'react';
import { searchFoods, searchOffProducts } from '../../api/sumlife';
import { t } from '../../i18n';

export type FoodSearchSource = 'catalog' | 'off';

export type FoodSearchState = {
  status: 'idle' | 'loading' | 'success' | 'error';
  query: string;
  results: FoodRecord[];
  /** German error message for the UI, null unless status is "error". */
  error: string | null;
};

export type FoodSearchOptions = {
  /** "catalog" = /foods/search (default), "off" = Open Food Facts product search. */
  source?: FoodSearchSource;
  limit?: number;
  /** Delay before a request is sent while the user is typing (default 150 ms). */
  debounceMs?: number;
};

const IDLE: FoodSearchState = { status: 'idle', query: '', results: [], error: null };

/** Maps a failed request to a German message. */
export function searchErrorMessage(err: unknown, source: FoodSearchSource): string {
  // The catalog search UIs also rank the foods stored on this device (own + logged, ADR-0055),
  // so offline they say that only those are searched; Open Food Facts has no local fallback.
  const offline = source === 'off' ? t('search.offline') : t('search.offlineLocal');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return offline;
  if (err instanceof ClientResponseError) {
    if (err.status === 0) return offline;
    if (source === 'off' && err.status === 503) return t('search.offUnavailable');
  }
  return t('search.error');
}

/** Runs one search request for `source`. */
export function runFoodSearch(
  query: string,
  options: { source?: FoodSearchSource; limit?: number; signal?: AbortSignal } = {},
): Promise<FoodRecord[]> {
  return options.source === 'off'
    ? searchOffProducts(query, options.signal)
    : searchFoods(query, options.limit, options.signal);
}

/**
 * Debounced, cancellable food search. Only the latest query's results are kept; an empty query
 * is "idle".
 */
export function useFoodSearch(query: string, options: FoodSearchOptions = {}): FoodSearchState {
  const { source = 'catalog', limit, debounceMs = 150 } = options;
  const trimmed = query.trim();
  const key = `${source}|${limit ?? ''}|${trimmed}`;
  const [settled, setSettled] = useState<(FoodSearchState & { key: string }) | null>(null);

  useEffect(() => {
    if (!trimmed) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      runFoodSearch(trimmed, { source, limit, signal: controller.signal }).then(
        (results) => {
          if (controller.signal.aborted) return;
          setSettled({ key, status: 'success', query: trimmed, results, error: null });
        },
        (err: unknown) => {
          if (controller.signal.aborted) return;
          if (err instanceof ClientResponseError && err.isAbort) return;
          setSettled({
            key,
            status: 'error',
            query: trimmed,
            results: [],
            error: searchErrorMessage(err, source),
          });
        },
      );
    }, debounceMs);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, trimmed, source, limit, debounceMs]);

  if (!trimmed) return IDLE;
  if (settled?.key === key) {
    const { key: _key, ...state } = settled;
    return state;
  }
  // new query in flight: keep showing the previous results to avoid flicker
  return { status: 'loading', query: trimmed, results: settled?.results ?? [], error: null };
}
