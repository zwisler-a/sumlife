// Shared sync constants for hooks. Load inside handlers with:
//   const sync = require(`${__hooks}/lib/sync.js`);
// (PocketBase runs every handler in its own VM, so top-level variables are not shared.)

/** Collections synced to Dexie (keep in sync with SYNCED_COLLECTIONS in packages/shared). */
const SYNCED_COLLECTIONS = [
  'profiles',
  'targets',
  'foods',
  'recipes',
  'meal_templates',
  'log_entries',
  'weight_entries',
  'water_entries',
  'reminders',
  'activity_days',
  'workouts',
];

/** Soft-deleted records are purged after this many days. */
const PURGE_AFTER_DAYS = 30;

/** Formats a JS Date as a PocketBase datetime string ("2006-01-02 15:04:05.000Z"). */
function toPbDate(date) {
  return date.toISOString().replace('T', ' ');
}

/**
 * Permanently deletes soft-deleted records (`deleted = true`) whose server `updated`
 * timestamp is older than `olderThanDays` days. Returns the number of removed records
 * per collection. Clients that did not pull during the whole window reconcile with a full
 * pull instead of seeing the tombstone (ADR-0047).
 */
function purgeDeleted(app, olderThanDays) {
  const cutoff = toPbDate(new Date(Date.now() - olderThanDays * 86400000));
  const result = {};
  for (const name of SYNCED_COLLECTIONS) {
    let removed = 0;
    for (;;) {
      const batch = app.findRecordsByFilter(
        name,
        'deleted = true && updated < {:cutoff}',
        'updated',
        200,
        0,
        { cutoff: cutoff },
      );
      if (!batch || batch.length === 0) break;
      for (const record of batch) {
        app.delete(record);
        removed++;
      }
      if (batch.length < 200) break;
    }
    result[name] = removed;
  }
  return result;
}

module.exports = { SYNCED_COLLECTIONS, PURGE_AFTER_DAYS, toPbDate, purgeDeleted };
