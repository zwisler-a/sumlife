# ADR-0049: Incremental pulls re-read a 60 s overlap window before the cursor

- Status: Accepted
- Date: 2026-12-06
- Task: INT-PULL-OVERLAP
- Deciders: agent

## Context
The pull cursor is the largest server `updated` value a device has seen, and the next pull asks
for `updated >= cursor` (ADR-0046). PocketBase sets `updated` when a save starts, not when its
write commits. SQLite allows one writer at a time, so a save that queues behind another write (a
long request such as a bulk import, the LWW hook in `sync.pb.js`, a transaction in `lib/auth.js`)
can become visible with a timestamp lower than a cursor another device already saved. With
`updated >= cursor` that device would never pull the record. Found by reading the code; not
reproduced.

## Decision
The first page of an incremental pull starts at `cursor − PULL_OVERLAP_MS` (60 s, shared
`pullFrom()` in `packages/shared/src/sync.ts`, used by `SyncEngine.pullCollection`). Next pages
still go by keyset after the last row. The saved cursor stays the maximum `updated` seen and
never moves backwards. Rows from the window that did not change are skipped locally by their
`updated` value (`applyRemote`), so re-reading them writes nothing. A full pull (`''`) is not
affected; a cursor that does not parse as a timestamp is used unchanged.

## Alternatives considered
- A few seconds of overlap: covers ordinary writes, but a save queued behind a long request can
  wait longer than that. 60 s re-reads at most a minute of edits, which for one household is a
  handful of rows per pull.
- A server-side commit sequence (counter written in an after-commit hook): exact, but needs a
  new field on every synced collection, a migration and a hook that serialises writes again;
  out of proportion for a gap found by reading the code.
- Save `now − overlap` as the cursor instead of reading back at query time: the same effect, but
  it changes what the stored cursor means and breaks the comparison with legacy cursors.

## Consequences
- A write that commits up to 60 s after its `updated` stamp is still pulled by every device.
  Longer delays would still be missed; the daily-or-older full resync (ADR-0047) does not cover
  them either, but no hook holds a write that long.
- Each incremental pull downloads the last minute of changes again (cheap, no local writes).
