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
- Status: todo

## T04 — Food data & search
- Status: done
- Summary:
  - Generic foods: `server/data/usda-translations.de.tsv` (1,961 curated USDA foods, German names
    + keywords) → `server/scripts/import-usda.mjs` (downloads SR Legacy + Foundation JSON, maps
    nutrients/micros, German servings, ml for drinks) → `server/data/generic-foods.de.json`.
    Migration `1796600000_t04_foods_search_seed.js` creates `foods_fts` (FTS5 trigram + SQLite
    triggers) and upserts the seed (idempotent, keyed by fdcId). Dockerfile copies `server/data`
    to `/pb/data`.
  - `GET /api/sumlife/foods/search?q&limit` (`pb_hooks/foods.pb.js`, `lib/foods.js`,
    `lib/search.js`): umlaut folding (ä→ae/ä→a/ae→a variants), trigram candidates + JS re-rank
    (exact > prefix > typo > substring), strong matches tiered own → recently used → catalog.
    p95 ≈ 40 ms on the full seed. `search_text` maintained by hooks for every food.
  - `packages/shared/src/search.ts`: same normalisation/scoring for the client (`rankFoods()` for
    offline search in T03/T07), parity test against the server lib.
  - Open Food Facts (`pb_hooks/off.pb.js`, `lib/off.js`): `/off/barcode/:code` (own custom → cache
    → OFF v2, 404 unknown, `X-Sumlife-Cache` header) and `/off/search` (search-a-licious, cached),
    German mapping of nutriments/allergens/labels/servings, UA `Sumlife/0.1 (private
    self-hosted)`. `OFF_MOCK=1` uses recorded fixtures (`pb_hooks/fixtures/off`,
    `server/scripts/import-off-fixtures.mjs`); set in e2e and docker:test.
  - Web: `api/sumlife.ts` → `searchFoods`, `lookupBarcode` (null on 404), `searchOffProducts`;
    `features/search/useFoodSearch.ts` (debounced, cancellable, German errors); strings
    `i18n/de/search.ts`.
  - Tests: shared unit (search), web unit (wrappers + hook), e2e `foods.spec.ts` (seed, all
    acceptance queries, ranking tiers, custom foods, perf) and `off.spec.ts` (fixture mapping,
    cache hit without network, 404, search).
- Notes for later tasks:
  - T07: use `useFoodSearch(q)` / `lookupBarcode(code)`; for offline search over Dexie use
    `rankFoods(q, foods, { isOwn, isRecent })` from `@sumlife/shared`.
  - T08: custom foods get `search_text` automatically; a custom food with a barcode wins over the
    catalog in `/off/barcode`.
  - T05: match AI items via `require(`${__hooks}/lib/foods.js`).searchFoods($app, userId, name, 1)`.
- ADRs (pending): T04-food-search, T04-generic-food-seed, T04-open-food-facts.
- Known gaps: translations need a human review; 380 seed foods have no household serving (grams
  only); live OFF only checked manually during the build (see `docs/human-verification.md`).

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
