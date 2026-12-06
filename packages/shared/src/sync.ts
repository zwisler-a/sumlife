/**
 * Pure sync logic (docs/architecture.md → "Sync protocol"). Used by the web sync engine
 * (apps/web/src/data) and unit tested here.
 */

/** Alphabet of PocketBase record ids. */
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
export const RECORD_ID_LENGTH = 15;

/**
 * Generates a PocketBase-format record id (15 chars `[a-z0-9]`) on the client, so records
 * created offline keep their id. `random` returns `length` random bytes (defaults to Web Crypto).
 */
export function newRecordId(random: (length: number) => Uint8Array = cryptoBytes): string {
  // Rejection sampling keeps the distribution uniform (256 is not a multiple of 36).
  const limit = 256 - (256 % ID_ALPHABET.length);
  let id = '';
  while (id.length < RECORD_ID_LENGTH) {
    for (const byte of random(RECORD_ID_LENGTH * 2)) {
      if (byte >= limit) continue;
      id += ID_ALPHABET[byte % ID_ALPHABET.length];
      if (id.length === RECORD_ID_LENGTH) break;
    }
  }
  return id;
}

function cryptoBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  // Web Crypto exists in browsers and Node ≥ 19; typed locally (this package has no DOM lib).
  (
    globalThis as unknown as { crypto: { getRandomValues(array: Uint8Array): Uint8Array } }
  ).crypto.getRandomValues(bytes);
  return bytes;
}

/** Minimal shape the merge logic needs from a local (Dexie) record. */
export type LocalSyncState = { modified_at: number; dirty: 0 | 1 };
/** Minimal shape the merge logic needs from a server record. */
export type RemoteSyncState = { modified_at: number };

export type MergeDecision =
  /** Store the server version locally (not dirty). */
  | 'take-remote'
  /** Keep the local version; it is newer and still has to be pushed. */
  | 'keep-local';

/**
 * Last-write-wins decision for an incoming server record (pull, realtime, push response).
 *
 * - No local copy, or the local copy has no unpushed changes → the server is the truth.
 * - Local copy is dirty → the newer `modified_at` wins. On a tie the local copy is kept: the
 *   server accepts equal timestamps on update (idempotent retry), so pushing it is harmless.
 */
export function resolveIncoming(
  local: LocalSyncState | undefined,
  remote: RemoteSyncState,
): MergeDecision {
  if (!local || local.dirty !== 1) return 'take-remote';
  return remote.modified_at > local.modified_at ? 'take-remote' : 'keep-local';
}

/**
 * Server-side LWW rule (mirrors `server/pb_hooks/sync.pb.js`): an update is accepted when its
 * `modified_at` is not older than the stored one.
 */
export function acceptsUpdate(stored: RemoteSyncState, incoming: RemoteSyncState): boolean {
  return incoming.modified_at >= stored.modified_at;
}

/**
 * After a successful push the server answers with its stored record. The local copy may have
 * changed while the request was in flight; only if it is still the version that was sent may it
 * be replaced by the server copy and marked clean.
 */
export function canMarkPushed(
  current: { modified_at: number } | undefined,
  sent: { modified_at: number },
): boolean {
  return current !== undefined && current.modified_at === sent.modified_at;
}

/**
 * Returns a `modified_at` for a local write: `Date.now()`, but strictly greater than the
 * previous value so that a quick second edit always wins over the first one, even within the
 * same millisecond or after a small backwards clock adjustment.
 */
export function nextModifiedAt(previous: number | undefined, now: number = Date.now()): number {
  return previous !== undefined && previous >= now ? previous + 1 : now;
}

/** Larger of two PocketBase `updated` timestamps ("2026-12-06 10:00:00.123Z"); '' = none. */
export function maxCursor(a: string, b: string): string {
  return a >= b ? a : b;
}

/**
 * How far an incremental pull reaches back before the saved cursor (ADR-0049). PocketBase stamps
 * `updated` when a save starts, not when it commits: a write queued behind another write can
 * become visible with a timestamp below a cursor another device already saved. Re-reading this
 * window catches it; rows that did not change are skipped locally by their `updated` value.
 */
export const PULL_OVERLAP_MS = 60_000;

/**
 * Lower bound (`updated >=`) of the first page of a pull: the saved cursor minus
 * `PULL_OVERLAP_MS`, in PocketBase's timestamp format. '' (full pull) stays ''; a cursor that is
 * not a parseable timestamp is used unchanged.
 */
export function pullFrom(cursor: string, overlapMs: number = PULL_OVERLAP_MS): string {
  if (!cursor) return '';
  const ms = Date.parse(cursor.replace(' ', 'T'));
  if (!Number.isFinite(ms)) return cursor;
  return new Date(Math.max(0, ms - overlapMs)).toISOString().replace('T', ' ');
}

/** Soft-deleted records are purged server-side after this many days (purge.pb.js). */
export const PURGE_AFTER_DAYS = 30;

/** True when a clean, soft-deleted local record may be removed from the local database. */
export function isPurgeable(
  record: { deleted: boolean; dirty: 0 | 1; modified_at: number },
  now: number = Date.now(),
): boolean {
  return (
    record.deleted && record.dirty === 0 && record.modified_at < now - PURGE_AFTER_DAYS * 86400000
  );
}
