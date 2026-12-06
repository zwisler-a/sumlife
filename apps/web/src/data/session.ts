import Dexie from 'dexie';
import type PocketBase from 'pocketbase';
import { AiQueueProcessor } from './aiQueue';
import { deleteUserDb, openUserDb, type SumlifeDb } from './db';
import { SyncEngine, type SyncStatus } from './engine';
import { PocketBaseRemote, type SyncRemote } from './remote';
import { createRepoFactory, type RepoFactory } from './repository';

/** Everything bound to the signed-in user: local DB, repositories, sync engine, AI queue. */
export type DataSession = {
  userId: string;
  db: SumlifeDb;
  repo: RepoFactory;
  engine: SyncEngine;
  ai: AiQueueProcessor;
};

export type SessionFactory = (userId: string) => DataSession;

/** Default session: Dexie DB `sumlife-<userId>` synced to PocketBase. */
export function createSession(userId: string, remote: SyncRemote): DataSession {
  const db = openUserDb(userId);
  const engine = new SyncEngine({ db, userId, remote });
  const ai = new AiQueueProcessor(db);
  return { userId, db, repo: createRepoFactory(db, userId), engine, ai };
}

function browserOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

const signedOutStatus = (): SyncStatus => ({
  online: browserOnline(),
  pending: 0,
  lastSyncedAt: null,
  error: null,
  syncing: false,
});

/**
 * Follows the PocketBase auth store: on sign-in (or app start with a stored session) it opens
 * the user's DB and starts syncing; on sign-out it stops syncing and deletes the local DB.
 * An expired token keeps the session (offline use); pushes then report an auth error.
 */
export class SessionManager {
  private current: DataSession | null = null;
  private listeners = new Set<() => void>();
  private statusListeners = new Set<() => void>();
  private status: SyncStatus = signedOutStatus();
  private unsubscribeEngine: (() => void) | undefined;
  private transition: Promise<void> = Promise.resolve();
  private initialized = false;
  private readonly onConnectivity = () => {
    if (!this.current) this.setStatus(signedOutStatus());
  };

  constructor(private readonly factory: SessionFactory) {}

  get(): DataSession | null {
    return this.current;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getStatus(): SyncStatus {
    return this.status;
  }

  subscribeStatus(listener: () => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  private setStatus(status: SyncStatus): void {
    this.status = status;
    for (const listener of this.statusListeners) listener();
  }

  /** Binds to an auth store. Idempotent. */
  init(pb: PocketBase): void {
    if (this.initialized) return;
    this.initialized = true;
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.onConnectivity);
      window.addEventListener('offline', this.onConnectivity);
    }
    const apply = () => {
      const record = pb.authStore.record;
      const userId = pb.authStore.token && record?.collectionName === 'users' ? record.id : null;
      void this.setUser(userId);
    };
    pb.authStore.onChange(apply);
    apply();
  }

  /**
   * Switches to `userId` (null = signed out). A previous user's local data is deleted.
   * Resolves when the switch is complete.
   */
  setUser(userId: string | null): Promise<void> {
    this.transition = this.transition.then(async () => {
      if (this.current?.userId === userId) return;
      await this.close(true);
      if (userId) this.open(userId);
      else await deleteStaleDatabases();
    });
    return this.transition;
  }

  private open(userId: string): void {
    const session = this.factory(userId);
    this.current = session;
    this.unsubscribeEngine = session.engine.subscribe((status) => this.setStatus(status));
    this.setStatus(session.engine.getStatus());
    session.engine.start();
    void session.ai.process();
    this.notify();
  }

  private async close(deleteData: boolean): Promise<void> {
    const session = this.current;
    if (!session) return;
    this.current = null;
    this.unsubscribeEngine?.();
    this.unsubscribeEngine = undefined;
    this.setStatus(signedOutStatus());
    this.notify();
    session.ai.stop();
    await session.engine.stop();
    session.db.close();
    if (deleteData) await deleteUserDb(session.userId);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

/** Removes leftover `sumlife-*` databases (e.g. a sign-out interrupted by closing the tab). */
async function deleteStaleDatabases(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const names = await Dexie.getDatabaseNames();
    await Promise.all(names.filter((n) => n.startsWith('sumlife-')).map((n) => Dexie.delete(n)));
  } catch {
    // not supported in this browser — nothing to clean up
  }
}

let manager: SessionManager | null = null;

/** The app-wide session manager (created on first use). */
export function sessionManager(): SessionManager {
  manager ??= new SessionManager((userId) => {
    // imported lazily to keep this module free of the PocketBase singleton in tests
    return createSession(userId, new PocketBaseRemote(pbInstance!, userId));
  });
  return manager;
}

let pbInstance: PocketBase | null = null;

/** Starts following the auth store of `pb` (called once by `DataProvider`). */
export function initDataSession(pb: PocketBase): SessionManager {
  pbInstance = pb;
  const m = sessionManager();
  m.init(pb);
  return m;
}

/**
 * Signs out: clears the auth store, stops syncing and deletes the local database.
 * Unpushed changes are lost — callers should warn when `useSyncStatus().pending > 0`.
 */
export async function signOut(pb: PocketBase): Promise<void> {
  pb.authStore.clear();
  await sessionManager().setUser(null);
}
