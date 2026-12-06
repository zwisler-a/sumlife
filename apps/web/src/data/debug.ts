import { enqueueAi } from './aiQueue';
import type { AiQueueKind } from './db';
import type { SessionManager } from './session';
import type { SyncedCollection } from './types';

/**
 * `window.__sumlife`: a small handle for e2e tests and debugging in the browser console
 * (e.g. `await __sumlife.repo('log_entries').query()`). It exposes nothing the page could not
 * already read from IndexedDB itself (see the pending T03 sync-engine ADR).
 */
export type DebugHandle = {
  userId: () => string | null;
  repo: (collection: SyncedCollection) => unknown;
  syncNow: () => Promise<void>;
  status: () => unknown;
  realtimeActive: () => boolean;
  signOut: () => Promise<void>;
  enqueueAi: (kind: AiQueueKind, payload: unknown) => Promise<string>;
  aiQueue: () => Promise<unknown[]>;
};

declare global {
  interface Window {
    __sumlife?: DebugHandle;
  }
}

export function installDebugHandle(
  manager: SessionManager,
  signOut: () => Promise<void>,
): void {
  if (typeof window === 'undefined') return;
  const session = () => {
    const current = manager.get();
    if (!current) throw new Error('not signed in');
    return current;
  };
  window.__sumlife = {
    userId: () => manager.get()?.userId ?? null,
    repo: (collection) => session().repo(collection),
    syncNow: () => session().engine.syncNow(),
    status: () => manager.getStatus(),
    realtimeActive: () => manager.get()?.engine.realtimeActive ?? false,
    signOut,
    enqueueAi: async (kind, payload) => {
      const current = session();
      const id = await enqueueAi(current.db, kind, payload);
      void current.ai.process();
      return id;
    },
    aiQueue: () => session().db.ai_queue.orderBy('created_at').toArray(),
  };
}
