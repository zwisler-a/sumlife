# ADR-0055: Cache the logged catalog foods after each sync so the offline search finds them

- Status: Accepted
- Date: 2026-12-06
- Task: INT-OFFLINE-SEARCH
- Deciders: agent

## Context
The architecture says the local `foods` table holds "own custom foods + every food the user has
logged". The sync pull only covers own custom foods (the catalog is too large). Catalog foods were
cached only on the device that logged them, at logging time. On a second device, or after a
sign-out (which deletes the local database) and a new sign-in, the logged catalog foods were
missing. Offline, the Suche tab then showed only "Keine Verbindung – die Suche ist gerade nicht
verfügbar." and could not find foods the user had eaten before. Both search UIs (`SearchPanel`,
`FoodPicker`) already rank the local foods offline, so the gap was the data, not the ranking.

## Decision
- `SyncRemote` gets `listByIds(collection, ids)`: one `getList` per 50 ids with an
  `id = … || …` filter. It is not limited to the sync scope; PocketBase rules decide what is
  readable (catalog foods and own foods).
- After each `syncNow()` whose pulls reached the server, the engine queues `cacheFoods`: it
  collects the `food` ids of all local, non-deleted log entries, asks the server only for the ones
  missing from the local `foods` table and stores them like `repo('foods').cache()` (clean,
  `on_server = 1`, never pushed). Existing local rows are never overwritten. Ids the server does
  not return (deleted or not readable) are not asked for again until the next app start.
- Offline, the catalog search message now says what still works: "Keine Verbindung – gesucht wird
  nur in den Lebensmitteln auf diesem Gerät." Open Food Facts keeps the old message, because it
  has no local fallback.

## Alternatives considered
- Build pseudo foods from log entry snapshots (name, nutrients per gram) — no servings, flags or
  brand, and logging one would cache an incomplete record as if it came from the server.
- Sync the whole catalog — far too large for the device.
- A local search inside `useFoodSearch` — duplicates the ranking both UIs already do; without the
  data it finds nothing more.

## Consequences
A fresh device fetches each logged catalog food once (one request per 50 foods); later syncs make
no extra request unless a new entry references an uncached food. Cached catalog foods are not
refreshed when the catalog changes (same as before). Recipe ingredients and meal templates are not
included; their foods are cached when used.
