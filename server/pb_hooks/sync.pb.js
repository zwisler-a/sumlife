/// <reference path="../pb_data/types.d.ts" />
// Last-write-wins guard for synced collections (docs/architecture.md → "Sync protocol").
// An update whose client `modified_at` is older than the stored one is rejected with 409;
// the client then pulls and keeps the server version. Equal timestamps are accepted (idempotent
// retries).

onRecordUpdateRequest(
  (e) => {
    const stored = e.record.original().getInt('modified_at');
    const incoming = e.record.getInt('modified_at');
    if (incoming < stored) {
      throw new ApiError(409, 'Auf dem Server liegt bereits eine neuere Version vor.', {
        modified_at: { code: 'sync_conflict', message: String(stored) },
      });
    }
    e.next();
  },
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
);
