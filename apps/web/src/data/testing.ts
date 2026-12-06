// Test helpers for the data layer (in-memory PocketBase stand-in). Not used by app code.
import { acceptsUpdate, emptyNutrients, newRecordId } from '@sumlife/shared';
import {
  RemoteError,
  type PageAfter,
  type RealtimeHandlers,
  type RemotePage,
  type RemoteRecord,
  type SyncRemote,
} from './remote';
import type { RecordInput, SyncedCollection } from './types';

const FAKE_EPOCH = Date.UTC(2026, 11, 6, 10);

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Shared in-memory "server" with PocketBase semantics: `updated` server timestamps, LWW 409 on
 * older updates, `validation_not_unique` on duplicate ids, realtime notifications.
 */
export class FakeServer {
  readonly data = new Map<SyncedCollection, Map<string, RemoteRecord>>();
  private clock = 0;
  readonly subscribers = new Set<RealtimeHandlers>();

  table(collection: SyncedCollection): Map<string, RemoteRecord> {
    let table = this.data.get(collection);
    if (!table) {
      table = new Map();
      this.data.set(collection, table);
    }
    return table;
  }

  /** Next server timestamp, PocketBase format, one millisecond after the previous one. */
  stamp(): string {
    this.clock++;
    return new Date(FAKE_EPOCH + this.clock).toISOString().replace('T', ' ');
  }

  get(collection: SyncedCollection, id: string): RemoteRecord | undefined {
    return this.table(collection).get(id);
  }

  /** Writes a record directly (as another device or a hook would) and notifies subscribers. */
  write(collection: SyncedCollection, record: Record<string, unknown>): RemoteRecord {
    const existing = this.table(collection).get(record.id as string);
    const stored = {
      ...existing,
      ...record,
      created: existing?.created ?? this.stamp(),
      updated: this.stamp(),
    } as RemoteRecord;
    this.table(collection).set(stored.id, stored);
    for (const subscriber of this.subscribers) subscriber.onChange(collection);
    return { ...stored };
  }

  /** Simulates a dropped and re-established realtime connection. */
  reconnect(): void {
    for (const subscriber of this.subscribers) subscriber.onReconnect();
  }
}

export class FakeRemote implements SyncRemote {
  /** false → every call fails like an unreachable server. */
  online = true;
  calls: string[] = [];
  /** Awaited before every write; lets tests pause a push mid-flight. */
  beforeWrite: (() => Promise<void>) | null = null;
  /** Awaited before every list call (after the call is logged). */
  beforeList: ((collection: SyncedCollection, after?: PageAfter) => Promise<void>) | null = null;
  /** Makes the next writes of these ids fail with a validation error. */
  invalidIds = new Set<string>();

  constructor(
    readonly server: FakeServer,
    readonly userId: string,
    readonly pageSize = 200,
  ) {}

  private check(): void {
    if (!this.online) throw new RemoteError('network', 'Failed to fetch');
  }

  /** Same keyset semantics as `PocketBaseRemote.list` (sort `updated,id`). */
  async list(collection: SyncedCollection, cursor: string, after?: PageAfter): Promise<RemotePage> {
    this.check();
    this.calls.push(`list:${collection}:${after ? `${after.updated}/${after.id}` : cursor}`);
    /** Awaited before reading; lets tests write between two page requests. */
    await this.beforeList?.(collection, after);
    this.check();
    const items = [...this.server.table(collection).values()]
      .filter((r) => r.owner === this.userId)
      .filter((r) =>
        after
          ? r.updated > after.updated || (r.updated === after.updated && r.id > after.id)
          : !cursor || r.updated >= cursor,
      )
      .sort((a, b) => compare(a.updated, b.updated) || compare(a.id, b.id))
      .slice(0, this.pageSize);
    return { items: items.map((r) => ({ ...r })), hasMore: items.length === this.pageSize };
  }

  async getOne(collection: SyncedCollection, id: string): Promise<RemoteRecord> {
    this.check();
    this.calls.push(`getOne:${collection}:${id}`);
    const record = this.server.get(collection, id);
    if (!record || record.owner !== this.userId) throw new RemoteError('not_found', 'nf', 404);
    return { ...record };
  }

  /** Like PocketBase: the user's own records and global (owner-less) ones are readable. */
  async listByIds(collection: SyncedCollection, ids: string[]): Promise<RemoteRecord[]> {
    this.check();
    this.calls.push(`listByIds:${collection}:${ids.join(',')}`);
    return ids
      .map((id) => this.server.get(collection, id))
      .filter((r): r is RemoteRecord => !!r && (r.owner === '' || r.owner === this.userId))
      .map((r) => ({ ...r }));
  }

  async create(collection: SyncedCollection, body: Record<string, unknown>) {
    this.check();
    await this.beforeWrite?.();
    this.check();
    this.calls.push(`create:${collection}:${String(body.id)}`);
    if (this.invalidIds.has(body.id as string)) throw new RemoteError('invalid', 'bad', 400);
    if (body.owner !== this.userId) throw new RemoteError('invalid', 'owner', 400);
    if (this.server.get(collection, body.id as string)) {
      throw new RemoteError('exists', 'exists', 400);
    }
    return this.server.write(collection, body);
  }

  async update(collection: SyncedCollection, id: string, body: Record<string, unknown>) {
    this.check();
    await this.beforeWrite?.();
    this.check();
    this.calls.push(`update:${collection}:${id}`);
    if (this.invalidIds.has(id)) throw new RemoteError('invalid', 'bad', 400);
    const stored = this.server.get(collection, id);
    if (!stored || stored.owner !== this.userId) throw new RemoteError('not_found', 'nf', 404);
    if (!acceptsUpdate(stored, body as { modified_at: number })) {
      throw new RemoteError('conflict', 'conflict', 409);
    }
    return this.server.write(collection, { ...body, id });
  }

  async subscribe(_collections: SyncedCollection[], handlers: RealtimeHandlers) {
    this.check();
    const wrapped: RealtimeHandlers = {
      onChange: (c) => {
        if (this.online) handlers.onChange(c);
      },
      onReconnect: () => {
        if (this.online) handlers.onReconnect();
      },
    };
    this.server.subscribers.add(wrapped);
    return () => {
      this.server.subscribers.delete(wrapped);
    };
  }
}

/** A valid log entry input. */
export function logEntryInput(
  overrides: Partial<RecordInput<'log_entries'>> = {},
): RecordInput<'log_entries'> {
  return {
    date: '2026-12-06',
    meal: 'breakfast',
    logged_at: 1_765_000_000_000,
    food: '',
    recipe: '',
    name: 'Apfel',
    quantity: 150,
    unit: 'g',
    grams: 150,
    nutrients: { ...emptyNutrients(), kcal: 78 },
    input_method: 'search',
    ...overrides,
  };
}

/** A server-side log entry record (as written by another device). */
export function remoteLogEntry(
  owner: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: newRecordId(),
    owner,
    modified_at: 1_765_000_000_000,
    deleted: false,
    ...logEntryInput(),
    ...overrides,
  };
}
