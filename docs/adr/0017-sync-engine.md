# ADR-0017: Sync engine details (scoped foods pull, local bookkeeping, debug handle)

- Status: Accepted
- Date: 2026-12-06
- Task: T03
- Deciders: agent

## Context
`docs/architecture.md` fixes the sync protocol (Dexie first, push dirty, pull by `updated`
cursor, realtime, LWW on `modified_at`, soft deletes) but leaves several details open: how the
`foods` collection (global catalog + custom foods) is synced, how the client knows whether to
create or update, how ties are broken, what sign-out does with unpushed data, and how e2e tests
drive the data layer before any logging UI exists (T07).

## Decision
- **Foods pull is scoped to `owner = <user>`** (custom foods) for both pull and realtime. The
  global catalog is readable by everyone and too large to sync; catalog foods the user logs are
  cached locally with `repo('foods').cache(record)` (clean, never pushed).
- **Local bookkeeping fields** next to the record fields in Dexie: `dirty` (0/1, indexed) and
  `on_server` (0/1). Push uses update when `on_server = 1`, otherwise create with the client id;
  create → `validation_not_unique` falls back to update, update → 404 falls back to create.
  Neither field is ever sent to the server.
- **LWW details:** `modified_at` is `Date.now()` but strictly increasing per record (a second
  edit in the same millisecond still wins). A dirty local copy is kept on a tie (the server
  accepts equal timestamps). A push response replaces the local copy only if the local
  `modified_at` is still the one that was sent (edits made while a request is in flight stay
  dirty). 409 → the client fetches and keeps the server version.
- **Realtime events trigger a pull** of that collection (debounced) instead of applying the
  event payload, so the cursor stays the single source of truth. Subscriptions start together
  with the first sync and every collection is pulled once more after subscribing, closing the
  gap between the first pull and the subscription. `PB_CONNECT` after a drop → full sync.
- **An unreachable server counts as offline** (indicator "Offline", exponential retry 1 s → 60 s);
  4xx/5xx errors other than conflicts set the "Fehler" state with a German message, the record
  stays pending.
- **Writes are validated** with the collection's zod schema before they reach Dexie.
- **Sign-out deletes the local DB** even with pending changes (callers should warn when
  `useSyncStatus().pending > 0`). When nobody is signed in, leftover `sumlife-*` databases are
  removed. An expired token keeps the session open (offline use); pushes then report an auth
  error.
- **`window.__sumlife` debug handle** is installed in every build (repo access, `syncNow`,
  status, sign-out, AI queue). E2E tests (also against the Docker image) use it to write and read
  records until feature UIs exist. It exposes nothing a script on the page could not already
  read from IndexedDB.
- **AI queue:** items are processed oldest first, one at a time, only while online; network
  failures are not counted as attempts; other failures back off exponentially (5 s × 2ⁿ) and end
  in `error` after 5 attempts. Kinds without a registered handler stay pending (T11 registers
  them).

## Alternatives considered
- Pull the whole foods collection — downloads the full catalog to every device.
- Try update, then create on 404 (no `on_server` flag) — two requests for every offline create.
- Apply realtime payloads directly — duplicates merge logic and can move ahead of the cursor.
- Expose the debug handle only in dev builds — the Docker-image e2e run would lose it.

## Consequences
Feature tasks must cache catalog foods they log (`repo('foods').cache`). New Dexie indexes need a
new `version(n)` block in `apps/web/src/data/db.ts`. A permanently invalid record keeps the
indicator on "Fehler" until it is fixed or deleted locally.
