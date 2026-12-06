# ADR-0047: Full resync after the purge window; purged records are not re-created by old edits

- Status: Accepted
- Date: 2026-12-06
- Task: INT-PURGE-CURSOR
- Deciders: agent

## Context
The server hard-deletes soft-deleted records 30 days after their `updated` timestamp
(`purgeDeleted`, `PURGE_AFTER_DAYS`). The client pulled only `updated >= cursor`. A device that
had not pulled for more than 30 days (a rarely used tablet) never saw those tombstones: the
records stayed live in its Dexie and counted toward its daily totals. If it then pushed an edit
of such a record, the update got 404 and `send()` fell back to create, which brought the deleted
record back on the server and to every other device.

## Decision
- The engine stores `pulledAt:<collection>` in `meta`: the client time at which the last
  *complete* pull of that collection started. When it is older than `PURGE_AFTER_DAYS − 1` days
  (one day margin for device/server clock skew), or missing while a cursor exists (data from an
  older app version), the next pull starts from `''` (full pull). We use the pull time and not the
  cursor's age because a quiet collection has an old cursor although its pulls are current; a
  tombstone can only be missed if the device did not pull during the whole purge window.
- After a complete resync pull, the user's rows that were clean with `on_server = 1` when the
  pull started and that the server did not return are deleted locally: the server confirmed them
  once and only purges remove records. The candidates are snapshotted (id → `modified_at`) before
  the first page and re-checked at the end, because other tabs share the IndexedDB with their own
  engine and may push or pull rows meanwhile; a row changed since the snapshot is kept. Dirty
  rows, never-pushed rows (`on_server = 0`) and cached catalog foods (owner `''`) are kept. A
  first pull (no cursor stored) does not reconcile: there is nothing older to reconcile with.
- `pulledAt` is written at most once an hour (also cached in memory), so the regular 60 s pulls do
  not add a write per collection.
- The push runs this full pull first for every collection that needs it, so stale clean rows are
  gone before anything is sent.
- `send()`: when an update of an `on_server` row returns 404, the record was purged, i.e. deleted
  at least `PURGE_AFTER_DAYS` ago. If the local change (`modified_at`) is older than that window it
  may predate the deletion, so the deletion wins: nothing is sent and the local row is dropped. A
  change made inside the window is newer than the deletion, so last-write-wins keeps it and the
  record is re-created with the same id (as before).

## Alternatives considered
- Compare the cursor's age with the purge window (as the finding suggested) — triggers a full
  pull on every sync for collections that simply had no changes for 30 days.
- Ask the server for the ids of purged records (deletion log) — needs a new collection and hook
  for a rare case; a full pull is cheap at single-user data sizes.
- Always drop on 404 — loses a deliberate recent edit of a record deleted long ago, against LWW.

## Consequences
- A device that comes back after the purge window downloads its data once in full and then
  matches the server; deleted entries no longer count toward its totals or come back.
- A pending offline edit older than 30 days to a record that was deleted and purged is discarded.
