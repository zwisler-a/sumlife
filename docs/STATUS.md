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
- Status: done
- Summary:
  - `packages/shared/src/targets.ts`: Mifflin-St Jeor BMR (divers = mean constant), activity
    factors, pace adjustment (7700 kcal/kg, clamped 0.25–1 kg/week), safety floor 1200/1500 kcal,
    default macros (protein 1.8/1.6 g/kg, fat 30 %, carbs rest, fibre 30 g), grams↔percent,
    `targetForDate()` for versioned targets, body-data validation — 46 unit tests.
  - Server: `pb_hooks/auth.pb.js` + `lib/auth.js` — `POST /api/sumlife/register` (first user →
    admin + household; later users need a valid, unexpired, unused invite; German per-field errors),
    `POST /api/sumlife/invites` (admin, 7 days, code + link), `GET /api/sumlife/household`
    (members; open invites for admins). Migration `1796600000_t02_auth.js`: 30-day sessions,
    `profiles.target_weight_kg`. PocketBase self-registration stays disabled.
  - Web: login/registration pages (German validation, invite code from `?code=`), `RequireAuth`
    guard (→ /login?next=…, → /onboarding when not onboarded; works offline), session refresh on
    start, logout in Einstellungen. Onboarding: goal → body data (+ pace/target weight) → targets
    review (editable) → reminders/show calories → install prompt → Heute; writes first `targets`
    version, weight entry, reminders, profile (`onboarded`). Einstellungen → Ziele (kcal + macros in
    g or %, new version per save, history) and → Haushalt (members, create/copy invite).
  - Tests: web unit tests for guard, forms, onboarding flow; e2e `auth.spec.ts` (empty-server
    registration/invite rules on an isolated PocketBase, invite → register → onboarding → Heute
    with computed targets, login/logout/persistent session) and `targets.spec.ts` (versions in
    grams and percent). Docker e2e passes.
- Notes for later tasks:
  - E2E: use `createOnboardedUser()` + `signIn(pageOrContext, user)` to open app pages; T01's
    smoke spec now signs in first.
  - T03: switch `features/onboarding/profileApi.ts` and `features/settings/targetsApi.ts` to
    repositories; clear Dexie when `pb.authStore` becomes empty (`logout()` in
    `features/auth/session.ts`). `useSessionUser()` gives the current user.
  - T07/T09: current target = `targetForDate(targets, date)` from `@sumlife/shared`.
  - T10: household members via `fetchHousehold()`; settings hub links live in `SETTINGS_LINKS`
    (`features/settings/SettingsPage.tsx`) — append entries.
- ADRs: `pending-T02-registration-sessions-targets.md`.
- Known gaps: the "first user becomes admin" e2e is skipped in `DOCKER_E2E` mode (needs an empty
  server; covered locally and in CI's local e2e run). Native install dialog needs a real device
  (`docs/human-verification.md`).

## T03 — Sync engine
- Status: todo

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
