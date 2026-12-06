import type { Collection, Table } from 'dexie';
import { newRecordId, nextModifiedAt } from '@sumlife/shared';
import type { SumlifeDb } from './db';
import {
  RECORD_SCHEMAS,
  type LocalRecord,
  type RecordInput,
  type SyncedCollection,
  type SyncedRecord,
} from './types';

/** Removes the local bookkeeping fields from a Dexie row. */
export function toRecord<C extends SyncedCollection>(row: LocalRecord<C>): SyncedRecord<C> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { dirty, on_server, ...record } = row;
  return record as unknown as SyncedRecord<C>;
}

export type QueryOptions = {
  /** Include soft-deleted records (default false). */
  includeDeleted?: boolean;
};

/**
 * Repository for one synced collection. All writes go to Dexie first, set
 * `modified_at`/`dirty` and are pushed by the sync engine. Reads return plain records
 * (without the local `dirty`/`on_server` fields) and hide soft-deleted records by default.
 *
 * Use reads inside `useLiveQuery(() => repo.query(...))` for reactive UI.
 */
export class Repository<C extends SyncedCollection> {
  constructor(
    readonly db: SumlifeDb,
    readonly collection: C,
    readonly owner: string,
    private readonly now: () => number = Date.now,
  ) {}

  get table(): Table<LocalRecord<C>, string> {
    return this.db.records(this.collection);
  }

  /**
   * Creates or replaces a record. Missing `id` → a new client id. Sets owner, `modified_at`
   * (strictly increasing per record), `deleted = false` unless given, `dirty = 1`.
   * The record is validated against the collection's zod schema. Returns the stored record.
   */
  async put(input: RecordInput<C> & { deleted?: boolean }): Promise<SyncedRecord<C>> {
    const id = input.id ?? newRecordId();
    return this.db.transaction('rw', this.table, async () => {
      const existing = await this.table.get(id);
      const candidate = {
        ...input,
        id,
        owner: this.owner,
        deleted: input.deleted ?? false,
        modified_at: nextModifiedAt(existing?.modified_at, this.now()),
      };
      const record = RECORD_SCHEMAS[this.collection].parse(candidate) as SyncedRecord<C>;
      const row = {
        ...record,
        dirty: 1,
        on_server: existing?.on_server ?? 0,
      } as LocalRecord<C>;
      await this.table.put(row);
      return record;
    });
  }

  /** Merges `patch` into an existing record (see `put`). Throws if the record does not exist. */
  async update(
    id: string,
    patch: Partial<RecordInput<C>> & { deleted?: boolean },
  ): Promise<SyncedRecord<C>> {
    return this.db.transaction('rw', this.table, async () => {
      const existing = await this.table.get(id);
      if (!existing) throw new Error(`${this.collection}/${id} not found`);
      const base = toRecord(existing) as Record<string, unknown>;
      return this.put({ ...base, ...patch, id } as RecordInput<C> & { deleted?: boolean });
    });
  }

  /** Soft delete: `deleted = true`, pushed like any other change. No-op if missing. */
  async softDelete(id: string): Promise<void> {
    await this.db.transaction('rw', this.table, async () => {
      const existing = await this.table.get(id);
      if (!existing || existing.deleted) return;
      await this.update(id, { deleted: true } as Partial<RecordInput<C>> & { deleted: boolean });
    });
  }

  /** One record by id (undefined if missing or soft-deleted, unless `includeDeleted`). */
  async get(id: string, options: QueryOptions = {}): Promise<SyncedRecord<C> | undefined> {
    const row = await this.table.get(id);
    if (!row || (row.deleted && !options.includeDeleted)) return undefined;
    return toRecord(row);
  }

  /**
   * Records matching an optional predicate, or a Dexie collection built from the table
   * (e.g. `(t) => t.where('date').equals(day)` for indexed queries).
   */
  async query(
    filter?: ((record: SyncedRecord<C>) => boolean) | null,
    options: QueryOptions & {
      where?: (table: Table<LocalRecord<C>, string>) => Collection<LocalRecord<C>, string>;
    } = {},
  ): Promise<SyncedRecord<C>[]> {
    const source = options.where ? options.where(this.table) : this.table.toCollection();
    const rows = await source.toArray();
    const records: SyncedRecord<C>[] = [];
    for (const row of rows) {
      if (row.deleted && !options.includeDeleted) continue;
      const record = toRecord(row);
      if (!filter || filter(record)) records.push(record);
    }
    return records;
  }

  /** Records with the given value of an indexed field (e.g. `byIndex('date', '2026-12-06')`). */
  byIndex(index: string, value: string | number | (string | number)[]): Promise<SyncedRecord<C>[]> {
    return this.query(null, { where: (t) => t.where(index).equals(value) });
  }

  /**
   * Stores a server record locally without marking it dirty (e.g. a catalog food the user
   * logged, cached for offline use — architecture: foods "every food the user has logged").
   * Never overwrites unpushed local changes.
   */
  async cache(record: SyncedRecord<C>): Promise<void> {
    await this.db.transaction('rw', this.table, async () => {
      const existing = await this.table.get(record.id);
      if (existing?.dirty === 1) return;
      await this.table.put({ ...record, dirty: 0, on_server: 1 } as LocalRecord<C>);
    });
  }

  /** Number of records with unpushed changes. */
  pendingCount(): Promise<number> {
    return this.table.where('dirty').equals(1).count();
  }
}

/** Factory bound to one database/user: `repo('log_entries').put(...)`. */
export type RepoFactory = <C extends SyncedCollection>(collection: C) => Repository<C>;

export function createRepoFactory(
  db: SumlifeDb,
  owner: string,
  now: () => number = Date.now,
): RepoFactory {
  const cache = new Map<SyncedCollection, Repository<SyncedCollection>>();
  return <C extends SyncedCollection>(collection: C): Repository<C> => {
    let repo = cache.get(collection);
    if (!repo) {
      repo = new Repository(db, collection, owner, now) as unknown as Repository<SyncedCollection>;
      cache.set(collection, repo);
    }
    return repo as unknown as Repository<C>;
  };
}
