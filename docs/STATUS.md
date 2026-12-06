# Build status

One section per task (`docs/plan/tasks.md`). Each task updates only its own section: status
(todo / in progress / done / partial / blocked), summary, known gaps.

## T01 — Foundation
- Status: done
- Summary:
  - pnpm workspace (`apps/web`, `packages/shared`, `e2e`), TypeScript strict, ESLint 9 flat config +
    Prettier, Vitest 4, Playwright. `pnpm verify` = lint + typecheck + unit + e2e.
  - `server/`: PocketBase 0.40.6 pinned, `scripts/fetch-pocketbase.sh` (darwin-arm64, linux-amd64,
    linux-arm64, checksum-verified), migration `1796500000_t01_initial_collections.js` creating all
    architecture collections (+ `households`) with fields, indexes and rules; LWW hook
    (`sync.pb.js`, stale update → 409); soft-delete purge cron + superuser route
    `POST /api/sumlife/admin/purge-deleted`; example route `GET /api/sumlife/ping`; `lib/config.js`
    (`geminiMockEnabled()`), `fixtures/ai/` placeholder for T05.
  - `packages/shared`: types, zod schemas for every collection, API contracts, nutrition, units,
    dates — 53 unit tests.
  - `apps/web`: Vite 8 + React 19 + Tailwind 4 + react-router 7 + vite-plugin-pwa (German manifest,
    generated SVG/PNG icons, offline app shell); layout with header sync indicator, bottom nav and
    central + button opening the add sheet (Zuletzt · Suche · Barcode · Foto · Text); placeholder
    pages for all routes; UI kit (`src/components/ui`); theme tokens light/dark; i18n
    (`src/i18n/de/*`, typed `t()`); PocketBase client + `api/sumlife.ts`. 21 unit tests.
  - e2e: isolated PocketBase per run (temp dir, migrations, superuser, Gemini mocked), helpers
    `createUser()`, `seedFoods()` (20 German foods), `api()`, `newId()`; specs `smoke.spec.ts`
    (shell, manifest + SW, offline reload) and `collections.spec.ts` (collections/rules incl.
    "user B cannot list user A's log_entries", LWW, purge, ping).
  - Docker: multi-stage, non-root (uid 1000), `/pb/pb_data` volume, healthcheck;
    `pnpm docker:test` smoke-tests health, app shell, manifest, SW, non-root
    (`DOCKER_E2E=1` also runs the e2e suite against the container — passes).
  - CI: `ci.yml` (lint, typecheck, unit, build, image build, e2e against the container),
    `release.yml` (multi-arch push to ghcr.io; deploy job `if: false`).
- Notes for later tasks:
  - Routes: append to `apps/web/src/app/routes.tsx`; strings: add `src/i18n/de/<feature>.ts` and
    register in `src/i18n/de/index.ts`; providers: `src/app/providers.tsx`.
  - `useAddSheet().open({ meal, date, tab })` opens the add sheet; T07 replaces the tab contents in
    `features/logging/AddSheet.tsx`.
  - `SyncStatusIndicator` accepts a `status` prop; T03 feeds it from `useSyncStatus()`.
  - Hooks run each handler in its own VM: load shared code with `require(`${__hooks}/lib/x.js`)`
    inside the handler.
  - Seed data (`server/data`, T04) must be added to the Dockerfile (`COPY server/data …`).
  - Ports: dev PocketBase = base, Vite = base+1, preview = base+2, docker:test = base+5.
- ADRs: 0013 (access rules, households), 0014 (data conventions), 0015 (toolchain). Merged to main.
- Known gaps: workflow files not checked with `actionlint` (not installed locally; T17).

## T02 — Auth, onboarding, targets
- Status: todo

## T03 — Sync engine
- Status: done
- Summary:
  - `packages/shared/src/sync.ts`: client id generator (`newRecordId`), LWW decisions
    (`resolveIncoming`, `acceptsUpdate`, `canMarkPushed`, `nextModifiedAt`), cursor/purge helpers
    — unit tested.
  - `apps/web/src/data/`: Dexie DB `sumlife-<userId>` (schema v1: one table per synced
    collection with `dirty`/`modified_at` + feature indexes, `meta` cursors, `ai_queue`);
    `repo(c)` with `put/update/get/query/byIndex/softDelete/cache` (zod-validated writes);
    `SyncEngine` (push with create/update fallbacks and 409 → server version, cursor pull with
    paging, realtime-triggered pulls, pull on start/reconnect/online/every 60 s, retry with
    backoff, local purge of old soft deletes); `PocketBaseRemote`; `SessionManager` following
    `pb.authStore` (sign-out stops sync and deletes the DB); hooks `useDataSession`, `useRepo`,
    `useLiveRecords`, `useRecord`, `useSyncStatus`, `useAiQueue`; `DataProvider` (in
    `AppProviders`); `ai_queue` with `enqueueAi()` and `AiQueueProcessor` skeleton.
  - Header indicator fed by `useSyncStatus()` (Synchronisiert / Offline / n ausstehend / Fehler
    with message).
  - Tests: unit (repository, engine incl. two simulated devices against an in-memory PocketBase,
    AI queue, session/sign-out, indicator); e2e `e2e/sync.spec.ts` (two contexts: create on A
    visible on B < 5 s, offline edits → LWW on both, delete propagates, offline create survives
    reload and syncs, pending count, sign-out deletes DB, server contract for duplicate ids/409).
- Notes for later tasks:
  - Write via `useRepo('log_entries')!.put(...)` / `session.repo(c)`; read with
    `useLiveRecords('log_entries', (r) => r.byIndex('date', day), [day])`.
  - Catalog foods that get logged must be cached: `repo('foods').cache(food)` (foods pull only
    syncs own custom foods).
  - New Dexie indexes: add `this.version(2).stores({...})` in `apps/web/src/data/db.ts`.
  - T02: sign out with `signOut(pb)` from `src/data` (warn if `useSyncStatus().pending > 0`).
  - T11: `session.ai.register('photo', handler)`; enqueue with `enqueueAi(session.db, kind, payload)`.
  - E2E: `signInContext(context, user)` + `waitForSyncReady(page, user.id)` in
    `e2e/fixtures/session.ts`; `window.__sumlife` gives repo access in the browser.
  - The LWW server hook from T01 needed no change (verified by the contract test).
- ADRs: pending-T03-sync-engine.
- Known gaps: clock skew between devices can reorder LWW (accepted in ADR-0004).

## T04 — Food data & search
- Status: todo

## T05 — Gemini service
- Status: todo

## T06 — Barcode scanner component
- Status: todo

## T07 — Logging UI (core)
- Status: todo

## T08 — Recipes, saved meals, custom foods
- Status: todo

## T09 — Weight & insights
- Status: todo

## T10 — Account data & admin
- Status: todo

## T11 — AI logging UI
- Status: todo

## T12 — Nutrition extras
- Status: todo

## T13 — Web Push
- Status: todo

## T14 — Android shell + Health Connect
- Status: todo

## T15 — Activity integration UI
- Status: todo

## T16 — Release 3 features
- Status: todo

## T17 — Hardening & docs
- Status: todo
