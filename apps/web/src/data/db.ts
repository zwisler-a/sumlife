import Dexie, { type Table, type Transaction } from 'dexie';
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
  /** Free-form context for the UI that enqueued it (e.g. { date, time }). */
  context?: Record<string, unknown>;
};

/** Dexie database name for a user (architecture: `sumlife-<userId>`). */
export function dbName(userId: string): string {
  return `sumlife-${userId}`;
}

const SYNC_INDEXES = 'id, dirty, modified_at';

/**
 * Schema v1 (frozen: the shape existing installs were created with). Every synced table has `id`
 * (client-generated) as primary key and indexes on `dirty` and `modified_at`, plus feature
 * indexes. Later schema changes add a new `this.version(n)` block below (never edit a version).
 */
export const SCHEMA_V1: Record<string, string> = {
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

/**
 * Schema v2 (ADR-0070, no meal categories and no water tracking): drops the meal indexes of
 * `log_entries`, `meal_templates` and `reminders` and the `water_entries` table. Only the
 * changed tables are listed; the others keep their v1 definition.
 */
export const SCHEMA_V2_CHANGES: Record<string, string | null> = {
  meal_templates: SYNC_INDEXES,
  log_entries: `${SYNC_INDEXES}, date, logged_at, food`,
  reminders: `${SYNC_INDEXES}, local_time`,
  water_entries: null,
};

/**
 * v1 → v2 data upgrade: strips the stale `meal` property from entries and templates, turns
 * per-meal reminders into label-less reminders (time and on/off state kept), drops
 * `water_goal_ml` from profiles. Rows are rewritten locally only (`dirty` unchanged): the server
 * migration applies the same change, so nothing needs to be pushed.
 */
export async function upgradeToV2(tx: Transaction): Promise<void> {
  const strip = (row: Record<string, unknown>, key: string) => {
    delete row[key];
  };
  await tx
    .table('log_entries')
    .toCollection()
    .modify((row: Record<string, unknown>) => strip(row, 'meal'));
  await tx
    .table('meal_templates')
    .toCollection()
    .modify((row: Record<string, unknown>) => strip(row, 'meal'));
  await tx
    .table('reminders')
    .toCollection()
    .modify((row: Record<string, unknown>) => {
      strip(row, 'meal');
      if (typeof row.label !== 'string') row.label = '';
    });
  await tx
    .table('profiles')
    .toCollection()
    .modify((row: Record<string, unknown>) => strip(row, 'water_goal_ml'));
  // stale AI requests may still carry the meal they were made for
  await tx
    .table('ai_queue')
    .toCollection()
    .modify((row: { context?: Record<string, unknown> }) => {
      if (row.context) strip(row.context, 'meal');
    });
}

/**
 * Schema v3 (ADR-0086, recipes removed): drops the `recipes` table. Only the changed table is
 * listed; the others keep their v2 definition.
 */
export const SCHEMA_V3_CHANGES: Record<string, string | null> = {
  recipes: null,
};

/**
 * v2 → v3 data upgrade: strips the stale `recipe` link from log entries (the entries keep their
 * name, amount and stored nutrients) and drops the sync cursors of the removed collection. Rows
 * are rewritten locally only (`dirty` unchanged): the server migration drops the same field.
 */
export async function upgradeToV3(tx: Transaction): Promise<void> {
  await tx
    .table('log_entries')
    .toCollection()
    .modify((row: Record<string, unknown>) => {
      delete row.recipe;
    });
  await tx.table('meta').bulkDelete(['cursor:recipes', 'pulledAt:recipes']);
}

export class SumlifeDb extends Dexie {
  meta!: Table<MetaRow, string>;
  ai_queue!: Table<AiQueueItem, string>;

  constructor(
    readonly userId: string,
    options?: ConstructorParameters<typeof Dexie>[1],
  ) {
    super(dbName(userId), options);
    this.version(1).stores(SCHEMA_V1);
    this.version(2).stores(SCHEMA_V2_CHANGES).upgrade(upgradeToV2);
    this.version(3).stores(SCHEMA_V3_CHANGES).upgrade(upgradeToV3);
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
