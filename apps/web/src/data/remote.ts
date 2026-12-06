import type PocketBase from 'pocketbase';
import { ClientResponseError } from 'pocketbase';
import type { SyncedCollection } from './types';

/** A record as the server returns it (sync fields + `updated` server timestamp). */
export type RemoteRecord = Record<string, unknown> & {
  id: string;
  owner: string;
  modified_at: number;
  deleted: boolean;
  updated: string;
};

export type RemotePage = { items: RemoteRecord[]; hasMore: boolean };

/** Sort position of the last record of the previous page (keyset pagination, ADR-0046). */
export type PageAfter = { updated: string; id: string };

/** Why a remote call failed — drives retry vs. conflict handling. */
export type RemoteErrorKind =
  | 'network' // offline, server unreachable, aborted
  | 'conflict' // 409 from the LWW hook: the server has a newer version
  | 'not_found' // 404 (update of a record the server does not have)
  | 'exists' // create of an id the server already has
  | 'auth' // 401/403
  | 'invalid' // 400 validation error
  | 'server'; // 5xx and anything else

export class RemoteError extends Error {
  constructor(
    readonly kind: RemoteErrorKind,
    message: string,
    readonly status = 0,
  ) {
    super(message);
    this.name = 'RemoteError';
  }
}

export type RealtimeHandlers = {
  /** A record of `collection` changed on the server. */
  onChange: (collection: SyncedCollection) => void;
  /** The realtime connection was re-established after a drop. */
  onReconnect: () => void;
};

/**
 * Transport used by the sync engine. The production implementation talks to PocketBase; unit
 * tests use an in-memory fake with the same semantics (LWW 409, `updated` timestamps).
 */
export interface SyncRemote {
  /**
   * One page of records sorted by `(updated, id)`. Without `after`: records with
   * `updated >= cursor` (first page; the engine passes the saved cursor minus the overlap window,
   * ADR-0049). With `after`: records strictly after that sort position,
   * i.e. `updated > after.updated || (updated = after.updated && id > after.id)` (next pages).
   * Keyset instead of offset pages, so a record edited between two page requests moves behind
   * the keyset and is still returned instead of shifting a later row onto an earlier page.
   */
  list(collection: SyncedCollection, cursor: string, after?: PageAfter): Promise<RemotePage>;
  getOne(collection: SyncedCollection, id: string): Promise<RemoteRecord>;
  /**
   * Records with the given ids that the user may read; ids the server does not return are left
   * out. Not limited to the sync scope: used to cache the catalog foods the user has logged
   * (ADR-0055).
   */
  listByIds(collection: SyncedCollection, ids: string[]): Promise<RemoteRecord[]>;
  create(collection: SyncedCollection, body: Record<string, unknown>): Promise<RemoteRecord>;
  update(
    collection: SyncedCollection,
    id: string,
    body: Record<string, unknown>,
  ): Promise<RemoteRecord>;
  /** Subscribes to changes of all given collections; resolves to an unsubscribe function. */
  subscribe(collections: SyncedCollection[], handlers: RealtimeHandlers): Promise<() => void>;
}

export const PAGE_SIZE = 200;
/** Ids per `listByIds` request (keeps the filter query string short). */
export const IDS_PER_REQUEST = 50;

/** Maps a PocketBase SDK error to a `RemoteError`. */
export function toRemoteError(error: unknown): RemoteError {
  if (error instanceof RemoteError) return error;
  if (error instanceof ClientResponseError) {
    const status = error.status;
    const message = error.message || `HTTP ${status}`;
    if (status === 0 || error.isAbort) return new RemoteError('network', message, status);
    if (status === 409) return new RemoteError('conflict', message, status);
    if (status === 404) return new RemoteError('not_found', message, status);
    if (status === 401 || status === 403) return new RemoteError('auth', message, status);
    if (status === 400) {
      const data = (error.response?.data ?? {}) as Record<string, { code?: string }>;
      if (data.id?.code === 'validation_not_unique') {
        return new RemoteError('exists', message, status);
      }
      return new RemoteError('invalid', message, status);
    }
    return new RemoteError('server', message, status);
  }
  if (error instanceof TypeError) return new RemoteError('network', error.message);
  return new RemoteError('server', error instanceof Error ? error.message : String(error));
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw toRemoteError(error);
  }
}

/**
 * PocketBase transport. `foods` is restricted to the user's own custom foods: the global
 * catalog is readable by everyone and far too large to sync; catalog foods are cached locally
 * only when used (`repo('foods').cache()`).
 */
export class PocketBaseRemote implements SyncRemote {
  constructor(
    private readonly pb: PocketBase,
    private readonly userId: string,
  ) {}

  private scopeFilter(collection: SyncedCollection): string {
    return collection === 'foods' ? this.pb.filter('owner = {:uid}', { uid: this.userId }) : '';
  }

  async list(collection: SyncedCollection, cursor: string, after?: PageAfter): Promise<RemotePage> {
    const parts = [this.scopeFilter(collection)];
    if (after) {
      parts.push(
        this.pb.filter('(updated > {:u} || (updated = {:u} && id > {:id}))', {
          u: after.updated,
          id: after.id,
        }),
      );
    } else if (cursor) {
      parts.push(this.pb.filter('updated >= {:cursor}', { cursor }));
    }
    const filter = parts.filter(Boolean).join(' && ');
    const result = await call(() =>
      this.pb.collection(collection).getList<RemoteRecord>(1, PAGE_SIZE, {
        filter,
        sort: 'updated,id',
        skipTotal: true,
      }),
    );
    return { items: result.items, hasMore: result.items.length === PAGE_SIZE };
  }

  getOne(collection: SyncedCollection, id: string): Promise<RemoteRecord> {
    return call(() => this.pb.collection(collection).getOne<RemoteRecord>(id));
  }

  async listByIds(collection: SyncedCollection, ids: string[]): Promise<RemoteRecord[]> {
    const records: RemoteRecord[] = [];
    for (let i = 0; i < ids.length; i += IDS_PER_REQUEST) {
      const chunk = ids.slice(i, i + IDS_PER_REQUEST);
      const params: Record<string, string> = {};
      const parts = chunk.map((id, n) => {
        params[`id${n}`] = id;
        return `id = {:id${n}}`;
      });
      const filter = this.pb.filter(parts.join(' || '), params);
      const result = await call(() =>
        this.pb
          .collection(collection)
          .getList<RemoteRecord>(1, chunk.length, { filter, skipTotal: true }),
      );
      records.push(...result.items);
    }
    return records;
  }

  create(collection: SyncedCollection, body: Record<string, unknown>): Promise<RemoteRecord> {
    return call(() => this.pb.collection(collection).create<RemoteRecord>(body));
  }

  update(
    collection: SyncedCollection,
    id: string,
    body: Record<string, unknown>,
  ): Promise<RemoteRecord> {
    return call(() => this.pb.collection(collection).update<RemoteRecord>(id, body));
  }

  async subscribe(
    collections: SyncedCollection[],
    handlers: RealtimeHandlers,
  ): Promise<() => void> {
    const unsubscribers: (() => Promise<void>)[] = [];
    const unsubscribeAll = () => {
      for (const unsubscribe of unsubscribers) void unsubscribe().catch(() => undefined);
    };
    let connectedOnce = false;
    try {
      // PB_CONNECT fires on every (re)connect of the SSE connection.
      unsubscribers.push(
        await this.pb.realtime.subscribe('PB_CONNECT', () => {
          if (connectedOnce) handlers.onReconnect();
          connectedOnce = true;
        }),
      );
      for (const collection of collections) {
        const filter = this.scopeFilter(collection);
        unsubscribers.push(
          await this.pb
            .collection(collection)
            .subscribe('*', () => handlers.onChange(collection), filter ? { filter } : undefined),
        );
      }
    } catch (error) {
      unsubscribeAll();
      throw toRemoteError(error);
    }
    return unsubscribeAll;
  }
}
