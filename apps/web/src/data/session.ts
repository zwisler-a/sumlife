import Dexie from 'dexie';
import type PocketBase from 'pocketbase';
import { AiQueueProcessor } from './aiQueue';
import { dbName, openUserDb, type SumlifeDb } from './db';
import { SyncEngine, type SyncStatus } from './engine';
import { PocketBaseRemote, type SyncRemote } from './remote';
import { createRepoFactory, type RepoFactory } from './repository';
import { SYNCED_COLLECTIONS } from './types';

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
 * the user's DB and starts syncing. When the auth store becomes empty it only stops syncing and
 * keeps the local DB (ADR-0044): the store is also cleared when the server rejects the token
 * (password changed elsewhere, sessions ended by the admin, token expired), and the local DB may
 * hold unsynced changes. Local data is deleted only by `purge()` (an explicit sign-out) or when a
 * different user signs in on this device.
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
   * Switches to `userId` (null = signed out). Signing out keeps the local data; signing in as a
   * different user deletes every other user's local database first. Resolves when done.
   */
  setUser(userId: string | null): Promise<void> {
    this.transition = this.transition.then(async () => {
      if (this.current?.userId === userId) return;
      await this.close();
      if (!userId) return;
      await deleteDatabases((name) => name !== dbName(userId));
      this.open(userId);
    });
    return this.transition;
  }

  /**
   * Explicit sign-out: stops syncing and deletes all local Sumlife databases (including data
   * kept from a rejected session). Unsynced changes are lost, so the UI confirms first.
   */
  purge(): Promise<void> {
    this.transition = this.transition.then(async () => {
      await this.close();
      await deleteDatabases(() => true);
    });
    return this.transition;
  }

  /** Records with local changes the server does not have yet (dirty rows of all collections). */
  async dirtyCount(): Promise<number> {
    const session = this.current;
    if (!session) return 0;
    const counts = await Promise.all(
      SYNCED_COLLECTIONS.map((c) => session.db.records(c).where('dirty').equals(1).count()),
    );
    return counts.reduce((sum, n) => sum + n, 0);
  }

  /** Changes that exist only on this device: dirty records plus unfinished AI queue items. */
  async unsyncedCount(): Promise<number> {
    const session = this.current;
    if (!session) return 0;
    const [dirty, ai] = await Promise.all([
      this.dirtyCount(),
      session.db.ai_queue.where('status').anyOf('pending', 'processing', 'error').count(),
    ]);
    return dirty + ai;
  }

  /** Runs a push through the sync engine now, waiting at most `timeoutMs`. */
  private async pushNow(session: DataSession, timeoutMs: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      session.engine.push(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
    clearTimeout(timer);
  }

  /**
   * Before an explicit sign-out (ADR-0045): tries to push the pending changes now, waiting at most
   * `timeoutMs`, then returns what is still unsynced. Offline, with a failing push or with
   * unfinished AI queue items the result stays above 0 and the UI must confirm before `purge()`.
   */
  async pushAndCountUnsynced(timeoutMs = 5000): Promise<number> {
    const session = this.current;
    if (!session) return 0;
    if ((await this.unsyncedCount()) === 0) return 0;
    await this.pushNow(session, timeoutMs);
    return this.unsyncedCount();
  }

  /**
   * Before a server-built export (ADR-0059): pushes dirty records now, waiting at most
   * `timeoutMs`, and returns how many are still not on the server (offline, failing or slow
   * push). The export then lacks exactly those records.
   */
  async pushAndCountDirty(timeoutMs = 10_000): Promise<number> {
    const session = this.current;
    if (!session) return 0;
    if ((await this.dirtyCount()) === 0) return 0;
    await this.pushNow(session, timeoutMs);
    return this.dirtyCount();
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

  private async close(): Promise<void> {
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
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

/** Deletes the local `sumlife-*` databases for which `remove` returns true. */
async function deleteDatabases(remove: (name: string) => boolean): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const names = await Dexie.getDatabaseNames();
    await Promise.all(
      names.filter((n) => n.startsWith('sumlife-') && remove(n)).map((n) => Dexie.delete(n)),
    );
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
 * Explicit sign-out: clears the auth store, stops syncing and deletes the local databases.
 * Unsynced changes are lost — callers call `pushAndCountUnsynced()` first and confirm when it
 * is above 0 (ADR-0044, ADR-0045).
 */
export async function signOut(pb: PocketBase): Promise<void> {
  pb.authStore.clear();
  await sessionManager().purge();
}
