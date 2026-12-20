import { useEffect, useState } from 'react';
import type { MealieRecipeSummary } from '@sumlife/shared';
import { Button, EmptyState, Input, Spinner } from '../../components/ui';
import { formatNumber, t } from '../../i18n';
import { searchMealieRecipes } from './mealieApi';
import { MealieImage } from './MealieImage';

const PER_PAGE = 20;
const DEBOUNCE_MS = 300;

type State =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; items: MealieRecipeSummary[]; total: number; page: number; pages: number };

function errorMessage(err: unknown): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return t('mealie.offline');
  const message =
    err && typeof err === 'object' && 'message' in err ? String(err.message) : t('mealie.error');
  // PocketBase SDK errors carry the server's German message; network errors an English one
  return /[äöüß]|Mealie|Rezept/.test(message) ? message : t('mealie.error');
}

/** Search and list of the recipes in Mealie (ADR-0088); a tap opens one (`onOpen`). */
export function MealieRecipesPanel({ onOpen }: { onOpen: (recipe: MealieRecipeSummary) => void }) {
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [attempt, setAttempt] = useState(0);
  // the answer for one request key (query + attempt); a newer key shows the spinner
  const key = `${attempt}|${debounced}`;
  const [loaded, setLoaded] = useState<{ key: string; state: State } | null>(null);
  const state: State = loaded && loaded.key === key ? loaded.state : { kind: 'loading' };
  const setState = (next: State) => setLoaded({ key, state: next });
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const controller = new AbortController();
    const requestKey = `${attempt}|${debounced}`;
    searchMealieRecipes(debounced, 1, PER_PAGE, controller.signal).then(
      (list) =>
        setLoaded({
          key: requestKey,
          state: {
            kind: 'ready',
            items: list.items,
            total: list.total,
            page: list.page,
            pages: list.total_pages,
          },
        }),
      (err: unknown) => {
        if (!controller.signal.aborted) {
          setLoaded({ key: requestKey, state: { kind: 'error', message: errorMessage(err) } });
        }
      },
    );
    return () => controller.abort();
  }, [debounced, attempt]);

  const loadMore = async () => {
    if (state.kind !== 'ready') return;
    setLoadingMore(true);
    try {
      const next = await searchMealieRecipes(debounced, state.page + 1, PER_PAGE);
      setState({
        kind: 'ready',
        items: [
          ...state.items,
          ...next.items.filter((i) => !state.items.some((s) => s.id === i.id)),
        ],
        total: next.total,
        page: next.page,
        pages: next.total_pages,
      });
    } catch (err) {
      setState({ kind: 'error', message: errorMessage(err) });
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Input
        type="search"
        label={t('mealie.searchLabel')}
        placeholder={t('mealie.searchPlaceholder')}
        value={query}
        maxLength={100}
        onChange={(e) => setQuery(e.target.value)}
      />
      {state.kind === 'loading' ? (
        <div className="flex justify-center py-8" role="status" aria-label={t('mealie.loading')}>
          <Spinner />
        </div>
      ) : state.kind === 'error' ? (
        <div className="flex flex-col items-start gap-2" role="alert">
          <p className="text-sm text-danger">{state.message}</p>
          <Button variant="secondary" onClick={() => setAttempt((a) => a + 1)}>
            {t('mealie.retry')}
          </Button>
        </div>
      ) : state.items.length === 0 ? (
        <EmptyState
          title={t('mealie.emptyTitle')}
          description={debounced ? t('mealie.emptyText') : t('mealie.emptyAllText')}
        />
      ) : (
        <>
          <ul className="flex flex-col gap-2" aria-label={t('mealie.listLabel')}>
            {state.items.map((r) => (
              <li
                key={r.id}
                className="relative flex min-h-tap items-center gap-3 rounded-card border border-border bg-surface p-2 hover:bg-surface-2"
              >
                <MealieImage
                  id={r.id}
                  hasImage={r.image}
                  size="tiny"
                  className="size-14 shrink-0"
                />
                <div className="flex min-w-0 flex-col">
                  <button
                    type="button"
                    onClick={() => onOpen(r)}
                    aria-label={t('mealie.openLabel', { name: r.name })}
                    className="text-left font-medium break-words after:absolute after:inset-0"
                  >
                    {r.name}
                  </button>
                  <span className="text-sm text-muted">
                    {[
                      r.yield_text ||
                        t('mealie.servingsShort', { servings: formatNumber(r.servings) }),
                      r.total_time,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted">
            {t('mealie.count', { shown: state.items.length, total: state.total })}
          </p>
          {state.page < state.pages && (
            <Button variant="secondary" loading={loadingMore} onClick={() => void loadMore()}>
              {t('mealie.more')}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
