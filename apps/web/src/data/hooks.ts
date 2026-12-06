import { useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { AiQueueItem } from './db';
import type { SyncStatus } from './engine';
import type { Repository } from './repository';
import { sessionManager, type DataSession } from './session';
import type { SyncedCollection } from './types';

/** The signed-in user's data session, or null when signed out. */
export function useDataSession(): DataSession | null {
  const manager = sessionManager();
  return useSyncExternalStore(
    (listener) => manager.subscribe(listener),
    () => manager.get(),
    () => null,
  );
}

/** Repository for a collection, or null when signed out. */
export function useRepo<C extends SyncedCollection>(collection: C): Repository<C> | null {
  const session = useDataSession();
  return session ? session.repo(collection) : null;
}

/**
 * Reactive read from Dexie: re-runs `query` whenever the underlying tables change.
 * Returns undefined while loading or when signed out.
 *
 * ```ts
 * const entries = useLiveRecords('log_entries', (r) => r.byIndex('date', day), [day]);
 * ```
 */
export function useLiveRecords<C extends SyncedCollection, T>(
  collection: C,
  query: (repo: Repository<C>) => Promise<T> | T,
  deps: unknown[] = [],
): T | undefined {
  const session = useDataSession();
  return useLiveQuery(
    () => (session ? query(session.repo(collection)) : undefined),

    [session, collection, ...deps],
  );
}

/** One record by id (live). undefined while loading, missing, deleted or signed out. */
export function useRecord<C extends SyncedCollection>(collection: C, id: string | undefined) {
  return useLiveRecords(collection, (repo) => (id ? repo.get(id) : undefined), [id]);
}

/** Sync status for the header indicator: `{ online, pending, lastSyncedAt, error }`. */
export function useSyncStatus(): SyncStatus {
  const manager = sessionManager();
  return useSyncExternalStore(
    (listener) => manager.subscribeStatus(listener),
    () => manager.getStatus(),
    () => manager.getStatus(),
  );
}

/** Live list of AI queue items (oldest first); empty when signed out. */
export function useAiQueue(): AiQueueItem[] {
  const session = useDataSession();
  return (
    useLiveQuery(
      () => (session ? session.db.ai_queue.orderBy('created_at').toArray() : []),
      [session],
    ) ?? []
  );
}
