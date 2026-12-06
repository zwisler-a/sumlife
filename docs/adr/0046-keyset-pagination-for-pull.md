# ADR-0046: Page sync pulls by keyset `(updated, id)` instead of offset pages

- Status: Accepted
- Date: 2026-12-06
- Task: INT-PULL-CURSOR
- Deciders: agent

## Context
The sync pull (architecture §Sync) listed records with `updated >= cursor`, sorted by
`updated,id`, and walked offset pages (`getList(page, 200)`) with the cursor fixed for the whole
pull. When a record from an earlier page was edited on the server between two page requests, its
new `updated` moved it to the end of the result, every later row shifted left by one, and one
record was never returned. The saved cursor then advanced past it (max `updated` seen), so no
later pull fetched it either. This hits any pull of more than 200 changed records (first sync on
a new device, long offline period) while another device is writing.

## Decision
Pull pages by keyset. The first page of a pull still uses `updated >= cursor` (the saved cursor
is a timestamp, and `>=` keeps re-reading the boundary timestamp so records written in the same
millisecond are not lost). Every next page asks for records strictly after the last row of the
previous page in sort order: `updated > last.updated || (updated = last.updated && id > last.id)`,
always `getList(1, 200)`. `SyncRemote.list(collection, cursor, after?)` replaces the page number
with this optional `after` position; `FakeRemote` has the same semantics. The saved cursor stays
the maximum `updated` seen.

A record edited mid-pull gets a larger `updated`, so it lands behind the keyset and is returned on
a later page of the same pull. The `id` tie-breaker makes paging through many records with one
shared timestamp (bulk import) terminate and miss nothing.

## Alternatives considered
- Restart from the saved cursor on each page (re-query `updated >= cursor` page 1 with the
  cursor moved to the last row) — equivalent without the `id` tie-breaker only if timestamps are
  unique; with ties it would loop or need dedup logic.
- Snapshot the result (total count / server-side cursor) — PocketBase has no stable snapshot list
  API.

## Consequences
- Pulls no longer skip records under concurrent writes; each page query is an indexed range scan
  instead of an `OFFSET`, which is also cheaper for large backlogs.
- A collection that receives writes faster than one page per request could keep a pull going
  longer; each page strictly advances the keyset, so it ends once writes stop.
