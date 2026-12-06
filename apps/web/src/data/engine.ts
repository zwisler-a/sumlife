import { liveQuery, type Subscription } from 'dexie';
import { canMarkPushed, isPurgeable, maxCursor, resolveIncoming } from '@sumlife/shared';
import { t } from '../i18n';
import type { SumlifeDb } from './db';
import type { RemoteError } from './remote';
import { toRemoteError, type PageAfter, type RemoteRecord, type SyncRemote } from './remote';
import { SYNCED_COLLECTIONS, type LocalRecord, type SyncedCollection } from './types';

/** Shape returned by `useSyncStatus()` (architecture: `{ online, pending, lastSyncedAt, error }`). */
export type SyncStatus = {
  /** Browser online and server reachable. */
  online: boolean;
  /** Number of local records with unpushed changes. */
  pending: number;
  /** ms timestamp of the last complete push + pull, or null. */
  lastSyncedAt: number | null;
  /** German error message of the last failed sync step (not set for plain offline). */
  error: string | null;
  /** A push or pull is running. */
  syncing: boolean;
};

export type SyncEngineOptions = {
  db: SumlifeDb;
  userId: string;
  remote: SyncRemote;
  collections?: readonly SyncedCollection[];
  /** Periodic full sync (architecture: every 60 s). */
  pullIntervalMs?: number;
  /** Delay between a local write and its push (coalesces bursts). */
  pushDelayMs?: number;
  /** Delay between a realtime event and the pull (coalesces bursts). */
  realtimeDelayMs?: number;
  /** Subscribe to realtime events (default true). */
  realtime?: boolean;
  isOnline?: () => boolean;
  now?: () => number;
};

const SERVER_ONLY_FIELDS = ['collectionId', 'collectionName', 'expand'] as const;
const MAX_RETRY_MS = 60_000;

/** Local row for a server record (clean, known to the server). */
export function fromRemote<C extends SyncedCollection>(record: RemoteRecord): LocalRecord<C> {
  const row: Record<string, unknown> = { ...record, dirty: 0, on_server: 1 };
  for (const field of SERVER_ONLY_FIELDS) delete row[field];
  return row as unknown as LocalRecord<C>;
}

/** Request body for a local row (no local bookkeeping or server-managed fields). */
export function toRequestBody(row: Record<string, unknown>): Record<string, unknown> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { dirty, on_server, created, updated, collectionId, collectionName, expand, ...body } = row;
  return body;
}

function errorMessage(error: RemoteError, fallback: string): string {
  return error.kind === 'auth' ? t('sync.errorAuth') : fallback;
}

/**
 * Sync engine for one signed-in user (docs/architecture.md → "Sync protocol"):
 * push dirty records, pull per collection by `updated` cursor, realtime-triggered pulls,
 * pull on start / reconnect / every 60 s, last-write-wins conflict resolution, soft deletes.
 *
 * All remote work runs through one serial queue, so push and pulls never interleave.
 */
export class SyncEngine {
  readonly db: SumlifeDb;
  readonly userId: string;
  private readonly remote: SyncRemote;
  private readonly collections: readonly SyncedCollection[];
  private readonly opts: Required<
    Pick<SyncEngineOptions, 'pullIntervalMs' | 'pushDelayMs' | 'realtimeDelayMs' | 'realtime'>
  >;
  private readonly isOnline: () => boolean;
  private readonly now: () => number;

  private status: SyncStatus;
  private listeners = new Set<(status: SyncStatus) => void>();
  private errors = new Map<string, string>();
  private reachable = true;
  private running = 0;

  private queue: Promise<void> = Promise.resolve();
  private queued = new Map<string, Promise<void>>();

  private started = false;
  private stopped = false;
  private intervalId: ReturnType<typeof setInterval> | undefined;
  private pushTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryDelay = 1000;
  private realtimeTimers = new Map<SyncedCollection, ReturnType<typeof setTimeout>>();
  private unsubscribeRealtime: (() => void) | undefined;
  private subscribing = false;
  private pendingSubscription: Subscription | undefined;
  private readonly onOnline = () => this.handleOnline();
  private readonly onOffline = () => this.updateStatus();

  constructor(options: SyncEngineOptions) {
    this.db = options.db;
    this.userId = options.userId;
    this.remote = options.remote;
    this.collections = options.collections ?? SYNCED_COLLECTIONS;
    this.opts = {
      pullIntervalMs: options.pullIntervalMs ?? 60_000,
      pushDelayMs: options.pushDelayMs ?? 50,
      realtimeDelayMs: options.realtimeDelayMs ?? 50,
      realtime: options.realtime ?? true,
    };
    this.isOnline =
      options.isOnline ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine));
    this.now = options.now ?? Date.now;
    this.status = {
      online: this.isOnline(),
      pending: 0,
      lastSyncedAt: null,
      error: null,
      syncing: false,
    };
  }

  // ------------------------------------------------------------------ status

  getStatus(): SyncStatus {
    return this.status;
  }

  subscribe(listener: (status: SyncStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private updateStatus(patch: Partial<SyncStatus> = {}): void {
    const next: SyncStatus = {
      ...this.status,
      ...patch,
      online: this.isOnline() && this.reachable,
      error: this.errors.size > 0 ? [...this.errors.values()][0]! : null,
      syncing: this.running > 0,
    };
    const prev = this.status;
    if (
      prev.online === next.online &&
      prev.pending === next.pending &&
      prev.lastSyncedAt === next.lastSyncedAt &&
      prev.error === next.error &&
      prev.syncing === next.syncing
    ) {
      return;
    }
    this.status = next;
    for (const listener of this.listeners) listener(next);
  }

  /** True while realtime subscriptions are active. */
  get realtimeActive(): boolean {
    return this.unsubscribeRealtime !== undefined;
  }

  // ------------------------------------------------------------------ lifecycle

  /** Starts watching local changes, timers, realtime, and runs an initial sync. */
  start(): void {
    if (this.started || this.stopped) return;
    this.started = true;

    this.pendingSubscription = liveQuery(() =>
      Promise.all(this.collections.map((c) => this.db.records(c).where('dirty').equals(1).count())),
    ).subscribe({
      next: (counts) => {
        const pending = counts.reduce((sum, n) => sum + n, 0);
        this.updateStatus({ pending });
        if (pending > 0) this.requestPush();
      },
      error: () => undefined,
    });

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.onOnline);
      window.addEventListener('offline', this.onOffline);
    }
    if (this.opts.pullIntervalMs > 0) {
      this.intervalId = setInterval(() => void this.syncNow(), this.opts.pullIntervalMs);
    }
    void this.syncNow();
    void this.ensureRealtime();
  }

  /** Stops all activity. Resolves once running work has finished. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.onOnline);
      window.removeEventListener('offline', this.onOffline);
    }
    clearInterval(this.intervalId);
    clearTimeout(this.pushTimer);
    clearTimeout(this.retryTimer);
    for (const timer of this.realtimeTimers.values()) clearTimeout(timer);
    this.realtimeTimers.clear();
    this.pendingSubscription?.unsubscribe();
    this.unsubscribeRealtime?.();
    this.unsubscribeRealtime = undefined;
    this.listeners.clear();
    await this.queue;
  }

  private handleOnline(): void {
    this.reachable = true;
    this.updateStatus();
    void this.syncNow();
  }

  private async ensureRealtime(): Promise<void> {
    if (!this.opts.realtime || this.stopped || this.unsubscribeRealtime || this.subscribing) return;
    if (!this.isOnline()) return;
    this.subscribing = true;
    try {
      const unsubscribe = await this.remote.subscribe([...this.collections], {
        onChange: (collection) => this.handleRealtime(collection),
        onReconnect: () => {
          this.reachable = true;
          void this.syncNow();
        },
      });
      if (this.stopped) {
        unsubscribe();
      } else {
        this.unsubscribeRealtime = unsubscribe;
        // close the gap between the last pull and the subscription
        for (const collection of this.collections) void this.pull(collection);
      }
    } catch {
      // retried on the next online event / periodic sync
    } finally {
      this.subscribing = false;
    }
  }

  private handleRealtime(collection: SyncedCollection): void {
    if (this.stopped) return;
    clearTimeout(this.realtimeTimers.get(collection));
    this.realtimeTimers.set(
      collection,
      setTimeout(() => {
        this.realtimeTimers.delete(collection);
        void this.pull(collection);
      }, this.opts.realtimeDelayMs),
    );
  }

  /** Schedules a push soon (called automatically when local records become dirty). */
  requestPush(): void {
    if (this.stopped) return;
    clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => void this.push(), this.opts.pushDelayMs);
  }

  // ------------------------------------------------------------------ queue

  /** Runs `task` after all queued work. A task with the same key that is still queued is reused. */
  private enqueue(key: string, task: () => Promise<void>): Promise<void> {
    const existing = this.queued.get(key);
    if (existing) return existing;
    const run = this.queue.then(async () => {
      this.queued.delete(key);
      if (this.stopped || !this.isOnline()) return;
      this.running++;
      this.updateStatus();
      try {
        await task();
        this.reachable = true;
        this.retryDelay = 1000;
      } catch (error) {
        const err = toRemoteError(error);
        if (err.kind !== 'network') throw err;
        this.reachable = false;
        this.scheduleRetry();
      } finally {
        this.running--;
        this.updateStatus();
      }
    });
    this.queued.set(key, run);
    this.queue = run.catch(() => undefined);
    return run.catch(() => undefined);
  }

  private scheduleRetry(): void {
    if (this.stopped || this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.syncNow();
    }, this.retryDelay);
    this.retryDelay = Math.min(this.retryDelay * 2, MAX_RETRY_MS);
  }

  /** Push all dirty records, then pull every collection. */
  async syncNow(): Promise<void> {
    await Promise.all([this.push(), ...this.collections.map((c) => this.pull(c))]);
    if (this.stopped) return;
    if (this.isOnline() && this.reachable) {
      this.updateStatus({ lastSyncedAt: this.now() });
      if (!this.unsubscribeRealtime) void this.ensureRealtime();
    }
  }

  push(): Promise<void> {
    return this.enqueue('push', () => this.pushAll());
  }

  pull(collection: SyncedCollection): Promise<void> {
    return this.enqueue(`pull:${collection}`, () => this.pullCollection(collection));
  }

  // ------------------------------------------------------------------ push

  private async pushAll(): Promise<void> {
    let failure: string | null = null;
    for (const collection of this.collections) {
      const rows = await this.db.records(collection).where('dirty').equals(1).toArray();
      for (const row of rows) {
        if (this.stopped) return;
        // Cached catalog foods (owner '') are never pushed.
        if (row.owner !== this.userId) continue;
        try {
          await this.pushOne(collection, row);
        } catch (error) {
          const err = toRemoteError(error);
          if (err.kind === 'network') throw err;
          console.warn(`[sync] push ${collection}/${row.id} failed:`, err.message);
          failure = errorMessage(err, t('sync.errorPush'));
        }
      }
    }
    if (failure) this.errors.set('push', failure);
    else this.errors.delete('push');
  }

  private async send(
    collection: SyncedCollection,
    row: LocalRecord<SyncedCollection>,
  ): Promise<RemoteRecord> {
    const body = toRequestBody(row as unknown as Record<string, unknown>);
    if (row.on_server) {
      try {
        return await this.remote.update(collection, row.id, body);
      } catch (error) {
        // purged on the server or never arrived → create it again with the same id
        if (toRemoteError(error).kind !== 'not_found') throw error;
        return this.remote.create(collection, body);
      }
    }
    try {
      return await this.remote.create(collection, body);
    } catch (error) {
      // the server already has it (e.g. the response to an earlier create got lost)
      if (toRemoteError(error).kind !== 'exists') throw error;
      return this.remote.update(collection, row.id, body);
    }
  }

  private async pushOne(
    collection: SyncedCollection,
    row: LocalRecord<SyncedCollection>,
  ): Promise<void> {
    let server: RemoteRecord;
    try {
      server = await this.send(collection, row);
    } catch (error) {
      // LWW: the server has a newer version → accept it.
      if (toRemoteError(error).kind !== 'conflict') throw error;
      server = await this.remote.getOne(collection, row.id);
    }
    const table = this.db.records(collection);
    await this.db.transaction('rw', table, async () => {
      const current = await table.get(row.id);
      if (canMarkPushed(current, row)) {
        await table.put(fromRemote(server));
      } else if (current && !current.on_server) {
        // edited again while the request was in flight: keep it dirty for the next push
        await table.update(row.id, { on_server: 1 } as never);
      }
    });
  }

  // ------------------------------------------------------------------ pull

  private cursorKey(collection: SyncedCollection): string {
    return `cursor:${collection}`;
  }

  private async pullCollection(collection: SyncedCollection): Promise<void> {
    const key = this.cursorKey(collection);
    const cursor = (await this.db.meta.get(key))?.value ?? '';
    let next = cursor;
    try {
      // Keyset pagination (ADR-0046): each next page starts after the last row of the previous
      // one, so records edited between page requests are never skipped.
      let after: PageAfter | undefined;
      for (;;) {
        const { items, hasMore } = await this.remote.list(collection, cursor, after);
        await this.applyRemote(collection, items);
        for (const item of items) next = maxCursor(next, item.updated);
        const last = items.at(-1);
        if (!hasMore || !last || this.stopped) break;
        after = { updated: last.updated, id: last.id };
      }
      this.errors.delete(`pull:${collection}`);
    } catch (error) {
      const err = toRemoteError(error);
      if (err.kind === 'network') throw err;
      console.warn(`[sync] pull ${collection} failed:`, err.message);
      this.errors.set(`pull:${collection}`, errorMessage(err, t('sync.errorPull')));
      return;
    }
    if (next !== cursor) await this.db.meta.put({ key, value: next });
    await this.purgeLocal(collection);
  }

  /** Merges server records into Dexie using last-write-wins. */
  async applyRemote(collection: SyncedCollection, items: RemoteRecord[]): Promise<void> {
    if (items.length === 0) return;
    const table = this.db.records(collection);
    await this.db.transaction('rw', table, async () => {
      for (const item of items) {
        const local = await table.get(item.id);
        if (local && local.dirty === 0 && local.updated === item.updated) continue; // unchanged
        if (resolveIncoming(local, item) === 'take-remote') {
          await table.put(fromRemote(item));
        } else if (local && !local.on_server) {
          await table.update(item.id, { on_server: 1 } as never);
        }
      }
    });
  }

  private async purgeLocal(collection: SyncedCollection): Promise<void> {
    const now = this.now();
    const table = this.db.records(collection);
    const purgeable = await table
      .where('dirty')
      .equals(0)
      .filter((row) => isPurgeable(row, now))
      .primaryKeys();
    if (purgeable.length > 0) await table.bulkDelete(purgeable);
  }
}
