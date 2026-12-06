import Dexie, { type Table } from 'dexie';
import { SYNCED_COLLECTIONS, type LocalRecord, type SyncedCollection } from './types';

/** Key/value rows in the `meta` table (pull cursors etc.). */
export type MetaRow = { key: string; value: string };

export type AiQueueKind = 'photo' | 'label' | 'text';
export type AiQueueStatus = 'pending' | 'processing' | 'done' | 'error';

/** An offline AI request (spec: "AI requests queued"); processed by `AiQueueProcessor`. */
export type AiQueueItem<P = unknown, R = unknown> = {
  id: string;
  kind: AiQueueKind;
  /** Request data (may contain Blobs, e.g. a photo). */
  payload: P;
  status: AiQueueStatus;
  attempts: number;
  created_at: number;
  updated_at: number;
  /** Earliest time (ms) for the next attempt after a failure. */
  next_attempt_at: number;
  result?: R;
  /** German error message after the last failed attempt. */
  error?: string;
  /** Free-form context for the UI that enqueued it (e.g. { date, meal }). */
  context?: Record<string, unknown>;
};

/** Dexie database name for a user (architecture: `sumlife-<userId>`). */
export function dbName(userId: string): string {
  return `sumlife-${userId}`;
}

const SYNC_INDEXES = 'id, dirty, modified_at';

/**
 * Schema v1. Every synced table has `id` (client-generated) as primary key and indexes on
 * `dirty` and `modified_at`, plus feature indexes. Later tasks that need new indexes add a new
 * `this.version(n)` block below (never edit an existing version).
 */
export const SCHEMA_V1: Record<SyncedCollection | 'meta' | 'ai_queue', string> = {
  profiles: SYNC_INDEXES,
  targets: `${SYNC_INDEXES}, valid_from`,
  foods: `${SYNC_INDEXES}, owner, barcode, source_id`,
  recipes: `${SYNC_INDEXES}, name`,
  meal_templates: `${SYNC_INDEXES}, meal`,
  log_entries: `${SYNC_INDEXES}, date, [date+meal], logged_at, food`,
  weight_entries: `${SYNC_INDEXES}, measured_at`,
  water_entries: `${SYNC_INDEXES}, date`,
  reminders: `${SYNC_INDEXES}, meal`,
  activity_days: `${SYNC_INDEXES}, date`,
  workouts: `${SYNC_INDEXES}, start`,
  meta: 'key',
  ai_queue: 'id, status, created_at',
};

export class SumlifeDb extends Dexie {
  meta!: Table<MetaRow, string>;
  ai_queue!: Table<AiQueueItem, string>;

  constructor(
    readonly userId: string,
    options?: ConstructorParameters<typeof Dexie>[1],
  ) {
    super(dbName(userId), options);
    this.version(1).stores(SCHEMA_V1);
  }

  /** Typed access to the table of a synced collection. */
  records<C extends SyncedCollection>(collection: C): Table<LocalRecord<C>, string> {
    return this.table(collection);
  }

  /** All synced tables (for transactions spanning every collection). */
  syncedTables(): Table[] {
    return SYNCED_COLLECTIONS.map((c) => this.table(c));
  }
}

export function openUserDb(userId: string): SumlifeDb {
  return new SumlifeDb(userId);
}

/** Deletes a user's local database (sign-out). Closes open connections first. */
export async function deleteUserDb(userId: string): Promise<void> {
  await Dexie.delete(dbName(userId));
}
