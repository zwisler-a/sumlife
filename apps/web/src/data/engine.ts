import { liveQuery, type Subscription } from 'dexie';
import {
  PURGE_AFTER_DAYS,
  canMarkPushed,
  isPurgeable,
  maxCursor,
  pullFrom,
  resolveIncoming,
} from '@sumlife/shared';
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
const DAY_MS = 86_400_000;
/**
 * A collection whose last complete pull started longer ago than this does a full pull and drops
 * clean local rows the server no longer has (ADR-0047): tombstones it never saw may have been
 * purged. One day below the server's purge age absorbs clock skew between device and server.
 */
export const FULL_RESYNC_AFTER_MS = (PURGE_AFTER_DAYS - 1) * DAY_MS;
const PULLED_AT_WRITE_MS = 3_600_000;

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
  /** Start of the last complete pull per collection in this run (mirrors `pulledAt:` meta). */
  private pulledAt = new Map<SyncedCollection, number>();
  /** Logged food ids the server did not return (deleted or not readable); not retried. */
  private unavailableFoods = new Set<string>();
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

  /** Push all dirty records, then pull every collection, then cache the logged catalog foods. */
  async syncNow(): Promise<void> {
    await Promise.all([this.push(), ...this.collections.map((c) => this.pull(c))]);
    if (this.stopped) return;
    // Only after pulls that reached the server: a queued task that succeeds marks it reachable.
    if (
      this.reachable &&
      this.collections.includes('log_entries') &&
      this.collections.includes('foods')
    ) {
      await this.enqueue('cacheFoods', () => this.cacheLoggedFoods());
      if (this.stopped) return;
    }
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
      // Away longer than the purge window: reconcile with the server first (ADR-0047), so clean
      // rows whose deletion was purged are gone before anything is pushed.
      if (await this.needsFullResync(collection)) await this.pullCollection(collection);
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

  /**
   * Sends one dirty row. Resolves to `null` when the server no longer has a record it once
   * confirmed and the local change is older than the purge window: the record was soft-deleted
   * and purged, and that deletion may be newer than the local change, so it must not come back.
   */
  private async send(
    collection: SyncedCollection,
    row: LocalRecord<SyncedCollection>,
  ): Promise<RemoteRecord | null> {
    const body = toRequestBody(row as unknown as Record<string, unknown>);
    if (row.on_server) {
      try {
        return await this.remote.update(collection, row.id, body);
      } catch (error) {
        if (toRemoteError(error).kind !== 'not_found') throw error;
        // Purged on the server (deleted ≥ PURGE_AFTER_DAYS ago). A local change made inside the
        // purge window is newer than that deletion → LWW keeps it and re-creates the record
        // with the same id. An older change may predate the deletion → the deletion wins.
        if (row.modified_at < this.now() - PURGE_AFTER_DAYS * DAY_MS) return null;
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
    let server: RemoteRecord | null;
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
      if (server === null) {
        // purged on the server: drop the local copy unless it was edited again meanwhile
        if (canMarkPushed(current, row)) await table.delete(row.id);
      } else if (canMarkPushed(current, row)) {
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

  private pulledAtKey(collection: SyncedCollection): string {
    return `pulledAt:${collection}`;
  }

  /**
   * Cursor for the next pull: the stored one, or '' (full pull) when the last complete pull
   * started more than FULL_RESYNC_AFTER_MS ago or is unknown (ADR-0047).
   */
  private async pullCursor(collection: SyncedCollection, startedAt: number): Promise<string> {
    const cursor = (await this.db.meta.get(this.cursorKey(collection)))?.value ?? '';
    if (!cursor) return '';
    const pulledAt =
      this.pulledAt.get(collection) ??
      Number((await this.db.meta.get(this.pulledAtKey(collection)))?.value);
    if (!Number.isFinite(pulledAt) || pulledAt <= 0) return '';
    return startedAt - pulledAt > FULL_RESYNC_AFTER_MS ? '' : cursor;
  }

  /** A pull was done before, but too long ago to trust the incremental cursor. */
  private async needsFullResync(collection: SyncedCollection): Promise<boolean> {
    const known = this.pulledAt.get(collection);
    if (known !== undefined && this.now() - known <= FULL_RESYNC_AFTER_MS) return false;
    const stored = (await this.db.meta.get(this.cursorKey(collection)))?.value ?? '';
    return stored !== '' && (await this.pullCursor(collection, this.now())) === '';
  }

  private async pullCollection(collection: SyncedCollection): Promise<void> {
    const key = this.cursorKey(collection);
    const startedAt = this.now();
    const stored = (await this.db.meta.get(key))?.value ?? '';
    const cursor = await this.pullCursor(collection, startedAt);
    // A resync: pulled before, but too long ago (ADR-0047). A first pull ('' stored) has nothing
    // to reconcile: every server-confirmed local row was pushed by this device moments ago.
    const resync = cursor === '' && stored !== '';
    // Rows a resync may drop: clean and server-confirmed *before* the pull started. Rows that
    // another tab pushes or pulls meanwhile (same IndexedDB, own engine) are never candidates.
    const candidates = resync ? await this.dropCandidates(collection) : new Map<string, number>();
    const seen = new Set<string>();
    let complete = false;
    let next = stored;
    try {
      // Keyset pagination (ADR-0046): each next page starts after the last row of the previous
      // one, so records edited between page requests are never skipped.
      let after: PageAfter | undefined;
      for (;;) {
        // The first page re-reads PULL_OVERLAP_MS before the cursor (ADR-0049): a write that
        // committed after its `updated` stamp may sit just below the saved cursor.
        const { items, hasMore } = await this.remote.list(collection, pullFrom(cursor), after);
        await this.applyRemote(collection, items);
        for (const item of items) {
          next = maxCursor(next, item.updated);
          if (resync) seen.add(item.id);
        }
        const last = items.at(-1);
        if (!hasMore || !last) {
          complete = true;
          break;
        }
        if (this.stopped) break;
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
    if (next !== stored) await this.db.meta.put({ key, value: next });
    if (complete) {
      if (resync) await this.dropMissing(collection, candidates, seen);
      // Stored at most hourly (well inside the one-day margin) to keep pulls cheap.
      const known = this.pulledAt.get(collection);
      if (known === undefined || startedAt - known >= PULLED_AT_WRITE_MS) {
        await this.db.meta.put({ key: this.pulledAtKey(collection), value: String(startedAt) });
        this.pulledAt.set(collection, startedAt);
      }
    }
    await this.purgeLocal(collection);
  }

  /**
   * After a complete full pull: removes the user's clean rows that the server confirmed once
   * (`on_server`) but no longer returns. They were soft-deleted and purged while this device was
   * away, so it never saw the tombstone (ADR-0047). Dirty rows are left to the push, which
   * applies the same purge rule; never-pushed rows and cached catalog foods are kept.
   */
  private async dropMissing(
    collection: SyncedCollection,
    candidates: Map<string, number>,
    seen: Set<string>,
  ): Promise<void> {
    const missing = [...candidates.keys()].filter((id) => !seen.has(id));
    if (missing.length === 0) return;
    const table = this.db.records(collection);
    await this.db.transaction('rw', table, async () => {
      const rows = await table.bulkGet(missing);
      const gone = rows
        .filter(
          (row) =>
            row !== undefined &&
            row.dirty === 0 &&
            row.on_server === 1 &&
            row.modified_at === candidates.get(row.id),
        )
        .map((row) => row!.id);
      if (gone.length > 0) await table.bulkDelete(gone);
    });
  }

  /** The user's clean, server-confirmed rows (id → modified_at). */
  private async dropCandidates(collection: SyncedCollection): Promise<Map<string, number>> {
    const rows = await this.db
      .records(collection)
      .where('dirty')
      .equals(0)
      .filter((row) => row.on_server === 1 && row.owner === this.userId)
      .toArray();
    return new Map(rows.map((row) => [row.id, row.modified_at]));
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

  /**
   * Caches every food the user has logged (architecture: `foods` holds "own custom foods + every
   * food the user has logged"). The pull only covers own custom foods, so after a sign-in on a
   * new device, or after a sign-out deleted the database, the logged catalog foods were missing
   * and the offline search could not find them (ADR-0055). Fetches only foods not stored
   * locally; ids the server does not return are not asked for again in this run.
   */
  private async cacheLoggedFoods(): Promise<void> {
    const ids = new Set<string>();
    await this.db.records('log_entries').each((row) => {
      if (!row.deleted && row.food) ids.add(row.food);
    });
    if (ids.size === 0) return;
    const candidates = [...ids].filter((id) => !this.unavailableFoods.has(id));
    const stored = await this.db.records('foods').bulkGet(candidates);
    const missing = candidates.filter((_, i) => stored[i] === undefined);
    if (missing.length === 0) return;
    let found: RemoteRecord[];
    try {
      found = await this.remote.listByIds('foods', missing);
    } catch (error) {
      const err = toRemoteError(error);
      if (err.kind === 'network') throw err;
      console.warn('[sync] caching logged foods failed:', err.message);
      return;
    }
    const foundIds = new Set(found.map((r) => r.id));
    for (const id of missing) if (!foundIds.has(id)) this.unavailableFoods.add(id);
    const table = this.db.records('foods');
    await this.db.transaction('rw', table, async () => {
      for (const item of found) {
        if (!(await table.get(item.id))) await table.put(fromRemote<'foods'>(item));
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
