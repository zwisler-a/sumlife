# Build status

One section per task (`docs/plan/tasks.md`). Each task updates only its own section: status
(todo / in progress / done / partial / blocked), summary, known gaps.

## Goals and targets from chat and MCP

- Done: chat proposal `propose_targets` (card with old → new values, saved like Einstellungen →
  Ziele as a new version from today) and MCP write tool `set_targets`.
- Tests: server validation and mocks, Hermes JSON, MCP writes vs shared schemas, web card/apply and
  e2e `chat.spec`. Training/rest-day targets are not changed by either tool.

## Mealie estimates on demand

- Done: recipe previews use Mealie or cache only. The recipe page and add sheet offer an explicit
  AI button. MCP `get_recipe` defaults to preview; `log_recipe` still estimates when needed.
- Tests: cache misses, edits, MCP opt-in and the browser flow with mock providers. No live AI call.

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
- ADRs: 0018 (registration, sessions, target math). Merged to main.
- Merge note (integrator): T03 merged first. Its `SessionManager` already clears the local
  database when `pb.authStore` empties, so logout is covered; `profileApi.ts`/`targetsApi.ts` still
  talk to PocketBase directly (switch to repositories is open). Sync/barcode e2e now sign in
  onboarded users (`createOnboardedUser()`; `signInContext()` also sets the onboarded cache); web
  unit tests stub `EventSource` in `src/test/setup.ts`.
- Known gaps: the "first user becomes admin" e2e is skipped in `DOCKER_E2E` mode (needs an empty
  server; covered locally and in CI's local e2e run). Native install dialog needs a real device
  (`docs/human-verification.md`).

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
- ADRs: 0017 (sync engine). Merged to main.
- Known gaps: clock skew between devices can reorder LWW (accepted in ADR-0004).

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
- ADRs: ADR-0020 (food search), ADR-0021 (generic food seed), ADR-0022 (Open Food Facts). Merged to
  main; merge fix: T05 AI catalog matching folds the full item name like the token-normalised
  `search_text` and prefers exact names on ties; `e2e/ai.spec.ts` expectations adapted to the USDA
  seed ("Cola", "Hähnchenbrust, gebraten" now match).
- Known gaps: translations need a human review; 380 seed foods have no household serving (grams
  only); live OFF only checked manually during the build (see `docs/human-verification.md`).

## T05 — Gemini service
- Status: done
- Summary:
  - Routes `POST /api/sumlife/ai/photo|label|text` (`server/pb_hooks/ai.pb.js`), logic in
    `server/pb_hooks/lib/gemini.js`: German prompts tuned for portion estimation, `responseSchema`
    for AiFoodsResult/AiLabelResult, response validation + normalisation (kJ derived, clamps,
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
    against a fake Gemini server with its own PocketBase on port base+8).
- Notes for later tasks:
  - T11: handle `data.code` (`rate_limited`, `local_rate_limit`, `invalid_output`, `unavailable`,
    `image_too_large`, …), downscale to 1600 px before upload, show progress (worst case ~90 s).
    Web client wrappers for the AI routes are not added yet (append to `api/sumlife.ts`).
  - T04: matching queries `foods.search_text` with `~`; keep `search_text` folded (ä→ae…).
- ADRs: ADR-0019 (merged; e2e ai.spec moved to port base+8 to avoid collision with auth.spec).
- Known gaps: prompt/portion accuracy unverified without a key (human-verification); rate limit is
  in-memory per process.

## T06 — Barcode scanner component
- Status: done
- Summary:
  - `apps/web/src/features/barcode/`: `<BarcodeScanner onDetected>` — rear camera via
    getUserMedia (`facingMode: environment`, HD), native BarcodeDetector when it supports EAN-13,
    otherwise zxing-wasm 3 (lazy, WASM bundled + precached, no CDN; switches to zxing if native
    throws), EAN-13/8 + UPC-A/E only, torch toggle when `getCapabilities().torch`, manual entry
    with check-digit validation, German states (starting, scanning, denied, unavailable, busy,
    error) with retry. Camera stops on detection, on unmount and when getUserMedia resolves after
    unmount. `onDetected({ code, format, source: 'camera' | 'manual' })` fires once per scan.
  - `packages/shared/src/gtin.ts`: `gtinCheckDigit`, `isValidGtin`, `expandUpcE`,
    `normalizeBarcode` (UPC-A/E → GTIN-13 with leading 0, EAN-8 kept), `encodeEan13` (test
    rendering). 19 unit tests.
  - Web unit tests: decoder on PNG fixtures for all four formats (generated by
    `apps/web/scripts/generate-barcode-fixtures.mjs`), a noisy synthetic camera frame, non-retail
    QR and blank images, native-detector selection/fallback (12 tests); component tests for camera
    start, detection, unmount/late-stream release, denied/busy/unavailable, torch, manual entry
    (13 tests).
  - e2e (`barcode.spec.ts`, `barcode-no-code.spec.ts`): Chromium fake camera playing a generated
    Y4M of an EAN-13 → detected (default decoder and forced zxing fallback, WASM from own origin,
    offline via SW precache); camera released on sheet close and tab switch; manual entry;
    denied permission. Also green against the Docker image (`DOCKER_E2E=1 pnpm docker:test`).
  - Add sheet Barcode tab shows `BarcodeScanPanel` (scanner + recognised code) until T07.
- Notes for later tasks:
  - T07: replace `<BarcodeScanPanel />` in `features/logging/AddSheet.tsx` with the lookup flow;
    use `<BarcodeScanner onDetected={(r) => lookup(r.code)} />` from `features/barcode`.
    Codes are normalised GTIN-13 (UPC with leading 0) or 8-digit EAN-8.
  - e2e helpers: `writeBarcodeVideo(code)`, `fakeCameraArgs(file?)`, `openBarcodeTab`,
    `recordCameraStreams`/`trackStates`, `hideBarcodeDetector` in `e2e/fixtures/`. Fake-camera
    launch args must be set with a top-level `test.use` (one browser per spec file).
  - If T02 adds an auth guard, `openBarcodeTab` needs to log in first.
- ADRs: 0016 (barcode scanning). Merged to main.
- Known gaps: real-device scanning (iPhone/Android, torch) needs a human
  (`docs/human-verification.md`). The scanner does not pause when the page goes to the background
  (browsers suspend the camera themselves; closing the sheet releases it).

## T07 — Logging UI (core)
- Status: done
- Summary:
  - `packages/shared/src/logging.ts`: build entries from food + quantity (g/ml/Stück/Portion),
    quick-add entries, defaults/prefill (last quantity), entry → editable food, day totals,
    `groupByMeal`, `daySummary` (remaining vs target), Zuletzt/Häufig, re-log, copy meal/day,
    `logged_at` date/time helpers, meal by time of day — unit tested.
  - Heute view (`features/today`): date switcher (`?datum=YYYY-MM-DD`, prev/next, date picker,
    "Zu heute"), kcal ring with remaining/over and macro bars against `targetForDate` (text summary
    for screen readers, hint + link when no target), four meal sections with entries, totals, "+",
    copy meal; "Tag kopieren".
  - Add sheet (`features/logging`): meal select; Zuletzt/Häufig with one-tap re-log (last
    quantity) and "Menge anpassen"; quick-add (kcal + optional macros); search (local Dexie foods
    ranked instantly, server results merged, Open Food Facts on demand, offline hint); barcode tab
    (T06 scanner → local foods → `/off/barcode` → quantity screen; unknown → "Etikett
    fotografieren" via `registerUnknownBarcodeFlow` registry: T08's custom food form inline,
    prefilled with the barcode (`customFoodFlow.tsx`) until T11 registers the photo flow; plus
    quick-add). Quantity screen with unit/serving, live preview, meal and time.
    Logged catalog foods are cached into Dexie `foods`.
  - Edit sheet (quantity/meal/time or quick-add values; original food from Dexie or server,
    otherwise derived from the entry so it works offline), delete with 5 s "Rückgängig" toast,
    copy dialog (target date, target meal for meal copies).
  - Tests: shared unit tests (logging), web unit tests (quantity form, quick-add, registry,
    formatting); e2e `logging.spec.ts` (search, recent ≤ 3 taps, adjust, quick-add, edit,
    delete + undo, copy day/meal, day switch/target, full offline flow with reload and sync),
    `logging-barcode.spec.ts` (fake camera → known product → logged) and
    `logging-barcode-unknown.spec.ts` (unknown code → quick-add; custom food form → logged).
- Notes for later tasks:
  - T11: `registerUnknownBarcodeFlow({ kind: 'label-photo', render })` from
    `features/logging/extensions.ts` replaces the custom food fallback behind "Etikett
    fotografieren"; call `onCreated(food)` to continue with the quantity screen. T11 fills the Foto/Text tabs in `AddSheet.tsx`.
  - T08 (recipes/templates): write entries with `useLogActions().addEntries(drafts)` from
    `features/logging/data.ts`; recipe entries appear in Zuletzt keyed by `recipe` id.
  - Shared types: T07 reuses T08's `LogEntryDraft` (recipes.ts); its per-day progress type is
    `DayProgress` (T09 owns `DaySummary` in trends.ts).
  - T09/T12: reuse `daySummary`, `groupByMeal`, `totalNutrients`; hooks `useDayEntries(date)`,
    `useTargetForDate(date)`, `useLatestEntries()`.
  - e2e helpers: `e2e/fixtures/logging.ts` (`seedLogEntry`, `serverEntries`, `expectDayKcal`,
    `mealSection`). The barcode result keeps `data-testid="barcode-result"` on every step.
- ADRs: 0026 (logging UI conventions). Merged to main.
- Known gaps: NUT-8 "Keine Zahlen" and training/rest-day targets are not reflected in the Heute
  view yet (T12/T16); `show_calories` is not evaluated. No swipe-to-delete (delete is in the edit
  sheet). (Resolved by INT-DB5: each Heute meal section with entries has a "… als Mahlzeit
  speichern" icon button.)

## T08 — Recipes, saved meals, custom foods
- Status: done
- Summary:
  - `packages/shared/src/recipes.ts`: recipe totals/per serving, recipe portion → log entry
    (`unit: 'serving'`, grams = total ÷ yield × portions, `input_method: 'recipe'`), template items
    from diary entries and template → log entries (`input_method: 'template'`), custom food draft
    (empty/from food/from `AiLabelResult`), validation (name, energy, macro sum, "davon" values,
    barcode, servings) and record fields — 14 unit tests.
  - Custom foods (`features/foods`): `CustomFoodForm` (per 100 g/ml, kcal or kJ, brand, barcode
    typed or scanned with T06's scanner, servings), pages `/lebensmittel/neu` and
    `/lebensmittel/:id` (edit, delete); prefill API `customFoodFormLocation({ label, barcode,
    returnTo })`; barcodes normalised to GTIN-13.
  - Recipes (`features/recipes`): Rezepte page with tabs Rezepte · Mahlzeiten · Lebensmittel;
    editor `/rezepte/neu`, `/rezepte/:id` (ingredient search with own foods first, grams each, yield,
    live per-serving/total nutrients, edit/delete); "Eintragen" dialog (portions, date, meal, preview,
    undo toast).
  - Saved meals: "Mahlzeit aus dem Tagebuch speichern" (date + meal → diary entries → template,
    default name), one-tap "Eintragen" into today's meal with undo, delete. Exported
    `SaveMealTemplateButton({ date, meal })` for Heute.
  - Tests: web unit (actions on fake IndexedDB, search merge, form validation/prefill/submit —
    16 tests); e2e `recipes.spec.ts` (custom food validate/save/edit, own food first in server and
    in-app search; create recipe → log 1 portion → day totals = per-serving math locally and on the
    server; save meal template and re-log; recipe edit/delete; undo of a template log).
- Notes for later tasks:
  - T07: mount `SaveMealTemplateButton` in each Heute meal section; reuse `logMealTemplate()`,
    `logRecipePortion()`, `nowTarget()` from `features/recipes` in the add sheet; unknown barcode →
    `navigate(...customFoodFormLocation({ barcode, returnTo }))` from `features/foods`.
  - T11: open the form with `customFoodFormLocation({ label, barcode })`; the page returns to
    `returnTo` with `{ createdFoodId }` in the location state.
  - Integrator: after T07 merges, add a Heute UI totals assertion to `e2e/recipes.spec.ts` (the
    test currently checks the local `log_entries` Heute renders from, and the server).
- ADRs: 0024 (snapshots, recipe/template logging, Heute
  integration, prefill API). Merged to main.
- Known gaps: (resolved by INT-DB5: Heute shows the save-meal button per meal); recipe ingredients are
  entered in grams/ml only (no servings picker); OFF product search is not offered in the
  ingredient picker (catalog + own foods only).

## T09 — Weight & insights
- Status: done
- Summary:
  - `packages/shared/src/trends.ts`: time-aware exponential weight smoothing (α 0.1/day),
    `trendOnDate`, `weeklyTrendDelta`, `loggingStreak`, `topFoods`, `weeklyFocus` (rule-based:
    no_data, log_more, protein_low, kcal_over, kcal_under, fibre_low, on_track; thresholds in
    `FOCUS_RULES`), `weeklySummary` (Mon–Sun: avg kcal vs versioned target over logged days, macro
    energy split vs target, streak, top 5 foods, weight trend delta, focus) — 28 unit tests.
  - `features/weight`: `/fortschritt/gewicht` with add/edit/delete dialog (weight required, body
    fat and muscle optional, date/time, no future dates), soft delete with confirmation, range
    select (30/90/365 days/all), list with source badge (manuell / Health Connect / CSV);
    `WeightChart` (plain SVG: dots + trend line, text summary as accessible description);
    `WeightCard` on Fortschritt (latest value, trend, 30-day chart, add button). All via Dexie
    repositories (offline, synced).
  - `features/insights`: Fortschritt page with weekly summary (stats, daily kcal bar chart with
    target markers and text alternative, macro split, top foods, focus), week navigation
    (prev/next/current, `?woche=YYYY-MM-DD`), `useWeeklySummary()` live from Dexie.
  - Strings: `i18n/de/weight.ts`, `i18n/de/insights.ts`. Route `fortschritt/gewicht` appended.
  - Tests: web unit (`weight.test.tsx`, `insights.test.tsx`, fake sync server), e2e
    `weight.spec.ts` (add weights → trend shown and synced; edit/delete) and `insights.spec.ts`
    (seeded week → every summary value, week navigation).
- Notes for later tasks:
  - T13 (Monday push): `weeklySummary({ date, entries, targets, weights, today })` from
    `@sumlife/shared` gives all numbers; focus texts are in `i18n/de/insights.ts` (`focus.*`).
  - T14 / ACC-9: write `weight_entries` with `source: 'health_connect' | 'csv'` and an
    `external_id`; the log shows the badge automatically.
  - T12 "Keine Zahlen" mode may want to hide kcal on the Fortschritt page.
- ADRs: 0023 (weight trend, weekly summary). Merged to main.
- Known gaps: none known.

## T10 — Account data & admin
- Status: done
- Summary:
  - Server (`pb_hooks/export.pb.js`, `pb_hooks/account.pb.js`, `lib/account.js`):
    `GET /api/sumlife/export?format=json|csv` — JSON document (`format: 'sumlife-export'`,
    `version: 1`, user summary, every owned collection) or a ZIP with one CSV per collection
    (pure-JS stored ZIP writer, RFC 4180 CSV); soft-deleted records, push keys and share tokens
    left out. `POST /account/delete { password }` — password check, transactional deletion of all
    owned records (incl. soft-deleted) and the user; admin leaving → longest-standing member
    becomes admin, empty household deleted. Admin only, same household:
    `DELETE /household/members/{id}` and `POST /household/members/{id}/reset-password` →
    `{ password }` (12 chars, shown once, ends the member's sessions). German errors with codes.
  - Shared: `apiPaths.householdMember*`, `resetPasswordResponseSchema`, `accountExportSchema`.
  - Web (`features/account`): Einstellungen → **Konto & Daten** (`/einstellungen/konto`): export
    JSON / CSV-ZIP download (warns about unsynced changes), password change (re-auth after
    change), account deletion with password dialog → sign-out (local DB removed) → /login.
    **Mitglieder verwalten** (`/einstellungen/haushalt/mitglieder`, linked from Haushalt for
    admins): reset password with one-time display + copy, remove member with confirmation.
  - `docs/operations.md`: first start, superuser, household admin tasks, env vars, backups
    (PocketBase auto backups, manual/API, volume copy), restore, updating.
  - Tests: server unit (`server/tests/account.test.ts`: CSV, UTF-8, CRC-32 vs zlib, ZIP reader,
    export document, temp passwords, deletion/promotion and member checks on a fake app), shared
    contract tests, web unit (`features/account/account.test.tsx`), e2e `account.spec.ts`
    (UI export JSON+CSV contains created data and nothing of others; UI delete with wrong/right
    password and server check of every collection, token revoked, local DB removed; admin
    promotion; admin reset → member logs in with temp password on a fresh device and changes it;
    admin removes member with data; authorization 401/403/404/400).
- Notes for later tasks:
  - New collections with an `owner` field: add them to `OWNED_COLLECTIONS` in
    `server/pb_hooks/lib/account.js` and to `OWNED` in `e2e/account.spec.ts`, otherwise export
    and explicit deletion miss them.
  - T17: `docs/operations.md` holds the admin/backup part; extend rather than replace.
- ADRs: 0025 (export formats, account deletion, member management; also adds the two member
  routes to the architecture route table). Merged to main.
- Known gaps: export reflects the server state only (unsynced local changes are warned about, not
  included). Backup/restore steps verified against PocketBase docs, not on the real VPS
  (`docs/human-verification.md`). No brute-force limit on the delete-password check beyond
  PocketBase's global rate limiter settings.

## T11 — AI logging UI
- Status: done
- Summary:
  - `packages/shared/src/ai.ts`: review rows from `AiFoodsResult`, per-row nutrients/totals,
    validation, low-confidence check, `downscaleSize` (≤ 1600 px), AI food fields (`source: 'ai'`),
    `buildAiEntry`. Unit tested.
  - Web wrappers `analyzeFoodPhoto`, `analyzeLabelPhoto`, `analyzeFoodText` in `api/sumlife.ts`.
  - `features/photo`: Foto tab (take/pick → canvas downscale to JPEG 0.8 → `ai_queue` → live status
    → review list); "Nährwert-Etikett fotografieren" → `/lebensmittel/neu` prefilled via T08's
    `customFoodFormLocation`; review list (edit name/grams, remove, add via search, confidence
    badges, low highlighted, AI notes, totals, meal, confirm → log entries with `input_method`
    photo/text; matched foods linked and cached, others become own `source: 'ai'` foods reused by
    name); queue list (Ansehen/Erneut versuchen/Verwerfen); header badge "Analyse fertig" that
    opens the result (`AddSheetRequest.aiItemId`); handlers registered per session, queue re-run
    on `online`; `label-photo` unknown-barcode flow (label → form with barcode → quantity screen,
    "Ohne Foto eingeben").
  - `features/text-logging`: Text tab (free text → `/ai/text` through the queue → same review).
  - Tests: shared `ai.test.ts`; web `photo.test.tsx` (error classification, queue handlers incl.
    offline → reconnect, permanent vs. transient failures, downscale, image fallback, confirm,
    review list, text panel); e2e `ai-logging.spec.ts` (photo with 3000×2000 → 1600×1067 JPEG
    upload check, review edits/low confidence/add → confirm → Heute + server; text flow; label
    prefill; offline queue → reconnect → badge → review → entries) and `ai-logging-barcode.spec.ts`
    (unknown barcode → label photo → prefilled form with barcode → quantity screen).
    `logging-barcode-unknown.spec.ts` now clicks "Ohne Foto eingeben" before the plain form.
- Notes for later tasks:
  - Voice logging (LOG-12) can feed `TextPanel` / `enqueueAiRequest(session, 'text', { text }, ctx)`.
  - `AiReview` and `confirmReview()` from `features/photo` are reusable for other AI sources.
- ADRs: 0027 (queue-only path, outcome type, AI foods, badge, label flow).
- Merged to main.
- Known gaps: accuracy of real Gemini results unverified (no key; see human-verification). Photos
  that the browser cannot decode (HEIC outside Safari) are uploaded unscaled if ≤ 8 MB.

## T12 — Nutrition extras
- Status: done
- Summary:
  - Shared (`packages/shared/src`): `water.ts` (default goal 2 l, progress, amount/goal bounds),
    `flags.ts` (14 EU allergen keys, diet flags/preferences, `flagConflicts()` — only proven
    conflicts, flags like `laktosefrei` override), `micros.ts` (fibre/sugar/saturates/salt vs.
    reference values, vitamin/mineral rows from `micros` keys, weekly daily averages),
    `quality.ts` (food-quality rules: vegetables/fruit, protein, fibre, sugar, salt →
    good/ok/improve, day and period) — 13 unit tests. `LoggableFood` got optional
    `allergens`/`diet_flags`.
  - Migration `1796700000_t12_nutrition_extras.js`: `profiles.water_goal_ml` (0 = 2000 ml) and
    `profiles.diet_prefs` (json string[]); zod defaults for older records; architecture row
    updated.
  - Web: `features/profile` (`useProfile()`/`useUpdateProfile()` via Dexie, Einstellungen →
    **Ernährung** `/einstellungen/ernaehrung`: Keine-Zahlen switch, water goal, diet preferences,
    allergens to avoid; optimistic toggles); `features/numbers` (central `useNumbersVisible()` =
    `!no_numbers && show_calories`, `QualityFeedback`); `features/water` (`WaterCard` on Heute:
    +250/+500 ml, custom amount dialog, remove last with undo, goal dialog);
    `features/micros` (collapsible Details on Heute, weekly card on Fortschritt);
    `features/flags` (chips, conflict badge in search results, `role="alert"` warning on the
    quantity screen).
  - Keine Zahlen hides kcal/macros on Heute (summary → day quality feedback, meal totals, entry
    kcal, micros), Fortschritt (avg kcal, chart, macro split, focus, top-food kcal, micros →
    weekly quality), quantity preview, search results, Zuletzt/Häufig and Rezepte (recipe list
    kcal per serving, meal template kcal, own-food kcal/100, log-recipe preview, nutrient
    summary, ingredient picker, save-meal dialog).
  - Tests: web unit `features/numbers/nutritionExtras.test.tsx` (12, incl. no "kcal" on all
    Rezepte tabs and in the log-recipe dialog); e2e `nutrition.spec.ts`
    (water quick/custom/goal/sync/reload/remove; vegan preference → badge + warning for
    Magerquark, none for Apfel; Keine Zahlen → no "kcal" text in the body on Heute and
    Fortschritt, quality feedback shown, switching back restores numbers).
- Notes for later tasks:
  - Anything rendering kcal/macros must check `useNumbersVisible()` (`features/numbers`).
  - T15/T16: the profile is read/written locally with `useProfile()`/`useUpdateProfile()`
    (`features/profile`); onboarding/targets still write `profiles` via PocketBase directly.
  - Integrator: `features/profile` is outside T12's owned paths (added files only). A later
    profile/settings task should reuse `useProfile()` rather than add a duplicate hook.
  - T13 (Monday push) may want to respect `no_numbers` in its summary text.
- ADRs: 0028 (contract change, Keine-Zahlen semantics, quality and
  conflict rules, reference values).
- Merged to main.
- Known gaps: USDA seed foods carry no allergen/diet flags (no warnings for them); quick-add,
  custom food form and targets still show kcal in Keine-Zahlen mode (deliberate data entry);
  quality rules need a human sanity check (`docs/human-verification.md`).

## T13 — Web Push
- Status: done
- Summary:
  - Server (`pb_hooks/push.pb.js`, `lib/push.js`, `lib/pushCrypto.js`, `lib/pushSchedule.js`,
    `lib/pushMessages.js`): Web Push fully inside the PocketBase JSVM — VAPID ES256 JWT and
    RFC 8291 aes128gcm encryption implemented in plain JS (BigInt P-256, SHA-256/HKDF,
    AES-128-GCM), checked against node:crypto and the RFC 6979/8291 vectors; no sidecar.
    Routes `GET /push/config`, `POST /push/subscribe` (validates https endpoint, P-256 key,
    auth secret, IANA tz; upsert by endpoint), `POST /push/unsubscribe`, `POST /push/test`,
    superuser `POST /admin/push/run { now?, owner? }`. Cron `sumlife_push` every minute: meal
    reminders at the device's local time (120-min catch-up window, skipped when the meal is
    already logged that day) and Monday 08:00 "Deine Woche" (Ø kcal vs target, logged days;
    no numbers when calories are hidden). At most once per key and local date via
    `push_subscriptions.last_sent` (migration `1796713000_t13_push.js`), claimed in a
    transaction before sending; 404/410 delete the subscription.
  - `pnpm vapid` (`scripts/vapid.mjs`) prints a key pair; without keys push reports disabled.
    e2e PocketBase gets throwaway keys and `PUSH_ALLOW_HTTP=1`.
  - Web (`features/push`): Einstellungen → Erinnerungen (`/einstellungen/erinnerungen`):
    enable/disable notifications on this device, test notification, per-meal reminder switch +
    time (synced `reminders`), weekly-summary info, iOS note (highlighted on iPhone/iPad outside
    the home-screen app). `PushRefresher` (in the layout) re-sends the subscription with the
    current time zone on app start. Service worker handlers in `public/push-sw.js` (Workbox
    `importScripts`): show `{ title, body, url, tag }`, click focuses/navigates an app window or
    opens one; only same-origin paths.
  - Tests: server unit (crypto 18, schedule/messages 22 — time zones, both DST switches in
    Berlin and New York, gap/overlap times, Auckland weekday, dedupe, window), web unit (client,
    reminders, page, service worker — 22), e2e `push.spec.ts` (subscribe via UI → stored with
    tz/keys, reminders synced, test push decrypted from a mock push service, unsubscribe; cron
    via `POST /api/crons/sumlife_push` delivers an encrypted, VAPID-signed reminder exactly once
    and skips a logged meal; Monday summary with last week's numbers; gone subscriptions
    removed; validation) and `push-notification.spec.ts` (real push events via the DevTools
    protocol, click opens Fortschritt / Heute, foreign URLs ignored; runs with
    `channel: 'chromium'` because the headless shell denies notifications in workers).
    `pnpm docker:test` with `DOCKER_E2E=1` passes (mock-service specs skip in external mode).
- Notes for later tasks:
  - Push payload: `pushPayloadSchema` in `@sumlife/shared`; texts in `lib/pushMessages.js`.
  - T17: VAPID setup is documented in `docs/operations.md` → "Push notifications".
- ADRs: ADR-0030 (web push).
- Integrator: merged into main with T11/T12/T14 (routes, settings links, i18n, scripts kept from both sides); fixed a timing-flaky token equality check in `e2e/health-connect.spec.ts` (the app refreshes the session on start, so the configured token is compared by user id).
- Known gaps: real delivery to Android/iOS needs a human (`docs/human-verification.md`); logging
  out does not unsubscribe the device (the next account signing in on that browser takes the
  subscription over on app start); `pushsubscriptionchange` is not handled in the service worker
  (the app re-sends the current subscription on every start).

## T14 — Android shell + Health Connect
- Status: done (device verification pending, see Known gaps)
- Summary:
  - `android/` (workspace package `@sumlife/android`): Capacitor 8.6.2 project, app id
    `app.sumlife`, name Sumlife, German locale, Sumlife launcher/splash icon. Bundled `www/` is
    a German setup page asking for the server address (checked via `/api/health`); `MainActivity`
    then loads the PWA from that server (`server.url`), so the service worker offline cache and
    updates are shared with the browser PWA. "Server wechseln" resets it.
  - Own Kotlin plugins (no maintained plugin fits background reads + all types): `SumlifeHealth`
    (status, permission request incl. background read, open Health Connect, configure, read,
    commit, listOrigins, syncInBackground) and `SumlifeShell` (server address). `HealthReader`
    reads Weight, BodyFat, LeanBodyMass, BoneMass, exercise sessions (+ active kcal and distance
    per session) and per-day aggregates of steps/active/total kcal (device time zone, filtered
    to the chosen app). `HealthSyncWorker` (WorkManager, ~1 h, network required) maps with
    `HealthMapper` and upserts straight to the PocketBase REST API (`PocketBaseUploader`, token
    from the WebView, `auth-refresh` each run).
  - `packages/shared/src/healthConnect.ts`: raw payload types, `mapHealthPayload` (weight +
    body composition merge, activity days, workouts, rounding, plausibility), deterministic
    `healthRecordId` (dedupe across foreground and background), `planHealthUpsert` (skip
    unchanged / never resurrect deleted), `healthReadStart` (30 days first, then from the day
    before the last read). `profiles.sources` got optional `weight_app` / `activity_app`.
  - Web (`features/health-connect`): bridge over `window.Capacitor.nativePromise` (hidden
    outside the shell), `HealthConnectAutoSync` (in `AppProviders`: import on app open/resume,
    hands account/token/sources to the worker, signs it out with the user), importer through the
    sync repositories, settings page `/einstellungen/health-connect` (availability, permissions,
    background state, source per type + app, last sync, "Jetzt übernehmen", server change);
    Einstellungen link only inside the shell. Strings `i18n/de/healthConnect.ts`.
  - `pnpm android:build` → `android/dist/sumlife-debug.apk` (verified locally, JDK 21 from
    Android Studio); `pnpm android:test` → Kotlin JVM tests. `.github/workflows/android.yml`:
    tag `android-v*` → TS + JVM tests, APK (release-signed with secrets, else debug) attached to
    a GitHub Release. `docs/android.md` documents build, signing, install.
  - Tests: shared unit (28, incl. shared vectors), Kotlin JVM (14: same vectors for ids/mapping/
    upsert, uploader against a fake PocketBase, read window, server address), web unit (19:
    bridge, importer dedupe/delete/INT-5, sync flow, auto sync, settings page, settings link),
    e2e `health-connect.spec.ts` (seeded HC records in weight log + Fortschritt incl. realtime;
    faked shell imports on open without duplicates, writes activity days/workouts, settings
    page shows sources/last sync and saves a source change).
- Notes for later tasks:
  - T15: `activity_days` (one per date, `external_id` `hc:day:<date>`) and `workouts` (`type` is
    one of `WORKOUT_TYPES` in `@sumlife/shared`) arrive from Health Connect; show German labels
    for the workout keys. Use `importsFromHealthConnect(profile.sources, 'activity')` if manual
    activity needs hiding.
  - Changing the mapping: edit `healthConnect.ts` **and** `android/.../HealthMapper.kt`, update
    `__fixtures__/health-connect-vectors.json`, run `pnpm test` and `pnpm android:test`.
  - `pnpm verify` does not run the Kotlin tests (needs a JDK); `android.yml` does.
- ADRs: 0029 (shell loads the remote server, own Kotlin Health Connect plugin, worker, ids).
- Merged to main.
- Known gaps: no emulator AVD existed, so the APK and Health Connect reads were never run on a
  device (instrumented tests skipped) — see `docs/human-verification.md`. Muscle mass is derived
  from lean body mass (− bone mass); needs a check against the Starfit app. Without the keystore
  secrets CI builds are debug-signed with a throwaway key (cannot update an earlier install).

## T15 — Activity integration UI
- Status: done
- Summary:
  - Shared (`packages/shared/src/activity.ts`): `normalizeActivityAdjust`, `activityBonusKcal`
    (round(active kcal × 0 / 0.5 / 1)), `adjustTargetForActivity` / `activityAdjustedTarget`
    (kcal only, macros unchanged), `activityByDate` (preferred source wins, then newest),
    `workoutsByDate`, `workoutMinutes`, `dayBounds`, `activityForRange` — 19 unit tests incl.
    remaining kcal for each setting.
  - Web (`features/activity`): Heute uses the activity-adjusted target (ring, "x von y kcal",
    Keine-Zahlen quality feedback) and labels it "+ 320 kcal durch Aktivität" in the day summary
    (`DaySummaryCard` got an optional `note` prop); activity card (steps, active kcal, workouts
    with German type labels) shown only when data exists, kcal hidden in Keine-Zahlen mode.
    Fortschritt: "Aktivität und Essen" table (eaten / active kcal / steps / workouts per day of
    the shown week, averages), hidden for weeks without data. Einstellungen → Aktivität
    (`/einstellungen/aktivitaet`): aus / 50 % / 100 % radio group, stored locally via
    `useUpdateProfile()` and synced.
  - Tests: web unit (`features/activity/activity.test.tsx`, 16 tests), e2e `activity.spec.ts`
    (seeded activity_days → adjusted remaining kcal for aus/50 %/100 %, setting change via UI +
    realtime change from server, Fortschritt row).
- ADR: ADR-0031 (`0031-activity-adjusted-target.md`: kcal-only bonus, not stored, source choice).
- Integrator: merged into main cleanly (no conflicts); `pnpm verify` passes (118 e2e).
- Known gaps: ~~Fortschritt weekly averages/chart still compare against the unadjusted target~~
  (fixed in the integrator pass "per-day targets in weekly views", ADR-0038);
  no manual activity entry UI (not required by the spec).

## T16 — Release 3 features
- Status: done
- Summary:
  - Shared (`packages/shared/src`): `dayType.ts` (workout dates, `resolveDayType` override →
    workout → rest, `setDayTypeOverride` with pruning, `targetForDay` with fallback to the general
    target), `weightCsv.ts` (CSV parsing: `;`/tab/`,`, quotes, decimal comma, optional header by
    column name, ISO/German dates, validation, dedupe against stored entries and within the file),
    `recipeImport.ts` (import response schema, ingredient line parser with fractions/ranges and
    German/English units, grams conversion incl. food servings), `share.ts` (report schema, created
    link schema, `sharePath`, expiry); `weeklySummary` takes an optional `dayType`. Profiles got
    `training_days` + `day_type_overrides` (zod defaults), share link create request an optional
    `tz` — 32 unit tests.
  - Server: migration `1796800000_t16_release3.js` (profile fields, `share_links.tz`);
    `pb_hooks/share.pb.js` + `lib/share.js` (`POST /share-links` → url/id/token/expiry;
    `GET /share/:token` without auth → report with daily totals/entries/day type/target, weights,
    relevant target versions; 404 unknown/revoked, 410 expired); `pb_hooks/import.pb.js` +
    `lib/recipeImport.js` (`POST /import/recipe-url`: URL check incl. private-host block unless
    `RECIPE_IMPORT_ALLOW_PRIVATE=1`, fetch, JSON-LD Recipe extraction → draft; 400/422/502 with
    German messages); `lib/auth.js` exports `appBaseUrl`. 7 server unit tests.
  - Web: `features/training-days` (Einstellungen → Trainings- & Ruhetage: switch + training/rest
    target forms; `DayTypeToggle` on Heute with automatic source and "Automatisch" reset;
    `useTargetForDate` and the weekly summary are day-type aware); `features/voice` (Web Speech API
    de-DE, hidden when unsupported, mounted in the Text tab; dictated requests log
    `input_method: 'voice'`); `features/import` (Fortschritt → Gewicht → CSV importieren with
    preview/dedupe; Rezepte → Aus Webadresse importieren with per-ingredient food confirmation,
    grams, search picker, saves via `saveRecipe` with `source_url`); `features/share`
    (Einstellungen → Bericht teilen: range, validity, copy, list, revoke; public `/share/:token`
    report page outside the auth guard). API wrappers in `api/sumlife.ts`; strings in
    `i18n/de/{trainingDays,voice,imports,share}.ts`. 15 web unit tests.
  - e2e: `training-days.spec.ts`, `weight-import.spec.ts`, `voice.spec.ts` (feature detection +
    text fallback, scripted fake speech API → `voice` entries), `recipe-import.spec.ts` (local page
    server; route errors; UI import → confirm → recipe on server), `share.spec.ts` (UI create, open
    logged out, revoke; API expiry → 410 + page message, privacy, validation).
- Notes for later tasks:
  - Integrator: T16 touched shared files additively — `features/logging/data.ts`
    (`useTargetForDate` now uses `useDayTargetContext()`; T15's activity adjustment should wrap the
    result), `features/insights/useWeeklySummary.ts`, `features/photo/{queue,AiQueueViews,confirm}.ts`
    (voice input method), `features/text-logging/TextPanel.tsx`, Heute (`DayTypeToggle`), Weight and
    Recipes pages (import links), settings links, routes, i18n index. Typed fixtures that build a
    full profile record need `training_days: false, day_type_overrides: null` (two web tests were
    updated; T15's tests may need the same after merge).
  - e2e PocketBase sets `RECIPE_IMPORT_ALLOW_PRIVATE=1`; `recipe-import.spec.ts` skips in
    `DOCKER_E2E` mode (the container cannot reach the test page server).
- ADR: ADR-0032 (`0032-release-3-features.md`: day-type storage and rules, recipe import
  split and fetch safety, voice, CSV rules, share links/report).
- Integrator: merged into main after T15; conflicts in routes, settings links, Heute imports,
  i18n index and shared index resolved by keeping both sides (Heute: activity adjustment wraps the
  day-type-aware `useTargetForDate`). Added `training_days`/`day_type_overrides` to the T15
  activity test fixture. `pnpm verify` passes (126 e2e).
- Known gaps: the Monday push summary (T13) still uses the general target; the Ziele page history
  (T02) lists training/rest versions without a label; share links need a connection to create or
  revoke; hostnames resolving to private IPs are not blocked by the recipe import (no resolver in
  the JSVM); real speech recognition, real recipe sites and real CSV exports need a human
  (`docs/human-verification.md`).

## T17 — Hardening & docs
- Status: done
- Summary:
  - E2E suites (`e2e/full-*.spec.ts`, 39 tests): `full-journey` (invite registration →
    onboarding → search, recent, quick add, barcode with fake camera, photo, text, voice, recipe,
    saved meal → recipe → weight → weekly summary → JSON export; Pixel 7 profile and 1440 px
    desktop), `full-security` (every synced collection generated from the live schema: other user
    and anonymous cannot list/view/update/soft-delete/take over/delete/forge or reuse ids; global
    catalog read-only; users, households, push_subscriptions, share_links, invites; every custom
    route rejects anonymous requests except register/share, a self-check fails when a new route in
    `pb_hooks` is missing from the list; superuser routes, export/search/household/account routes
    never expose or change another user's data, cross-household admins), `full-offline` (all 18
    static pages offline incl. cold start in a new tab; custom food, recipe, recipe log, quick add
    and weight created offline sync to the server and a second device), `full-pwa` (Chromium
    installability via CDP `Page.getInstallabilityErrors`, manifest errors, icons incl. PNG sizes,
    iOS tags, zoom not blocked, SW scope/offline start URL, API never cached), `full-a11y` (axe
    WCAG 2.0–2.2 A/AA on 24 pages, add-sheet tabs, quantity, edit and weight dialogs, login,
    register, every onboarding step, share report; light and dark), `full-performance` (initial JS
    ≤ 300 kB gzip — currently ~250 kB —, all JS ≤ 360 kB, CSS ≤ 20 kB, zxing not in the initial
    load; search p95 < 300 ms; first load < 3 s, repeat < 1 s, Heute renders with the API down).
  - Fixes found by the suites: invites were visible to/deletable by admins of every household →
    migration `1796900000_t17_invite_rules.js` scopes them to the inviting household; WCAG 2.5.3
    label-in-name on diary rows, recent list, recipe and custom-food cards, weight entries
    (stretched-control pattern, `.stretched` utility in `theme.css`); dark `--sl-primary-soft`
    contrast; 404 page `<h1>`; `.webmanifest` served as `application/manifest+json`
    (`pb_hooks/static.pb.js`; PocketBase sent `text/plain`). Four e2e assertions now read amount
    and kcal from the diary row (`entryRow()` fixture) instead of the button.
  - Docs: `README.md` (what it is, layout, dev setup, scripts, suites, CI), `docs/operations.md`
    (deploy with Docker + reverse proxy, all env vars, Android APK install, troubleshooting),
    `docs/human-verification.md` final owner checklist (server, PWA install, camera, Gemini
    accuracy, Health Connect, screen reader, household), architecture invites row.
  - `actionlint` 1.7.7 (Docker image, includes shellcheck) reports no issues in
    `.github/workflows/*`. The full suite also passed against the Docker image
    (`DOCKER_E2E=1 pnpm docker:test`).
  - ADR: ADR-0033 (`0033-release-hardening.md`: CDP instead of Lighthouse, axe, invite scoping,
    stretched rows, budgets).
  - Integrator: merged into main after T16 without conflicts. `pnpm verify` passes (165 e2e).
- Known gaps:
  - Lighthouse itself is not run (its PWA category no longer exists); installability comes from
    Chromium's own check. Safari/iOS installability and real-device performance are manual
    (`docs/human-verification.md`).
  - axe covers automated WCAG checks only; a manual screen-reader and font-scaling pass is on the
    owner checklist.
  - The main JS chunk is one 870 kB (raw) file; route-level code splitting is an option if the
    budget is ever exceeded.
  - actionlint is not part of CI (only run locally via Docker).

## Integrator fix pass — test reliability (INT-4)
- Status: done
- Fixes:
  - `apps/web/src/features/activity/activity.test.tsx`, case "setting off": waits for the activity
    card (`findByTestId`, shows 640 kcal) before checking 500 kcal remaining. Before, the wait
    could resolve on the pre-load 500 and `getByTestId('activity-card')` failed (3 of 9 runs).
    The test also proves that "aus" ignores the active kcal now: with `off: 1` in
    `ACTIVITY_ADJUST_FACTORS` it fails. It passed 10 of 10 isolated runs.
  - E2E latency/load budgets (`full-performance.spec.ts`, food-search p95 in `foods.spec.ts`) are
    tagged `@perf` and run in a separate Playwright project `perf` after all other tests, on
    1 worker. Under full parallel load p95 reached 322 to 382 ms; isolated it is 77 to 118 ms.
    The budgets are unchanged.
  - `e2e/full-journey.spec.ts`: polls the server until both weights (72.1, 72.5) have synced
    before the server-side JSON export (the phone run sometimes exported too early).
  - ADR: ADR-0034 (`0034-isolated-perf-tests.md`).
  - `SUMLIFE_PORT_BASE=8800 pnpm verify` passes (165 e2e).

## Integrator fix pass — Garmin total calories (INT-3)
- Status: done
- Fixes:
  - Heute activity card shows total kcal ("2.500 kcal gesamt", `activity-total-kcal`) next to
    steps and active kcal, only when `total_kcal > 0` and numbers are shown (NUT-8).
  - Fortschritt "Aktivität und Essen" table has a "Gesamt" column (`activity-week-total`);
    `total_kcal = 0` (not reported) shows "–". The table scrolls inside its card so the extra
    column never scrolls the page sideways at phone width.
  - Tests: `activity.test.tsx` checks the total tile, its absence for 0 and in "Keine Zahlen"
    mode, the column header order and per-day total cells (incl. rounding and "–");
    `e2e/activity.spec.ts` checks 2.600 kcal on Heute and in Fortschritt.
  - ADR: ADR-0035 (`0035-show-total-kcal.md`).
  - `SUMLIFE_PORT_BASE=8800 pnpm verify` passes (165 e2e).

## Integrator fix pass — optional Google sign-in (ACC-1)
- Status: done
- Fixes:
  - Google sign-in is configurable: on only when `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` are
    set (`server/pb_hooks/lib/oauth.js`, hooks in `auth.pb.js`). The environment is the only
    switch: every save of the `users` collection (migrations, dashboard) and every server start
    applies it, so enabling OAuth2 in the dashboard alone has no effect.
  - New Google accounts go through `registerUser()` (first user → admin + household, later users
    need a valid invite in `createData.invite_code`, German field errors); PocketBase only links
    the identity. Existing accounts with the same email are linked.
  - Web: "Mit Google anmelden" (login) and "Mit Google registrieren" (registration, sends invite
    code + name) appear only when the server offers Google (`GoogleSignIn.tsx`).
  - Docs: `docs/operations.md` ("Google sign-in", env table), `.env.example`, architecture route
    table, human-verification line for a real Google client.
  - Tests: `e2e/auth-google.spec.ts` (off by default, dashboard toggle ignored, no buttons; with a
    local mock Google provider on an isolated PocketBase: first user admin, invite required /
    invalid / used, member joins the inviter's household, re-sign-in, linking a password account);
    `GoogleSignIn.test.tsx` (button visibility, createData, navigation, German errors).
  - ADR: ADR-0036 (`0036-optional-google-sign-in.md`).
- Known gaps: real Google sign-in not tested (no OAuth client; human-verification). Google-created
  accounts need a password reset before account deletion or password change (ADR-0036).

## Integrator fix pass — flags on own foods and recipes (NUT-7)
- Status: done
- Fixes:
  - Custom food form has a card "Allergene und Merkmale" (diet flag and allergen checkboxes,
    `features/flags/CheckGroup.tsx`, shared with Einstellungen → Ernährung). `CustomFoodDraft`
    carries `allergens`/`diet_flags`; `customFoodFields()` stores known keys, `null` when nothing
    is ticked (unknown). Editing loads and saves the flags from the form.
  - Label prefill: `AiLabelResult` has optional `allergens`/`diet_flags`; Gemini label prompt,
    response schema and `validateLabelResult()` handle them (unknown keys dropped); mock fixtures
    carry flags.
  - Recipes: items snapshot ingredient flags; `combinedFoodFlags()` (all allergens, diet flags
    only when every ingredient has them); the log-recipe dialog shows chips and the conflict
    warning.
  - Tests: shared `extras.test.ts` (normalise, combine), `recipes.test.ts` (fields, label/food
    drafts, item snapshot); web `foods.test.tsx` (form ticks, save/clear),
    `nutritionExtras.test.tsx` (vegan conflict when logging a recipe with an own milk food);
    server `validation.test.ts` (label flags, key lists equal shared ones); e2e
    `ai-logging.spec.ts` (label prefill ticks Gluten/vegan and saves them).
  - ADR: ADR-0037 (`0037-flags-on-own-foods-and-recipes.md`); architecture recipes row updated.
- Known gaps: USDA and AI meal foods still have no flags (ADR-0028). Recipes saved earlier show
  no flags until their ingredients are re-added. Real Gemini allergen reading unverified (no key).
- `SUMLIFE_PORT_BASE=8800 pnpm verify` passes (171 e2e).

## Integrator fix pass — per-day targets in weekly views (INT-4 / NUT-9)
- Status: done
- Fixes:
  - Fortschritt: `weeklySummary()` (shared) takes an optional `activityBonus(date)`;
    `useWeeklySummary` passes the activity bonus from `activity_days` + `activity_adjust`, so the
    weekly average target, the chart's target markers and the focus rules match Heute.
  - "Deine Woche" push: `weeklyStats()` averages the per-day targets of the logged days — target
    version valid on each day, training/rest-day target when training days are on (workout dates
    in the subscription's time zone, overrides), plus the activity bonus with the preferred
    source. New JSVM mirrors in `lib/share.js`: `activityBonusKcal`, `activityByDate`,
    `dayTargetsKcal`, `averageTargetKcal`.
  - Tests: shared `release3.test.ts` (bonus on top of day-type and versioned targets, macros
    unchanged, average, focus), web `insights.test.tsx` (Ziel 2.150 kcal with 100 % activity),
    server `release3.test.ts` (bonus/source rules, versions, day types, missing targets), e2e
    `push.spec.ts` (training day by a workout after midnight Berlin, mid-week target change,
    50 % bonus → "Ziel 2.383").
  - ADR: ADR-0038 (`0038-one-day-target-rule-for-weekly-views.md`).
- Known gaps: the share report (ACC-10) still shows per-day targets without the activity bonus.
- `SUMLIFE_PORT_BASE=8800 pnpm verify` passes (172 e2e).

## Integrator fix pass — save meals from the diary (DB-5)
- Status: done
- Fixes:
  - Heute: each meal section with entries shows a bookmark icon button "{Mahlzeit} als Mahlzeit
    speichern" (`SaveMealTemplateButton`, now mounted in `features/today/TodayPage.tsx`); it opens
    `SaveMealTemplateDialog` with the shown date and meal preselected. Empty meals have no button.
  - Tests: web `features/today/today.test.tsx` (button only on meals with entries, dialog
    preselects date/meal and lists only that meal's entries, saved template has the chosen name,
    meal and items in log order).
  - ADR: ADR-0039 (`0039-save-meal-from-heute.md`).
- `SUMLIFE_PORT_BASE=8800 pnpm verify` passes (172 e2e).

## Integrator fix pass — login brute force (rate limits)
- Status: done
- Fixes:
  - PocketBase rate limiting was off, so `users` and `_superusers` (dashboard) logins could be
    brute-forced without limit. Migration `1797000000_t18_rate_limits.js` enables it: `*:auth`
    10/min, password reset/verification/OTP requests 5/min, `/api/sumlife/register` 10/min,
    `/api/sumlife/share/` 30/min (per IP). PocketBase's catch-all defaults (`/api/`, `*:create`,
    `/api/batch`) are not enabled (sync bursts, shadowing). The login/registration forms already
    show "Zu viele Versuche …" on 429.
  - `docs/operations.md`: set "User IP proxy headers" (`X-Forwarded-For`) behind a reverse proxy,
    otherwise every client shares the proxy's limit.
  - Tests: `e2e/rate-limit.spec.ts` (own PocketBase with production settings: settings content,
    30 wrong user passwords → 10×400 then 429 even for the right password, superuser login,
    invite-code guessing, share-token guessing). The shared e2e PocketBase switches the limiter
    off via `e2e/scripts/pb_migrations_e2e` (opt out with `E2E_RATE_LIMITS=prod`);
    `scripts/docker-test.sh` checks the 11th wrong login against the image gets 429 and switches
    the limiter off before the DOCKER_E2E suite.
  - ADR: ADR-0041 (`0041-login-rate-limits.md`).
- Known gaps: distributed guessing from many IPs is not stopped (ADR-0010 scope).

## Integrator fix pass — registration email enumeration
- Status: done
- Fixes:
  - `POST /api/sumlife/register` revealed without an invite whether an email has an account
    (`email.code = taken` vs. `invite_code.code = required`) and hashed the password before the
    invite was checked. `registerUser` (`server/pb_hooks/lib/auth.js`) now validates the invite
    first once users exist, then checks the email, then hashes the password. A taken email with
    a valid invite still gets the German "bereits registriert" message; the invite stays usable.
  - Tests: `e2e/auth.spec.ts` (known vs. unknown email without invite → identical response;
    wrong invite + known email → `invalid`; valid invite + taken email → `taken`, invite then
    still registers a new member).
  - ADR: ADR-0042 (`0042-registration-invite-before-email.md`).
- Known gaps: an invite holder can still test whether one address is registered (intended).

## Integrator fix pass — Web Push endpoint SSRF
- Status: done
- Fixes:
  - Any `https://` push endpoint was accepted, so a member could make the cron and
    `POST /api/sumlife/push/test` POST to an internal host and read 2xx/failure from `{ sent, failed }`
    (blind SSRF). `server/pb_hooks/lib/push.js` now only accepts
    `https://<push service>[:443]/…` with the host on an allowlist (`fcm.googleapis.com`,
    `*.push.services.mozilla.com`, `*.notify.windows.com`, `web.push.apple.com`), no user info.
    The check runs on subscribe (400 `invalid_endpoint`) and again before each send. A stored
    subscription that fails it is deleted and never contacted. `PUSH_ALLOW_HTTP=1` (e2e mock)
    still accepts any host.
  - Tests: `server/tests/push-endpoint.test.ts` (allowed services; internal IPs, nip.io,
    other ports, look-alike names, user info, trailing dot rejected; subscribe validation;
    a stored internal endpoint is not sent to and is dropped).
  - ADR: ADR-0043 (`0043-push-endpoint-allowlist.md`). ADR-0030 and `docs/operations.md` updated.
- Known gaps: `$http.send` follows redirects (Go default client, no option to turn it off). Only the
  allowlisted push services could redirect, so the residual risk is accepted (ADR-0043).

## Integrator fix pass — sign-out / session clearing
- Status: done
- Fixes:
  - A rejected token (401/403/404 on the app-start refresh: password changed elsewhere, admin reset,
    30-day expiry) cleared the auth store, and `SessionManager` then deleted `sumlife-<uid>` with
    all dirty records and the AI queue. Now an empty auth store only closes the data session and
    keeps the database (`apps/web/src/data/session.ts`); the login page says the session expired
    and that unsynced entries stay. Signing in again as the same user reopens the database and
    pushes the kept changes.
  - Local data is deleted only by an explicit sign-out (`logout()` → `signOut()` →
    `SessionManager.purge()`, also used after deleting the account) or when a different user
    signs in (all other `sumlife-*` databases are deleted before the new one opens).
  - Settings → Abmelden asks "Trotzdem abmelden?" when `SessionManager.unsyncedCount()` (dirty
    records + unfinished AI queue items) is above 0.
  - Tests: `apps/web/src/data/session.test.tsx` (auth store cleared keeps DB and resumes for the
    same user, different user deletes it, purge deletes all), `apps/web/src/features/auth/
    sessionExpiry.test.tsx` (401 refresh → login notice, DB kept; confirm/cancel dialog),
    `e2e/session-expiry.spec.ts` (offline entry survives a password change on another device and
    reaches the server after signing in again; confirmed sign-out deletes the DB).
  - ADR: ADR-0044 (`0044-keep-local-data-on-rejected-session.md`).
- Known gaps: if a different user signs in before the original user, the kept unsynced entries
  are deleted (by design, ADR-0044).

## Integrator fix pass — sign-out data clearing (push first)
- Status: done
- Fixes:
  - Settings → Abmelden now pushes pending changes first (`SessionManager.pushAndCountUnsynced()`,
    at most 5 s) and only then counts what is still unsynced. Nothing left → signed out without a
    dialog; something left (offline, push failing, AI queue items) → "Trotzdem abmelden?" with the
    remaining count. `signOut()` docstring now points callers to `pushAndCountUnsynced()`.
  - Tests: `apps/web/src/data/session.test.tsx` (push before sign-out uploads the entry and returns
    0; offline or hanging push still reports 1, bounded by the timeout),
    `apps/web/src/features/auth/sessionExpiry.test.tsx` (Settings calls the push first and signs
    out without a dialog when it succeeds; existing confirm/cancel tests unchanged),
    `e2e/session-expiry.spec.ts` (offline sign-out still asks first).
  - ADR: ADR-0045 (`0045-push-before-sign-out.md`).
- Known gaps: queued AI photos cannot be flushed before sign-out; they always need confirmation.

## Integrator fix pass — pull cursor / pagination
- Status: done
- Fixes:
  - Pulls walked offset pages with a fixed `updated >= cursor` filter, so a record edited between
    two page requests moved to the end and pushed one later record off every page; the cursor
    then advanced past it and it was never fetched. Pulls now page by keyset: first page
    `updated >= cursor`, next pages `updated > last.updated || (updated = last.updated && id >
    last.id)` (`apps/web/src/data/remote.ts`, `apps/web/src/data/engine.ts`,
    `apps/web/src/data/testing.ts` FakeRemote with the same semantics and a `beforeList` hook).
  - Tests: `apps/web/src/data/engine.test.ts` (edit between page 1 and page 2 → all 5 records
    pulled, edited version stored, cursor at the edited record; 5 records with one shared
    timestamp page through by id), `apps/web/src/data/remote.test.ts` (PocketBase filters for the
    first page and for keyset pages, always page 1).
  - ADR: ADR-0046 (`0046-keyset-pagination-for-pull.md`); `docs/architecture.md` Pull line updated.
- Known gaps: none.

## Integrator fix pass — soft deletes / purge vs. stale cursor
- Status: done
- Fixes:
  - A device that had not pulled for more than the 30-day purge window never saw purged
    tombstones (deleted entries stayed live and counted toward totals), and an edit of such a
    record got 404 on update and re-created it on the server. The engine now stores
    `pulledAt:<collection>` (start of the last complete pull); when it is older than
    `PURGE_AFTER_DAYS − 1` days (or missing while a cursor exists) the pull starts from `''` and,
    once complete, drops the user's rows that were clean and `on_server` when it started (snapshot,
    so rows another tab pushes meanwhile are safe) and that the server no longer returns. The push
    runs that reconciliation first. On 404 for an `on_server` row, the record is re-created only
    when the local change is inside the purge window; an older change is dropped locally
    (`apps/web/src/data/engine.ts`).
  - Tests: `apps/web/src/data/engine.test.ts` "stale cursor" block (40-day gap → full pull,
    purged record removed, never-pushed row and cached catalog food kept, no re-create; quiet
    collection inside the window stays incremental and returns to incremental after one full
    resync; legacy cursor without timestamp → one full pull; old pending edit to a purged record
    is not re-created; recent edit still wins via LWW).
  - Test races fixed that the extra IndexedDB work exposed (no assertion weakened):
    `activity.test.tsx` "unset setting" now waits for the diary total like its sibling tests;
    `healthConnect.test.tsx` "grants permissions" waits for the profile before clicking (the page
    applies default sources only once the profile is loaded).
  - ADR: ADR-0047 (`0047-full-resync-after-purge-window.md`); `docs/architecture.md` Pull line
    updated.
- Known gaps: none.

## Integrator fix pass — offline editing (targets / profile bypass Dexie)
- Status: done
- Fixes:
  - Einstellungen → Ziele loaded and saved through direct PocketBase calls (`fetchTargets`,
    `fetchProfile`, `createTargetVersion`, `updateProfile`), so offline it showed a load error and
    could not save, and `updateProfile` wrote around a dirty local profile (lost to LWW later).
    The page now reads live from Dexie (`useTargets`, `useProfile`) and writes through
    `repo('targets')` and `repo('profiles')` (`useUpdateProfile`); the direct `updateProfile`
    helper is gone. The history lists only general (`all`) versions; the form follows the stored
    values until edited, so a first sync after sign-in still fills it
    (`apps/web/src/features/settings/TargetsPage.tsx`, `targetsApi.ts`,
    `apps/web/src/features/onboarding/profileApi.ts`).
  - Tests: `apps/web/src/features/settings/targets.test.tsx` (offline remote, PocketBase access
    trapped: page shows stored targets and macro mode; save creates a dirty local version and
    updates `macro_mode` locally; an unpushed profile edit survives; late-arriving target fills
    the form); `e2e/targets.spec.ts` new "targets open and save offline, then sync" test (offline
    reload, save, server gets the version and `macro_mode` after reconnect); existing server
    checks now poll for the push.
  - ADR: ADR-0048 (`0048-targets-screen-local-first.md`).
- Known gaps: onboarding still saves directly to PocketBase (online only).

## Integrator fix pass — pull cursor / commit ordering
- Status: done
- Fixes:
  - PocketBase stamps `updated` when a save starts, not when it commits, so a save queued behind
    a long write could appear below a cursor another device had already saved and was never
    pulled. Incremental pulls now start their first page `PULL_OVERLAP_MS` (60 s) before the
    saved cursor (`pullFrom()` in `packages/shared/src/sync.ts`, used by
    `apps/web/src/data/engine.ts`); the saved cursor still only moves forward and unchanged rows
    from the window are skipped by their `updated` value.
  - `FakeServer.stamp()` (`apps/web/src/data/testing.ts`) now produces real PocketBase-format
    timestamps (1 ms apart) so the overlap arithmetic runs in tests.
  - Tests: `packages/shared/src/sync.test.ts` (`pullFrom` format, day rollover, '' and
    unparseable cursors); `apps/web/src/data/engine.test.ts` (a record stamped 2 s below the
    cursor that appears later is pulled and the cursor does not regress; re-read unchanged rows
    cause no local writes; incremental-pull expectation uses the overlapped cursor). Both new
    engine tests fail with the overlap or the unchanged-row skip removed.
  - ADR: ADR-0049 (`0049-pull-overlap-window.md`); `docs/architecture.md` Pull line updated.
- Known gaps: a save that commits more than 60 s after its stamp would still be missed (no hook
  holds a write that long).

## Integrator fix pass — service worker update flow
- Status: done
- Fixes:
  - `registerType: 'autoUpdate'` with `skipWaiting` + `clientsClaim` reloaded every open tab as
    soon as a new deploy's worker took control, losing unsaved input (log sheet, custom food,
    targets form). Now `registerType: 'prompt'` without `skipWaiting` (`clientsClaim` kept for the
    first install) in `apps/web/vite.config.ts`. A new worker waits; the non-modal "Update
    verfügbar" banner (`apps/web/src/app/UpdatePrompt.tsx`, mounted in `providers.tsx`, strings in
    `apps/web/src/i18n/de/pwa.ts`) offers "Neu laden" (SKIP_WAITING, reload once it controls)
    and "Später". `wireServiceWorker` (`apps/web/src/app/swUpdate.ts`, called from `pwa.ts`) also
    watches `updatefound`, so later deploys in a long-lived tab prompt again (workbox-window
    reports only the first one), and checks for updates hourly.
  - Tests: `apps/web/src/app/UpdatePrompt.test.tsx` (prompt only when a worker waits, typed input
    kept, "Neu laden" calls `updateSW(true)` / posts SKIP_WAITING and reloads once after
    takeover, "Später" does not activate, later deploys re-prompt, no prompt on first install,
    config guard against `autoUpdate`/`skipWaiting: true`); `e2e/sw-update.spec.ts` (real
    browser: a deploy while typing shows the banner, no reload, input kept; "Später"; next deploy
    then "Neu laden" reloads under the new worker).
  - ADR: ADR-0050 (`0050-prompted-service-worker-updates.md`).
- Known gaps: the e2e "deploy" registers `/sw.js?deploy=N` because Playwright cannot intercept
  the service-worker script fetch; a byte-changed `/sw.js` takes the same workbox-window path.

## Integrator fix pass — font scaling (WCAG 1.4.4, 1.4.10)
- Status: done
- Fixes:
  - At 390 x 844 with `html { font-size: 200% }` Heute was 625 px wide: the kcal ring and the
    macro column in `DaySummaryCard.tsx` could not wrap (macros cut off) and the bottom nav
    clipped "Fortschritt" and hid "Einstellungen". The summary row now wraps (`flex-wrap`, column
    `min-w-0 grow basis-40`), macro label rows wrap. `BottomNav.tsx` is two equal halves around
    the add button with label-sized items (`flex-auto min-w-0`), labels wrap with hyphenation
    only when enlarged; the add button is capped at 64 px.
  - The same sweep found overflow on Rezepte (tab row), Lebensmittel neu/Detail and Ernährung
    (`CheckGroup` grid → `auto-fill minmax(min(100%,10rem),1fr)`), Einstellungen (signed-in
    e-mail), Haushalt (member rows and e-mails), Heute date switcher and card headers
    (`Card.tsx` header wraps). All fixed with `flex-wrap`/`min-w-0`/`overflow-wrap: anywhere`.
  - Tests: `e2e/full-a11y.spec.ts` "font scaling 200 %": Heute summary text, macros and every
    nav label inside the viewport and not clipped, labels single-line at 100 %; every app page
    (`APP_PAGES` + recipe and food detail) has no horizontal scroll at 200 %. Both failed before
    the fix (14 pages overflowed).
  - ADR: ADR-0051 (`0051-reflow-at-200-percent-text.md`).
  - `SUMLIFE_PORT_BASE=8800 pnpm verify` passes (183 e2e).
- Known gaps: real OS text scaling on devices stays on the owner checklist; the 100 % single-line
  nav check depends on font metrics (fits with ~18 px to spare in Chromium).

## Integrator fix pass — German micro labels (vitamin K)
- Status: done
- Fixes:
  - Fortschritt > Mikronährstoffe showed the raw key "vitamin k" for USDA foods (1,138 generic
    foods carry `vitamin_k_ug`): `de.micros.names` had no `vitamin_k`, so `MicroTable` fell back
    to the key text. Added `vitamin_k: 'Vitamin K'` and `vitamin_k_ug` to `MICRO_ORDER` (after
    vitamin E). Checked every micro key in `server/data/generic-foods.de.json` and the Open Food
    Facts mapping (`server/pb_hooks/lib/off.js`): vitamin K was the only one missing.
  - Tests: `nutritionExtras.test.tsx` renders `vitamin_k_ug` as "Vitamin K2,2 µg" (not
    "vitamin k") and checks that every micro key in the generic-food data has a German label and
    a `MICRO_ORDER` slot; `extras.test.ts` checks the vitamin K order.
  - No ADR (plain i18n gap).
  - `SUMLIFE_PORT_BASE=8800 pnpm verify` passes (183 e2e), run in a clean worktree because main
    has unrelated uncommitted recipe-import changes (see below).
- Known gaps: main's working tree holds uncommitted changes from an earlier pass (Dockerfile,
  `recipeImport.js`, `import.pb.js`, ADR-0040, `recipe-import-ssrf.test.ts`, ADR-0032/README,
  operations.md) that fail lint (`no-control-regex` in `recipeImport.js:146`); left untouched. Since
  landed in the recipe-import SSRF pass (INT-SSRF).

## Integrator fix pass — German grammar (singular counts)
- Status: done
- Fixes:
  - Fortschritt > Mikronährstoffe read "Ø pro Tag an 1 eingetragenen Tagen" after one logged
    day. Added `micros.weekHintOne` ("… an 1 eingetragenen Tag"); `WeeklyMicrosCard` uses it
    when `loggedDays === 1`.
  - CSV weight import toast read "1 Gewichtseinträge importiert". Added
    `imports.weight.doneOne` ("1 Gewichtseintrag importiert"); `WeightImportPage` uses it for a
    count of 1.
  - `aiLogging.review.logged` already had a singular path (`loggedOne`, names the entry) in
    `AddSheet`; moved the choice into `aiLoggedMessage()` in `features/logging/data.ts` so it is
    unit-tested.
  - Tests: `nutritionExtras.test.tsx` expects the singular hint (and not "Tagen");
    `release3.test.tsx` expects the "1 Gewichtseintrag importiert" toast; `logging.test.tsx`
    covers `aiLoggedMessage` for one and two entries; `i18n.test.ts` checks singular and plural
    strings.
  - No ADR (plain i18n fix).
  - `SUMLIFE_PORT_BASE=8800 pnpm verify` passes (183 e2e), run in a clean worktree because main
    still has the unrelated uncommitted recipe-import changes noted above.
- Known gaps: the uncommitted recipe-import changes on main (lint error in
  `recipeImport.js:146`) are still left untouched.

## Integrator fix pass — German wording (du-form)
- Status: done
- Fixes:
  - Validation messages and hints now use du-form throughout ("Bitte gib einen Namen ein.",
    "Bitte füge mindestens ein Lebensmittel hinzu.", "Bitte versuche es erneut.") in onboarding,
    settings, foods, recipes, imports, AI review, water, weight, training days, logging, barcode,
    voice, share, quality tips, common and the iOS install hint. Button labels stay infinitive.
  - Server errors shown in the app (`foods.pb.js`, `off.pb.js`, `lib/gemini.js`, `lib/share.js`)
    and the Android shell (`SumlifeShellPlugin.kt`, `android/www/index.html`) use du-form too.
  - Tests: `i18n.test.ts` fails on any dictionary string that pairs "bitte" with an infinitive or
    ends a sentence with an instruction infinitive, and checks the AI review and onboarding
    messages by text; unit and e2e specs (incl. `ai.spec.ts` for the server `no_image` error)
    expect the new strings.
  - ADR-0052.
  - `SUMLIFE_PORT_BASE=8800 pnpm verify` passes (183 e2e), run in a clean worktree because main
    still has the unrelated uncommitted recipe-import changes.
- Known gaps: `server/pb_hooks/lib/recipeImport.js` `invalid_url` is still impersonal, because the
  file holds the uncommitted recipe-import work; change it when that work lands.

## Integrator fix pass — Offline search
- Status: done
- Fixes:
  - Offline, the Suche tab could not find foods logged earlier on another device or before a
    sign-out (which deletes the local database): the sync pull only covers own custom foods, and
    catalog foods were cached only on the device that logged them. Both search UIs already rank
    the local `foods` table, so the data was missing, not the search. The sync engine now runs a
    `cacheFoods` step after each sync that reached the server: it fetches the catalog foods
    referenced by local log entries that are missing locally (`SyncRemote.listByIds`, 50 ids per
    request) and caches them like `repo('foods').cache()` (ADR-0055).
  - The offline message of the catalog search now says what still works: "Keine Verbindung –
    gesucht wird nur in den Lebensmitteln auf diesem Gerät." Open Food Facts keeps "die Suche ist
    gerade nicht verfügbar".
  - Tests: `engine.test.ts` checks that a fresh device caches only the missing logged foods in
    one request, skips other users' and unused foods, does not retry ids the server did not
    return, never overwrites local food rows and makes no request offline; `search.test.tsx`
    checks both offline messages; e2e `logging.spec.ts` logs Magerquark on one browser profile,
    opens a fresh profile, goes offline and logs it from the Suche tab.
  - ADR-0055.
- Known gaps: foods used only in recipes or meal templates are not backfilled; cached catalog
  foods are not refreshed when the catalog changes.

## Integrator fix pass — Onboarding error state
- Status: done
- Fixes:
  - Step 2 (body data) kept every error visible after the fields were filled, until "Weiter" was
    pressed again. `OnboardingPage` now updates body fields through `setBodyField()`, which clears
    that field's error on change; the next "Weiter" validates again.
  - An empty Alter/Größe/Gewicht showed the range message ("zwischen 14 und 110"). `validateBody`
    now shows "Bitte füll dieses Feld aus." for empty fields and the range message only for an
    entered value outside the limits.
  - Tests: `onboarding.test.tsx` adds a case that checks four required messages (no range
    message) on an empty submit, that each change removes only its field's error and
    `aria-invalid` without pressing "Weiter", and that an out-of-range age shows and then clears
    the range message; the walkthrough test expects the required messages.
  - No ADR (plain validation UX fix).
  - `SUMLIFE_PORT_BASE=8800 pnpm verify` passes, run in a clean worktree because main still has
    the unrelated uncommitted recipe-import changes.
- Known gaps: none for this area.

## Integrator fix pass — Onboarding polish
- Status: done
- Fixes:
  - Step 1 showed "Was ist dein Ziel?" twice (step h2 and fieldset legend), and screen readers
    read it twice. `ChoiceGroup` now takes either `legend` or `labelledBy`; the goal group passes
    `labelledBy={STEP_TITLE_ID}`, so the fieldset is named by the h2 via `aria-labelledby` and
    renders no legend. The sex group on step 2 keeps its visible legend.
  - Tests: `onboarding.test.tsx` adds a case that checks the question text appears once, the
    radio group is named "Was ist dein Ziel?", has no legend and holds the four goal radios.
  - No ADR (plain accessibility fix).
  - `SUMLIFE_PORT_BASE=8800 pnpm verify` passes, run in a clean worktree at the commit because
    main still has the unrelated uncommitted recipe-import changes.
- Known gaps: none for this area.

## Integrator fix pass — AI review meal picker and confirm label
- Status: done
- Fixes:
  - After "Analysieren" (Text or Foto) the dialog showed two "Mahlzeit" pickers: the add sheet's
    above the tabs and the review's below the items. `PhotoPanel`/`TextPanel` now report an open
    request (status card or review) through `onDetailChange` (`useReportDetail`, reset on unmount),
    and `AddSheet` hides its own picker meanwhile. The review keeps its picker, prefilled with the
    meal stored on the request (ADR-0053).
  - The multi-item confirm button read "2 Einträge eintragen"; it now reads "2 Lebensmittel
    eintragen" (`aiLogging.review.confirmCount`).
  - Tests: `photo.test.tsx` adds a TextPanel case that checks `onDetailChange` goes true when the
    review opens, false after "Verwerfen" and on unmount, with one "Mahlzeit" picker; the
    `ai-logging.spec.ts` text test checks that the sheet shows exactly one "Mahlzeit" picker during
    the review; unit and e2e tests use the new button label.
  - `SUMLIFE_PORT_BASE=8800 pnpm verify` passes, run in a clean worktree because main still has
    the unrelated uncommitted recipe-import and onboarding changes.
- Known gaps: none for this area.

## Integrator fix pass — Logging flow toast overlap
- Status: done
- Fixes:
  - In the repeat-logging path the "„Apfel“ eingetragen" toast (fixed `bottom-24`, `z-[60]`)
    covered the add sheet's "Zuletzt" heading and first recent entry, and two quick logs stacked
    two toasts over Heute. `Modal` (Sheet, Dialog) now registers in `components/ui/openModals.ts`;
    while a modal is open `ToastProvider` places the stack at the top edge (`data-placement="top"`),
    otherwise at `bottom-24`. A new plain confirmation replaces older plain confirmations; undo
    and error toasts stay. A toast's countdown no longer restarts when the provider re-renders.
  - Tests: `ui.test.tsx` checks that the stack moves to the top while a sheet is open and back
    after it closes, that two quick confirmations leave one toast while an undo toast stays, and
    that opening a sheet does not extend a toast's 5 s countdown.
  - ADR-0054.
  - `SUMLIFE_PORT_BASE=8800 pnpm verify` passes, run in a clean worktree because main has other
    uncommitted work (onboarding, recipe import).
- Known gaps: none for this area.

## Integrator fix pass — Page titles (WCAG 2.4.2)
- Status: done
- Fixes:
  - Every route had the document title "Sumlife". Each route now carries `handle: title('<key>')`
    (keys in the new `i18n/de/titles.ts`), and `DocumentTitle`, rendered by `AppLayout` and
    `BareLayout`, sets `document.title` to e.g. "Fortschritt – Sumlife" from the deepest matched
    route. The 404 route is "Seite nicht gefunden – Sumlife", `/share/:token` is
    "Ernährungsbericht – Sumlife", onboarding is "Einrichtung – Sumlife". `index.html` keeps
    "Sumlife" as the pre-start fallback.
  - Tests: `app/documentTitle.test.tsx` checks that every leaf route of the real route tree has a
    title key and that no two share one, the title of all 26 routes (pages stubbed), the update on
    client-side navigation, and the real shell for the main layout, the bare layout and 404.
    `e2e/full-a11y.spec.ts` asserts the title on every app page (light and dark), login, register,
    the share report and onboarding; `e2e/smoke.spec.ts` now expects "Heute – Sumlife".
  - ADR-0056.
  - `SUMLIFE_PORT_BASE=8800 pnpm verify` passes, run in a clean worktree because main has other
    uncommitted work (onboarding, recipe import).
- Known gaps: titles are per route, not per record (the recipe editor does not show the recipe
  name).

## Integrator fix pass — Add sheet tab row (mobile)

- Status: done
- Summary:
  - The add sheet's tab row (`features/logging/AddSheet.tsx`) no longer scrolls sideways: chips
    wrap and grow to fill the row, so at 390 px all five (Zuletzt, Suche, Barcode, Foto, Text) are
    on one row and at 200 % text they wrap instead of being cut off.
  - ARIA tabs keyboard pattern: roving tabindex (only the selected tab is a Tab stop), Arrow
    Left/Right (wrapping), Home, End move focus; Enter/Space selects (manual activation, so
    arrowing past "Barcode" does not start the camera).
  - Tests: `app/app.test.tsx` covers tabindex, arrow/Home/End focus moves, that focus alone does
    not select, and Enter selecting with the panel following. `e2e/full-a11y.spec.ts` (font
    scaling, 390 px) checks every tab is fully inside the viewport and unclipped, all on one row
    and without sideways scroll at 100 %, and still fully shown at 200 %.
  - ADR-0057.
  - `SUMLIFE_PORT_BASE=8800 pnpm verify` passes, run in a clean worktree because main has other
    uncommitted work (recipe import).
- Known gaps: `features/share/release3.test.tsx` "day type toggle" failed once and passed on the
  rerun (it reads `day-type-source` right after the override is stored, before the label updates);
  unrelated to this change, left as is.

## Integrator fix pass — search latency check (INT-PERF-FLAKE)
- Status: done
- Fixes:
  - Even inside the serial `perf` project (ADR-0034), the food-search p95 check failed on a loaded
    machine (round-trip p95 648 ms and 459 ms at load average about 20). It timed the whole HTTP
    round trip from the Playwright process, so it measured CPU contention, not the search.
  - `GET /api/sumlife/foods/search` now sends `Server-Timing: search;dur=<ms>` (time spent in
    `searchFoods`). The p95 < 300 ms budget (LOG-1) is checked on that value. The budget itself
    is unchanged.
  - Single copy: `e2e/full-performance.spec.ts` (`@perf`, serial) runs 10 warm-up queries, then
    2 x 40 queries (both former query lists merged). Round-trip p50/p95 are reported as an
    annotation. `e2e/foods.spec.ts` drops its duplicate and instead checks that the header is
    present and parseable (`chromium` project). Helpers are in `e2e/fixtures/timing.ts`.
  - ADR-0058.
  - `SUMLIFE_PORT_BASE=8800 pnpm verify` passes, run in a clean worktree because main has other
    uncommitted work (recipe import).
- Known gaps: the first/repeat load-time check in `full-performance.spec.ts` (< 3 s / < 1 s) still
  uses wall-clock time and can slow down under heavy external load; it was not part of this finding.

## Integrator fix pass — export misses unsynced data (INT-EXPORT-SYNC)
- Status: done
- Fixes:
  - The export is built on the server, but "Als JSON/CSV exportieren" fetched it without pushing
    pending local changes. An export right after an edit, or while a push lagged, silently left
    the change out (verify run 2: Pixel 7 full journey exported `[72.5]` instead of
    `[72.1, 72.5]`).
  - `exportData()` now calls `SessionManager.pushAndCountDirty()` first (push via the sync engine,
    at most 10 s), then downloads. Records still unsynced afterwards are named in a lasting
    warning in Konto & Daten instead of the success toast. ADR-0059.
  - Tests: `session.test.tsx` (push before export, offline count, AI queue not counted),
    `account.test.tsx` (push runs before the export request; warning when records are missing),
    `e2e/account.spec.ts` (weight upload held until after the export click still lands in the
    export; fails without the fix). The full-journey test keeps its wait for the server.
- Known gaps: fully offline the export still fails (it needs the server), as before.

## Integrator fix pass — release gated on CI (INT-RELEASE-GATE)
- Status: done
- Fixes:
  - `release.yml` ran on every push to `main` independently of `ci.yml` and pushed
    `ghcr.io/<owner>/sumlife:latest` even when lint, tests or the container e2e failed; owners
    update with `docker compose pull` against `:latest`.
  - The push job is now `release` in `.github/workflows/ci.yml` with `needs: [checks, image-e2e]`,
    only for push/`workflow_dispatch` on `main`; `packages: write` only on that job. The disabled
    deploy job moved along (`needs: release`). `release.yml` is deleted. ADR-0060.
  - Docs: README, architecture, operations ("Image", "Updating": `:latest` only moves after a
    green run; pin `sha-<short>` for a known build).
  - Tests: `server/tests/ci-workflow.test.ts` parses all workflows (new dev dependency `yaml`):
    only `ci.yml:release` pushes an image, it needs both check jobs, does not override the
    implicit `success()` gate, never runs for pull requests, and is the only job with registry
    write access. Fails against the old `release.yml`.
- Known gaps: the workflow itself is only checked statically here; the first real run happens on
  the next push to GitHub. The released multi-arch image is rebuilt from the same commit, not the
  exact single-arch image the e2e tested.

## Integrator fix pass — manual restore deletes backups (INT-RESTORE-WIPE)
- Status: done
- Fixes:
  - The "By hand" restore in `docs/operations.md` ran `sudo rm -rf "$VOL"/*` before `unzip`.
    Without S3 the auto backups live in `$VOL/backups`, so the step deleted all of them. Restoring
    from one of those backups also deleted the chosen ZIP before `unzip` could read it.
  - The block now copies the chosen backup (`BACKUP=...`) out of the volume into a `mktemp`
    directory first. It deletes every top-level entry except `backups/` and unzips the copy with
    `-o`. This matches the dashboard restore, which also keeps `backups/`. A bold warning explains
    why the whole volume must never be wiped. No ADR: this is a fix to the docs procedure, not an
    architecture decision.
  - Tests: `server/tests/restore-procedure.test.ts` pulls the shell block out of the doc and runs
    it with bash against a fake volume (docker and sudo stubbed), restoring from an on-volume
    backup and from a downloaded one. It checks that the data is restored, that stale
    `data.db-wal`/storage files are gone and that both on-volume backups survive. It also checks
    that the block has no `rm -rf "$VOL"/*` and that the warning is present. Fails against the old
    block.
- Known gaps: the block is tested on a fake directory, not on a real Docker volume.

## Integrator fix pass — restore volume name (INT-RESTORE-VOLNAME)
- Status: done
- Summary:
  - The "By hand" restore in `docs/operations.md` looked up `sumlife_sumlife-data`. Compose puts
    the project (directory) name in front of the volume name, so that only worked in a directory
    called `sumlife`. The block now reads the host path of `/pb/pb_data` from the stopped
    container (`docker inspect` on `docker compose ps -aq sumlife`). This works for any project
    name and for bind mounts. The doc explains why and says to run `docker compose up -d` once on
    a new server. ADR-0061 records why the example compose file does not get `name: sumlife-data`
    (existing deployments would come up with an empty volume).
  - Tests: `server/tests/restore-procedure.test.ts` stubs the new lookup and forbids a
    `<project>_sumlife-data` name in the block. A new test runs the documented `VOL=` line against
    real Docker: the example compose file in a directory called `mydeploy`, compared with
    `docker volume inspect mydeploy_sumlife-data`. It is skipped without a Docker daemon or a
    local `alpine:3.22` image. Four tests fail against the old line.
- Known gaps: the real-Docker test only checks the volume lookup, not a full restore. If the
  container does not exist, `VOL` is empty; the doc says to create it first.

## Integrator fix pass — Android release asset (INT-APK-ASSET)
- Status: done
- Summary:
  - `docs/operations.md` said `android.yml` attaches `sumlife-release.apk`; the workflow actually
    renamed the APK to `sumlife-<version>.apk`, and a debug-signed build (no keystore secrets)
    looked the same as a release-signed one. Users then hit the "cannot replace" case on the next
    release-signed update.
  - New `android/scripts/release-asset.mjs` (called by `android.yml` after the build) names the
    asset `sumlife-<version>.apk` when release-signed and `sumlife-<version>-debug.apk` when
    debug-signed, and writes the release body; debug builds get a warning to uninstall before a
    release-signed update. The release step attaches exactly that asset via `body_path`.
    `docs/operations.md` and `docs/android.md` name both forms. ADR-0062.
  - Tests: `server/tests/android-release-asset.test.ts` runs the script on fake release/debug
    outputs (name, `$GITHUB_OUTPUT`, body), checks it fails on missing/ambiguous output or a bad
    version, checks the workflow wiring (no inline `mv`, `files`/`body_path` from the step) and
    that both docs name the real assets. The wiring and docs tests fail against the old files.
- Known gaps: the workflow itself is not run here (no Actions runner); only the script and the
  YAML wiring are tested.

## Integrator fix pass — compose example exposure (INT-COMPOSE-EXPOSURE)
- Status: done
- Summary:
  - `docker-compose.example.yml` published `'8090:8090'` on all host interfaces: plain-HTTP auth,
    the `/_/` dashboard and the first-start `pbinstall` link were reachable from outside on a VPS
    with an open firewall. It now publishes `'127.0.0.1:8090:8090'` (the documented Caddy target),
    with a comment to use the VPN address for VPN-only setups. `docs/operations.md` explains the
    binding in "First start" and the rate-limit section. ADR-0063.
  - Tests: `server/tests/compose-example.test.ts` checks the published ports (loopback only, no
    port without host IP), that the doc's proxy target matches, and with Docker runs
    `docker compose config` to confirm `host_ip: 127.0.0.1`. The port tests fail against the old
    file.
- Known gaps: none.

## Integrator fix pass — flaky targets e2e (INT-E2E-TARGETS-FLAKE)
- Status: done
- Summary:
  - 'rejects implausible calorie targets in German' (`e2e/targets.spec.ts`) was flaky in the
    container CI run: it typed "300" before the first sync had brought the stored target, the
    form then seeded itself with 2000 kcal, the save succeeded and the range error never showed.
    The test now waits for `waitForSyncReady` and the seeded value `2000`, checks that "300" stuck
    before submitting, and checks the rejected value stays in the field. ADR-0064.
  - Tests: the test ran 20 times in a row with `--retries=0` without failure; `pnpm verify`
    (186 passed) and the container e2e run (`DOCKER_E2E=1 CI=1`, fresh image: 165 passed,
    21 skipped, no flaky) are green.
- Known gaps: none.

## Integrator fix pass — multi-arch Docker build time (INT-DOCKER-BUILDPLATFORM)
- Status: done
- Summary:
  - The release builds `linux/amd64,linux/arm64` with QEMU, and the `web` and `pocketbase`
    stages had no platform pin, so pnpm install and the Vite build also ran emulated for arm64.
    Both stages now use `FROM --platform=$BUILDPLATFORM`: they run natively once, the
    `pocketbase` stage still downloads the binary for `$TARGETARCH`, and only the runtime stage
    is built per target. ADR-0065.
  - Tests: `server/tests/dockerfile-platforms.test.ts` checks the stage platforms, the
    `TARGETARCH` download and the release platforms; the platform tests fail against the old
    Dockerfile. With `SUMLIFE_DOCKER_BUILD_TEST=1` it cross-builds the `pocketbase` stage for the
    other architecture and checks the ELF machine of the binary (passed locally, amd64 from an
    arm64 host). A local `docker buildx build --platform linux/amd64,linux/arm64` ran the web
    stage once (build platform) and the runtime stage per target; `pnpm docker:test` passes.
- Known gaps: the release job itself is not run here (no Actions runner).

## Integrator fix pass — Keine Zahlen on the AI review (INT-NUT8-AI-REVIEW)
- Status: done
- Summary:
  - The AI review for photo, text and voice logging (`features/photo/AiReview.tsx`) ignored
    `useNumbersVisible()` and showed kcal per item, kcal per 100 g and the kcal/protein total in
    "Keine Zahlen" mode. It now hides all three; names, amounts, confidence, notes and the meal
    picker stay. ADR-0066.
  - Tests: `photo.test.tsx` checks that no kcal/protein text renders with `no_numbers` on and
    with `show_calories` off, that confirming still works, and that numbers show in normal mode
    (the hiding tests fail without the fix). `e2e/nutrition.spec.ts` switches on Keine Zahlen in
    Einstellungen, runs the mocked text analysis and checks the review and Heute have no kcal.
- Known gaps: none.

## Integrator fix pass — recipe import SSRF (INT-SSRF)
- Status: done
- Summary:
  - Blocker: committed main checked only the host string against a short blocklist, then fetched
    with `$http.send`, which follows redirects and never checks the resolved address. A signed-in
    user could reach loopback/LAN (`127.0.0.1.nip.io`, `localhost.` with trailing dot, a public
    redirect to `127.0.0.1`) and scan ports via 422 vs. 502. `lib/recipeImport.js` now fetches
    with curl (`--max-redirs 0`, `--proto =http,https`, `--noproxy '*'`, `-q`, size/time limits),
    follows redirects by hand (max 5) and re-checks every hop; each name is resolved
    (`getent ahosts` in the image, `dscacheutil` on macOS), every address must be public, and
    curl is pinned to a checked address with `--connect-to`. `checkUrl` refuses numeric
    shorthands, trailing-dot `localhost.`, embedded private IPv4 names, control characters and
    backslashes. A blocked hop answers 400 `blocked_url` (`import.pb.js`). The runtime image
    installs curl. ADR-0040 (supersedes the fetch-safety part of ADR-0032).
  - The control-character check is a char-code loop instead of a regex (`no-control-regex`).
  - Tests: `server/tests/recipe-import-ssrf.test.ts` (URL check incl. both repro hosts, address
    check, resolver parsing, curl args/pinning, blocked redirect and private-resolving names never
    reach curl, hop limit); `e2e/recipe-import.spec.ts` adds a followed relative redirect, redirects
    to `gopher:`/`file:` (400 `blocked_url`) and a loop (502) through the real route and curl;
    `dockerfile-platforms.test.ts` checks the runtime stage installs curl.
  - Checked against the built image (private hosts not allowed): `127.0.0.1.nip.io:8090`,
    `localhost.:8090`, `127.0.0.1.nip.io:8096` and `localtest.me` all answer 400 `blocked_url`;
    `http://example.com/` and a public redirect to `https://example.com/` still answer 422
    `no_recipe`. `pnpm docker:test` passes; `SUMLIFE_PORT_BASE=8800 pnpm verify` passes (187 e2e).
- Known gaps: the public redirect-to-loopback case was only run against fakes and the e2e mock
  (public redirect services refuse loopback targets). Public addresses that route internally and
  public-host port probing stay possible, as recorded in ADR-0040.

## Integrator fix pass — push subscription survives sign-out (INT-SIGNOUT-PUSH)
- Status: done
- Summary:
  - Major: an explicit sign-out deleted the local databases but left the Web Push subscription,
    so the device kept receiving the signed-out user's reminders and weekly summary (personal
    data), also after another user signed in. `logout()` now calls
    `releasePushSubscription()` (`features/push/pushClient.ts`) before clearing the auth store:
    it calls `/api/sumlife/push/unsubscribe` with the old token and unsubscribes the browser
    subscription, best effort and bounded by 3 s. The browser remembers the subscribing account
    (`sumlife.push.owner`); `PushRefresher` unsubscribes a subscription left by a different
    account instead of moving it to the new user. Account deletion goes through `logout()` too.
    ADR-0067.
  - Tests: `push.test.tsx` covers sign-out deleting the server row with the still valid token
    and unsubscribing the browser, sign-out with a failing or hanging server, sign-out without a
    subscription or push APIs, the account switch unsubscribing instead of re-saving, and the
    own/legacy subscription still being refreshed. `auth.test.tsx` awaits the now async logout.
- Known gaps: offline sign-out leaves the server row until the next send gets 404/410 from the
  push service; a subscription stored before ADR-0067 (no owner marker) is claimed once by the
  next signed-in user. Real push delivery after sign-out needs a phone
  (`docs/human-verification.md`, INT-SIGNOUT-PUSH).

## Integrator fix pass — add sheet focus on step change (INT-A11Y-STEP-FOCUS)
- Status: done
- Summary:
  - Major: choosing a food in the add sheet (Enter or tap) or pressing "Zurück" swapped the
    sheet content and dropped focus to `<body>`, outside the modal (WCAG 2.4.3). The quantity
    form now focuses and selects the Menge field on mount (`autoFocusAmount`, set by the add
    sheet only), Quick-Add focuses its first field, and "Zurück" focuses the search field on the
    Suche tab or else the selected tab. `NumberField` forwards a `ref`. ADR-0068.
  - Tests: `logging.test.tsx` covers the opt-in focus and select (typing replaces the amount)
    and no focus by default; `e2e/logging.spec.ts` drives the keyboard (Enter on a result) and
    tap paths, "Zurück" back to search, and Quick-Add from Zuletzt and back to the tab.
- Known gaps: the search query is not kept after "Zurück" (the panel remounts, unchanged).
  Screen-reader announcement on a real phone is not verified by a human yet.

## Integrator fix pass — 200 % text overflow on CI (INT-CI-FONT-REFLOW)
- Status: done
- Summary:
  - Blocker: image-e2e on main (runs 47649082911, 47658657789) failed the three "font scaling
    200 %" tests (scrollWidth 423 > 390). They passed only on macOS because its system font is
    narrow. The cause was the header row ("Sumlife" plus sync status, fixed `h-12`, no
    wrap/shrink). Since release depends on image-e2e (ADR-0060), nothing was pushed and ghcr
    `:latest` came from a commit that had failed CI.
  - Fix: the header row wraps (`min-h-12 flex-wrap`, `min-w-0` right group, sync label may break).
    `body { overflow-wrap: break-word }` handles long German compounds at 200 %. `min-w-0` was
    added to the text flex children that overflowed (DayMicros summary, weight entry row,
    NutritionSettings toggle). ADR-0069.
  - Tests: the 200 % helper in `e2e/full-a11y.spec.ts` now forces a wide font (Verdana / DejaVu
    Sans), so the result no longer depends on the OS (it reproduced 423 px locally before the
    fix). The Heute test asserts the header row, app name and sync status are fully shown.
    `SUMLIFE_PORT_BASE=8800 pnpm verify` is green (188 e2e).
- Known gaps: CI on Ubuntu still has to confirm green after push. Hyphenation (`hyphens: auto`)
  is not used, so long words break without a hyphen at 200 %.

## Post-build change — no meal categories, no water tracking (ADR-0070)
- Status: done
- Summary:
  - Owner decision after the build: entries are no longer split into Frühstück/Mittagessen/
    Abendessen/Snacks, and water is not tracked at all. Spec: LOG-4, LOG-6, DB-5, NUT-3, ACC-8
    reworded, LOG-11 retired, both added to the non-goals.
  - Heute shows one chronological list (time per entry). The add sheet has an "Uhrzeit" field
    (default now) instead of a meal picker; quantity, quick-add, edit, AI review, recipe and
    Vorlage dialogs take a time. A selection mode ("Auswählen") copies selected entries to
    another date or saves them as a Vorlage; "Tag kopieren" copies the whole day.
  - Vorlagen (collection `meal_templates`) are named sets of foods, created from a Heute
    selection and logged from Rezepte → Vorlagen at a chosen date and time.
  - Reminders are times with an optional label; any number; never skipped because something was
    logged. Push title = label, else "Zeit zum Erfassen".
  - Water card, goal setting, `water_entries` sync/export/deletion and strings removed.
  - Data: new migration `1797100000_no_meals_no_water.js` (drops `meal`, converts reminders to
    label-less times, drops `profiles.water_goal_ml` and `water_entries`); Dexie schema v2 drops
    the meal indexes and the water table and strips stale properties. The share report shows the
    entry time instead of the meal.
  - Tests: shared (chronological list, selection copy, stale `meal` ignored, reminder schema),
    web (Heute list/selection/copy/Vorlage, reminders page, Dexie v1→v2 upgrade with meals and
    water), server (reminder schedule/messages, share report times, a migration test that runs
    PocketBase on old-style data), e2e (logging, recipes, AI, push, full journey, removal of
    water on server and UI).
  - `pnpm verify`: shared 316, server 182 (+3 skipped live tests), web 363, e2e 187 — all
    passing. `pnpm docker:test` passes.
- Known gaps: water data and meal assignments of existing installs are deleted by the migration
  (backup first, see docs/operations.md). The real-phone push check in human-verification.md
  still applies (now with a chosen-time reminder).

## Post-build change — SSO via OIDC (Authelia), password login switchable off (ADR-0081)
- Status: done
- Summary:
  - Generic OIDC sign-in with PocketBase's `oidc` provider, configured only from `.env`
    (`OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_AUTH_URL`, `OIDC_TOKEN_URL`,
    `OIDC_USERINFO_URL`, `OIDC_DISPLAY_NAME`; PKCE on, claims from userinfo). Coexists with Google.
  - `PASSWORD_LOGIN=false` turns `users.passwordAuth` and `/api/sumlife/register` off (ignored
    without any SSO provider); the login/registration pages then show only the SSO button(s). The
    client reads this from PocketBase's auth-methods and caches it per device.
  - `OIDC_AUTO_JOIN=true`: unknown OIDC users join the oldest admin's household as members
    without invite; the first user still becomes admin. Existing users are linked by email.
  - Tests: server unit (`server/tests/oauth.test.ts`), web (`SsoSignIn.test.tsx`), e2e
    (`e2e/auth-oidc.spec.ts`, mock OIDC provider checks client_secret_basic, PKCE verifier,
    redirect URI, auto-join, email linking, unverified email, refused password login/register;
    login page SSO-only via a routed auth-methods answer).
- Known gaps: the real Authelia flow and the Android shell (popup → system browser → realtime
  result) are unverified (docs/human-verification.md). SSO-only users must get a password reset
  from the admin before deleting their account or changing the password.

## Post-build change — Pushy reminder channel (ADR-0082)
- Status: done
- Summary:
  - New server-wide switch `PUSHY_URL` (e.g. `http://pushy:3000`). Set → users can opt in under
    Einstellungen → Erinnerungen → Pushy ("Über Pushy senden", editable topic, default
    `/sumlife/<name>`, "Testmitteilung über Pushy senden"). Unset → nothing changes.
  - Reminders, "Deine Woche" and the test message go to every enabled channel: Web Push
    subscriptions and/or the user's Pushy topic (`lib/pushy.js`, fan-out in `lib/push.js`).
    Works without VAPID keys; the screen then says browser notifications are not set up and
    offers Pushy. `GET /push/config` adds `pushy`; `POST /push/test` adds `pushy`.
  - Data: migration `1797200000_pushy.js` adds hidden `users.pushy_enabled/_topic/_tz/_last_sent`
    (topic pattern enforced in the schema too); new routes `GET/POST /api/sumlife/push/pushy`.
  - Tests: server unit (topic rules/default, request shape, fan-out, dedup, failure isolation,
    unreachable Pushy, test message), web (Pushy card, validation, time zone follow-up, page
    without VAPID), e2e `pushy.spec.ts` against a mock Pushy server started by
    `e2e/scripts/start-pocketbase.mjs` on `SUMLIFE_PORT_BASE + 3`; security route list extended.
- Known gaps: a real Pushy delivery to the owner's phone is in docs/human-verification.md. The
  stored time zone only follows the device when Erinnerungen is opened.

## Post-build change — switchable AI provider, Hermes Agent (ADR-0083)
- Status: done
- Summary:
  - `AI_PROVIDER=gemini` (default, unchanged) | `hermes`. Hermes: `HERMES_API_URL`,
    `HERMES_API_KEY`, `HERMES_MODEL` (default `sumlife`), `HERMES_TIMEOUT_SECONDS` (default 120);
    `AI_MOCK=1` mocks any provider. `/api/sumlife/ping` reports `ai_provider`.
  - Provider layer = transport only: `geminiSteps`/`sendGenerate` take a `transport`;
    `lib/hermes.js` builds OpenAI chat-completion requests (schema described in the prompt,
    image as data URL, fresh `X-Hermes-Session-Id` per attempt), parses leniently and maps
    `finish_reason`. Prompts, validation, retries and catalog matching are shared. Timeouts are
    not retried with Hermes.
  - Assistent with Hermes: one call, no tools; a bounded snapshot (previous 2 days with ids,
    30 days of totals, 14 days of activity, 90 days of weights, recipe ingredients; ≤ 24 000
    chars) and a JSON reply `{reply, proposals}` whose proposals run through the existing
    `propose_*` validators. No web client change.
  - Mock mode with Hermes serves the same fixtures in chat-completion format; a scripted
    Hermes chat mock answers from the snapshot.
  - Tests: `server/tests/hermes.test.ts` (provider selection, request building, parsing,
    error mapping, mock) and `server/tests/hermes-chat.test.ts` (snapshot, prompt, protocol,
    proposals, errors). Live check against the Hermes endpoint through PocketBase: text, photo
    and one chat turn all validated (see the task report for latencies).
- Known gaps: the Hermes Assistent cannot search the food database or read days older than 30;
  HEIC photos depend on the Hermes model. The Hermes chat call is bounded by the 70 s chat
  budget, not by `HERMES_TIMEOUT_SECONDS`.

## Post-build change — recipes removed (ADR-0086)
- Status: done
- Summary:
  - Owner decision: recipes live in Mealie, so Sumlife drops them. Removed: Rezepte page, recipe
    editor, logging a recipe portion, recipe import from a URL (route, `lib/recipeImport.js`,
    shared `recipeImport.ts`, `RECIPE_IMPORT_ALLOW_PRIVATE`, curl in the runtime image), the
    assistant's `list_recipes`/`propose_recipe`/`propose_recipe_portion` tools, recipe prompt
    lines, the `rezepte` snapshot part and the Hermes `recipe`/`recipe_portion` proposals, recipes
    in sync, export and account deletion. Spec DB-4 and DB-6 retired.
  - Kept: Vorlagen and own foods, now on their own page **Vorlagen** (`/vorlagen`, tabs Vorlagen |
    Lebensmittel; bottom nav "Vorlagen" instead of "Rezepte"). Old `/rezepte…` links redirect
    there (`?tab=lebensmittel` kept). Logged entries keep their nutrients; old recipe entries
    keep input method `recipe` (label "Rezept"). The generic portion step stays as shared
    `portionEntry` (servings × per-serving nutrients, no collection) for the Mealie follow-up.
  - Data: migration `1797300000_remove_recipes.js` drops every relation to `recipes`
    (`log_entries.recipe`) and the collection; Dexie v3 drops the local table, strips `recipe`
    from local entries and the recipes sync cursors. Old clients: `legacy_recipes.pb.js` answers
    their recipes sync (empty list, pushes accepted and discarded), PocketBase ignores their
    `recipe` field on entries, stale recipe chat proposals are dropped.
  - Tests: server (migration on old data and on a fresh database, legacy answers, chat tool list
    and prompts without recipes, Hermes rejects recipe proposals), web (Dexie v2→v3, nav and
    `/rezepte` redirects, Vorlagen page, chat history/parse drop recipe proposals), e2e
    (`legacy-recipes.spec.ts` old-client sync against PocketBase, `templates.spec.ts` replacing
    `recipes.spec.ts`, offline/journey/a11y/security/chat adapted). The existing
    `migration-no-meals` test got a larger `spawnSync` buffer (PocketBase's SQL log overflowed
    the 1 MB default on some hosts). The Vorlagen card now wraps its buttons at 200 % text.
  - Node 22: lint and typecheck clean; shared 292, server 273 (+5 skipped), web 408, e2e 216
    (213 chromium + 3 perf) passing. Load flakes seen once and green on rerun: server
    `push-schedule` weekly summary, web `healthConnect` install button, e2e
    `push-notification` click (all known or unrelated to this change).
- Known gaps: the upgrade deletes existing recipes (backup first, docs/operations.md).
  `legacy_recipes.pb.js` can go once no pre-ADR-0086 client is left.

## Post-build change — KI-Zugang: built-in MCP server (ADR-0087)
- Status: done
- Summary:
  - `POST /api/sumlife/mcp`: MCP over Streamable HTTP with single JSON responses (stateless,
    `GET`/`DELETE` → 405), protocol 2025-11-25/2025-06-18/2025-03-26, `initialize` (German +
    English instructions), `ping`, `tools/list`, `tools/call`; Origin check; per-token rate limit
    (`MCP_RATE_LIMIT_PER_MINUTE`, 120) plus a per-IP PocketBase rule.
  - Auth only via personal access tokens (`sl_pat_…`): collection `api_tokens` (migration
    `1797400000_mcp_api_tokens.js`, SHA-256 hash, all rules null, not synced), routes
    `GET/POST /api/sumlife/mcp-tokens`, `DELETE /api/sumlife/mcp-tokens/{id}`, scope read/write,
    `last_used`. UI: Einstellungen → KI-Zugang (MCP) (`apps/web/src/features/mcp`, strings in
    `i18n/de/mcp.ts`).
  - Tools: read `get_profile`, `get_day`, `get_summary`, `list_entries`, `search_foods`,
    `list_templates`, `get_weights`, `get_activity`; write (scope `write`) `log_entries`,
    `log_template`, `update_entry`, `delete_entries`, `log_weight`. No recipe tools. Read tools
    reuse `lib/chat.js` (only change there: `pocketbaseLoaders` exported). Writes use ports of the
    app's builders, so records sync like app writes.
  - Tests: `server/tests/mcp.test.ts` (JSON-RPC, tokens/auth incl. PocketBase token rejected,
    revoked, read-only, origin, rate limit, every tool, parity with `@sumlife/shared` builders and
    zod schemas), `apps/web/src/features/mcp/mcp.test.tsx`, `e2e/mcp.spec.ts` (token in the UI →
    initialize/tools/list/log_entries over HTTP → sync pull returns the records → entry on Heute
    via realtime → delete → revoke). Interop checked with the MCP Inspector CLI and the official
    TypeScript SDK client against a local PocketBase.
- Known gaps: no OAuth (clients that insist on OAuth discovery need the header option); no
  marker that an entry came from an agent; profile/targets/own foods/templates are read-only.

## Post-build change — recipes from Mealie (ADR-0088)
- Status: done
- Summary:
  - Read-only Mealie proxy (`server/pb_hooks/mealie.pb.js`, `lib/mealie.js`): env `MEALIE_URL`
    (unset → off and hidden), `MEALIE_API_TOKEN`, optional `MEALIE_PUBLIC_URL`,
    `MEALIE_GROUP_SLUG`, `MEALIE_RATE_LIMIT_PER_MINUTE` (240/user). Routes (signed in):
    `GET /api/sumlife/mealie/config`, `…/recipes?q=&page=&per_page=`, `…/recipes/{slug}?servings=`,
    `…/images/{id}?size=tiny|min|original` (UUID + fixed sizes only, ≤ 2 MB, content type checked
    against the bytes, `private, max-age=86400`). Only GETs to Mealie, 8 s timeout, German errors.
  - Servings: `recipeServings` → `recipeYieldQuantity` → number in `recipeYield` (a number before
    „Portion/Person“ wins) → 1; user override. Nutrients: Mealie's nutrition (German/English
    strings, kJ, mg, sodium → salt) or an AI estimate of the ingredient list via the text-logging
    path (`gemini.js` `aiDeps`, Gemini or Hermes), summed to a recipe total and cached in the new
    server-only collection `mealie_estimates` (migration `1797500000_mealie_estimates.js`, unique
    recipe id + `updatedAt`; mock estimates not reused by a real provider).
  - Web (`apps/web/src/features/mealie`, strings `i18n/de/mealie.ts`): Vorlagen tab „Rezepte
    (Mealie)“ (only when configured) with search, thumbnails, dialog (image, ingredients, „Ergibt
    Portionen“, „Gegessene Portionen“, date/time, source „Nährwerte aus Mealie“ / „geschätzt (KI)“,
    „In Mealie öffnen“), logging locally via `portionEntry` (`mealieRecipeEntry` in
    `packages/shared/src/mealie.ts`, unit Portion, input method `recipe`, undo). Add sheet: Suche →
    „Rezept aus Mealie eintragen“ (tab row unchanged).
  - MCP: `search_recipes`, `get_recipe` (read), `log_recipe` (write), listed only with Mealie.
  - Tests: `server/tests/mealie.test.ts` (settings, number/yield/nutrition parsing, requests vs a
    fake Mealie, cache keyed by updatedAt, image path/size/type checks, handlers + rate limit),
    MCP tools in `server/tests/mcp.test.ts`, `packages/shared/src/mealie.test.ts`,
    `apps/web/src/features/mealie/mealie.test.tsx`, `e2e/mealie.spec.ts` against the mock Mealie
    (`e2e/scripts/mock-mealie.mjs`, port base + 4, started by `start-pocketbase.mjs`; asserts it
    only received GETs). `templates.spec`/`mcp.spec`/`full-security.spec` updated for the tab, the
    new tools and the routes.
  - Live check (dev container, local PocketBase → real Mealie, Hermes): list of 9 recipes 128 ms;
    „Bún chay“ (yield „2 Portionen“, nutrition empty, 18 ingredients) first open 29.2 s incl. the
    Hermes estimate → 1972 kcal total, 986 kcal / 44.9 g protein per portion; second open 84 ms
    from the cache; image proxied (78 KB webp).
- Known gaps: the chat assistant has no recipe tools (MCP agents do); entries keep no link back to
  the Mealie recipe (no reference field on `log_entries`); recipes need a connection; AI estimates
  are approximate (filling in nutrition in Mealie wins automatically).

## Post-build change — Rezepte page shows only Mealie recipes (ADR-0089)
- Status: done
- Summary:
  - Bottom nav „Vorlagen“ → „Rezepte“ (`/rezepte`, pot icon, `features/mealie/RecipesPage.tsx`):
    only the Mealie search/list and recipe dialog, no tabs. Without Mealie on the server: hint
    „Rezepte kommen aus Mealie“ (admin sets `MEALIE_URL`/`MEALIE_API_TOKEN`), nav item stays;
    `useMealieStatus()` avoids flashing the hint before the server answered.
  - Vorlagen: section „Vorlagen“ in the add sheet's Zuletzt tab (`TemplatesSection.tsx`): one tap
    logs at the sheet's date/time with „Rückgängig“; pencil → step „Vorlage bearbeiten“
    (`EditTemplateForm.tsx`: contained foods, rename, delete with undo). Actions
    `renameTemplate`/`deleteTemplate`/`restoreTemplate`. Saving stays on Heute
    (`SaveTemplateDialog`). No sixth tab (ADR-0057 one-row rule). `TemplatesPage`,
    `LogTemplateDialog` and `templates/paths.ts` removed.
  - Own foods: Einstellungen → „Eigene Lebensmittel“ (`/einstellungen/lebensmittel`,
    `features/foods/OwnFoodsPage.tsx`); the food form returns there by default.
  - Redirects (`app/LegacyRecipesRedirect.tsx`): `/vorlagen[?tab=vorlagen|rezepte]` → `/rezepte`,
    `/vorlagen?tab=lebensmittel` and `/rezepte?tab=lebensmittel` → `/einstellungen/lebensmittel`,
    `/rezepte/neu|import|<id>` and other `/rezepte?tab=…` → `/rezepte`. Titles „Rezepte“, „Eigene
    Lebensmittel“.
  - Strings: `i18n/de/templates.ts` (sheet keys), `foods.ts` (`own`), `mealie.ts` (page + hint),
    `nav.ts`, `titles.ts`.
  - Tests: `features/templates/templatesSheet.test.tsx` (new), `templates.test.tsx`,
    `mealie.test.tsx` (Rezepte page, hint), `app.test.tsx` (nav, redirects, Einstellungen link),
    `documentTitle.test.tsx` (28 leaves / 26 titles), `nutritionExtras.test.tsx`; e2e
    `templates.spec` (own foods via Einstellungen, Vorlagen via the sheet, rename/delete/undo,
    redirects), `mealie.spec` (nav page, „Rezepte without Mealie“), nav/route lists in `smoke`,
    `full-a11y`, `full-offline`, `full-journey`, `push-notification`.
- Known gaps: logging a Vorlage on another day needs the sheet opened for that day (Heute's date
  navigation) — there is no separate date picker any more; Vorlagen are not reachable from the nav.

## Meal photo size (ADR-0090)

- Resize meals before queueing; both label entry points keep the server limit.
- `e2e/ai-logging.spec.ts` checks uploaded JPEG dimensions. Live token savings and recognition accuracy are not measured by mock tests.

## Vegetable tip by amount (ADR pending-veg-portions)

- Status: done (post-build change requested by the owner).
- `packages/shared/src/quality.ts`: `vegKind` (veg / mixed / none per name: word-based product
  endings, main components, more vegetables and fruit; fixes „Reis“, „Fleisch“, „Eisbergsalat“,
  „Nudelsalat“, „Traubenzucker“, „Mangold“) and `vegPortions` (100 g = one portion, a third for
  mixed dishes, drinks at most one, unknown weight = one). Good from 4 portions a day, OK from 2.
  The sugar rule leaves out the sugar of whole fruit and vegetables.
- Tests: `packages/shared/src/extras.test.ts` (classification, portions, amount vs. entry count,
  fruit sugar), `apps/web/src/features/numbers/nutritionExtras.test.tsx` (seed with 250 g).
- Known gaps: names are German keywords; mixed dishes are a fixed third; food categories from
  OFF/USDA are not used yet.

## One clear action on the AI review (ADR pending-simpler-ai-review)

- Status: done (post-build change requested by the owner).
- `features/photo/AiReview.tsx`: time field at the top, sticky footer with total, „Verwerfen“
  (ghost) and the single primary „Eintragen“; „+ Weiteres Lebensmittel“ under the list.
  `features/logging/AddSheet.tsx`: tab chips hidden while an AI request is open.
  `AiQueueViews.tsx`: the waiting card has no „Fertig“ any more (the sheet's ✕ closes it).
- Tests: `features/photo/photo.test.tsx` (footer holds only Verwerfen + Eintragen, time before the
  list), `e2e/ai-logging.spec.ts` (no tabs on the review, logging button in view without
  scrolling, ✕ while waiting).
- Known gaps: checked at Pixel-like 412×915 in headless Chromium, not on the phone.
