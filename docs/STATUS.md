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
- Status: todo

## T05 — Gemini service
- Status: done
- Summary:
  - Routes `POST /api/sumlife/ai/photo|label|text` (`server/pb_hooks/ai.pb.js`), logic in
    `server/pb_hooks/lib/gemini.js`: German prompts tuned for portion estimation, `responseSchema`
    for AiMealResult/AiLabelResult, response validation + normalisation (kJ derived, clamps,
    implausible items dropped), catalog matching for `matched_food_id` (own foods win), retries
    with backoff on 429/5xx (Retry-After honoured), invalid output retried once, per-user limit
    10 requests/min, German errors `{ status, message, data: { code } }`, images only in memory
    (8 MB limit, 413 carries `max_edge_px: 1600`), magic-byte type check (JPEG/PNG/WebP/HEIC).
  - Mock mode swaps only the transport: 6 meal, 2 label, 4 text fixtures in
    `server/pb_hooks/fixtures/ai/`; headers `X-Sumlife-Mock-Scenario` / `X-Sumlife-Mock-Fixture`
    (mock mode only) simulate malformed output, 429, 503, safety block or pick a fixture.
  - `pnpm eval:photos` (`scripts/eval-photos.mjs`) runs `eval/photos/*.jpg` through the same flow and
    writes `eval/report.md` (items, grams, kcal, latency, deviation vs. `expected.json`); without
    key/photos it explains and exits 0.
  - Tests: new workspace package `server/` (`@sumlife/server`) with 59 Vitest tests (prompts,
    request building, validation, retry/backoff, rate limit, base64, matching, fixtures, eval
    script against a fake Gemini) + live smoke test skipped without key; `e2e/ai.spec.ts` (18 route
    tests: mock mode for all endpoints incl. malformed output and 429, plus the live code path
    against a fake Gemini server with its own PocketBase on port base+7).
- Notes for later tasks:
  - T11: handle `data.code` (`rate_limited`, `local_rate_limit`, `invalid_output`, `unavailable`,
    `image_too_large`, …), downscale to 1600 px before upload, show progress (worst case ~90 s).
    Web client wrappers for the AI routes are not added yet (append to `api/sumlife.ts`).
  - T04: matching queries `foods.search_text` with `~`; keep `search_text` folded (ä→ae…).
- ADRs: pending-T05-gemini-service.
- Known gaps: prompt/portion accuracy unverified without a key (human-verification); rate limit is
  in-memory per process.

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
