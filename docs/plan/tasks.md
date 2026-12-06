# Sumlife — Work breakdown

Tasks run in waves. All tasks in a wave run in parallel (separate worktrees, branch `task/<id>`), then merge into `main` one by one. A task may rely on everything from earlier waves being merged. Requirement IDs refer to `docs/spec.md`; contracts to `docs/architecture.md`.

| Wave | Tasks |
| --- | --- |
| 0 | T01 Foundation (alone, directly on main) |
| 1 | T02 Auth & onboarding · T03 Sync engine · T04 Food data · T05 Gemini service · T06 Barcode scanner |
| 2 | T07 Logging UI · T08 Recipes, saved meals, custom foods · T09 Weight & insights · T10 Account data & admin |
| 3 | T11 AI logging UI · T12 Nutrition extras · T13 Web Push · T14 Android shell + Health Connect |
| 4 | T15 Activity integration UI · T16 Release 3 features |
| 5 | T17 Hardening & docs (alone) |
| final | Multi-lens review → fixes → final report |

---

## T01 — Foundation
**Wave 0 · Depends: — · Owns: everything initially**

Build the skeleton every other task plugs into, exactly per `docs/architecture.md`.
- pnpm workspace (`apps/web`, `packages/shared`, `e2e`), TypeScript strict, ESLint + Prettier, Vitest, Playwright.
- `server/`: `POCKETBASE_VERSION` (latest stable), `scripts/fetch-pocketbase.sh` (downloads the right binary for darwin-arm64 / linux-amd64 / linux-arm64 into `server/bin/`, gitignored), migrations creating **all** collections in the architecture table with their fields and access rules (later tasks may add fields via new migrations), LWW `modified_at` update hook, soft-delete purge cron, `/api/sumlife/ping` example route, Gemini-mock fixture folder.
- `packages/shared`: types.ts, schemas.ts (zod for every collection + API types), nutrition.ts (scale, sum, kcal↔kJ, per-serving), units.ts, dates.ts, api.ts — with unit tests.
- `apps/web`: Vite + React 19 + Tailwind + react-router + vite-plugin-pwa (manifest in German, name "Sumlife", icons generated as SVG/PNG, offline app shell); layout with bottom nav + central + button; placeholder pages for every route (Heute, Rezepte, Fortschritt, Einstellungen, Login, Registrieren, Onboarding, Add sheet); UI kit components; theme tokens (light/dark); i18n structure `src/i18n/de/` with `t()` helper; PocketBase client; sync-status indicator placeholder.
- Scripts: `pnpm dev`, `pnpm verify`, `pnpm docker:test`, `pnpm build`. Ports from `SUMLIFE_PORT_BASE`.
- e2e fixtures: isolated PocketBase per run, migrations applied, helper `createUser()`, `seedFoods()` (20 German test foods), Gemini mocked. One smoke spec: app shell loads, offline reload works.
- Dockerfile (multi-stage, non-root, `/pb/pb_data` volume, healthcheck), `docker-compose.example.yml`, `.env.example`, `.dockerignore`.
- `.github/workflows/ci.yml` (install, lint, typecheck, unit, build image, e2e against the container) and `release.yml` (build + push to ghcr.io on main; deploy job present but `if: false` with a TODO comment).
- Create `docs/STATUS.md` with a section per task (status: todo). `docs/adr/` and `docs/human-verification.md` already exist — extend them, don't recreate.

**Acceptance:** `pnpm install && pnpm verify` green from a clean clone; `pnpm docker:test` builds the image and `/api/health` + `/` respond; every collection exists with correct rules (test: user B cannot list user A's log_entries); app shell installable (manifest + service worker present).

## T02 — Auth, onboarding, targets
**Wave 1 · Depends: T01 · Owns: features/auth, features/onboarding, features/settings (targets part), shared/targets.ts, pb_hooks/auth*.pb.js, invites** · ACC-1, ACC-4, ACC-7 (invites), NUT-1, NUT-2

- `/api/sumlife/register`: first user becomes admin; later users need a valid, unexpired, unused invite code. Normal PocketBase self-registration disabled.
- Login / logout / persistent session; route guard; German validation messages.
- Admin: create invite (code + link with expiry 7 days) in Einstellungen → Haushalt; list members.
- Onboarding flow per spec (goal → body data → targets review → reminders/show calories toggle → install prompt) writing `profiles` and first `targets` record; skipped when `profiles.onboarded`.
- `targets.ts`: Mifflin-St Jeor BMR, activity factors (1.2/1.375/1.55/1.725/1.9), goal adjustment from pace (7700 kcal per kg), minimum 1200 kcal (female) / 1500 kcal (male/diverse) safety floor, default macros (protein 1.8 g/kg for lose/gain, 1.6 otherwise; fat 30 % kcal; carbs rest), grams↔percent conversion. Exhaustive unit tests.
- Einstellungen → Ziele: edit kcal and macros (grams or percent), saved as a new versioned `targets` record (valid_from today).

**Acceptance:** e2e: first user registers → admin; second registration without invite fails, with invite succeeds; onboarding completes in one pass and lands on Heute with computed targets; targets edit creates a new version; unit tests for all target math.

## T03 — Sync engine
**Wave 1 · Depends: T01 · Owns: apps/web/src/data/**, sync hooks, LWW hook refinements** · ACC-2, offline NFR

Implement the sync protocol in `docs/architecture.md` for all synced collections, generic over collection name.
- Dexie schema (versioned), repositories with `put/get/query/softDelete`, `useLiveQuery` helpers, client id generator.
- Push, pull with cursors, realtime subscriptions, reconnect handling, periodic pull, LWW conflict resolution, soft deletes, sign-out clears local DB.
- `useSyncStatus()` + header indicator (Synchronisiert / Offline / n ausstehend / Fehler).
- `ai_queue` table + `enqueueAi()` / processor skeleton (T11 uses it).

**Acceptance:** unit tests for merge/LWW logic; e2e with two browser contexts: entry created on A appears on B < 5 s; edit while B offline then reconnect → LWW result on both; delete propagates; offline create persists across reload and syncs later.

## T04 — Food data & search
**Wave 1 · Depends: T01 · Owns: server/data/**, server/scripts/import-*, pb_hooks/foods*.pb.js, pb_hooks/off*.pb.js, features/search (data layer only)** · DB-1, DB-2, LOG-1 (backend)

- USDA FoodData Central import: download Foundation + SR Legacy CSV/JSON (public, no key), map nutrients to NutrientSet, choose ~2,000 most common foods, **translate names to natural German yourself** (you are the translator; batch it), add typical servings (1 Stück, 1 Scheibe, 1 EL…). Commit result as `server/data/generic-foods.de.json` plus the reproducible script. Seed via migration (idempotent).
- FTS5 search route `/foods/search` with umlaut folding, prefix + typo tolerance (trigram or edit-distance re-rank), ranking own custom → recently used by this user → catalog; p95 < 300 ms on the full seed (perf test).
- Open Food Facts: `/off/barcode/:code` (v2 product API, German fields preferred, map nutriments_100g, allergens, labels → diet flags), `/off/search` (German), cache into catalog, proper User-Agent `Sumlife/0.1 (private self-hosted)`. Network-free tests via recorded fixtures.
- Web client wrapper `api/sumlife.ts` functions for these routes.

**Acceptance:** search for "apfel", "äpfel", "aepfel", "apfl" all return Apfel first; perf test passes; barcode fixture maps correctly; unknown barcode → 404; cached product is served without network.

## T05 — Gemini service
**Wave 1 · Depends: T01 · Owns: pb_hooks/ai*.pb.js, pb_hooks/lib/gemini.js, fixtures/ai/**, scripts/eval-photos** · LOG-9, LOG-10, DB-3 (backend)

- Routes `/ai/photo`, `/ai/label`, `/ai/text` per contract: image size limit (downscale hint to client: max 1600 px), German prompts tuned for portion estimation, `responseSchema` matching AiMealResult / AiLabelResult, validation of the response, catalog matching for `matched_food_id`, rate-limit/backoff, German error messages, images never written to disk.
- Mock mode with realistic fixtures (at least 5 meals, 2 labels, 3 text inputs).
- `pnpm eval:photos`: if `GEMINI_API_KEY` is set and `eval/photos/*.jpg` exist (optionally `eval/photos/expected.json`), run all photos and write `eval/report.md` (items, grams, kcal, latency). If no key/photos, the script explains and exits 0; note in human-verification.

**Acceptance:** unit tests for response validation and prompt building; route tests in mock mode for all three endpoints incl. malformed Gemini output and 429 handling; a live smoke test exists but is skipped without a key (no key exists during the build — ADR-0005).

## T06 — Barcode scanner component
**Wave 1 · Depends: T01 · Owns: features/barcode/**** · LOG-2

- `<BarcodeScanner onDetected>`: rear camera via getUserMedia, BarcodeDetector (EAN-13/8, UPC-A/E) when available, zxing-wasm fallback, torch toggle if supported, manual EAN entry fallback, permission-denied state in German, stops camera on unmount.
- Test with a fake video stream / static images of barcodes (Playwright `--use-fake-device-for-media-stream` with a y4m/mjpeg file, plus unit tests on the decode function with image fixtures).

**Acceptance:** e2e detects a barcode from a fake camera feed in Chromium; manual entry works; camera released on close.

## T07 — Logging UI (core)
**Wave 2 · Depends: T02, T03, T04, T06 · Owns: features/today, features/logging, features/search (UI)** · LOG-1 (UI), LOG-3…LOG-8, NUT-3, DB-1 (UI)

- Heute view: date switcher, remaining kcal + macro rings/bars against the target valid on that date, four meal sections with entries and totals.
- Add sheet: Zuletzt/Häufig list (one-tap re-log with last quantity), search with debounced results (local cached foods instantly, server results merged), barcode tab using T06 → T04 lookup → quantity screen; unknown barcode → "Etikett fotografieren" button (opens T11 flow if present, else custom food form from T08 if present; otherwise disabled with hint).
- Quantity screen: g/ml/Stück/Portion with servings, live nutrient preview, meal + time selection.
- Quick-add kcal/macros; edit entry; delete with 5 s undo toast; copy meal / whole day to another date.
- Logged foods cached into local `foods` table for offline re-use.

**Acceptance:** e2e: log via search, via recent list (≤ 3 taps), via barcode (fake camera), quick-add, edit, delete+undo, copy day; totals correct (unit tests on aggregation); everything works offline (e2e with network offline).

## T08 — Recipes, saved meals, custom foods
**Wave 2 · Depends: T03, T04 · Owns: features/recipes, features/foods (custom food form)** · DB-3 (manual form), DB-4, DB-5

- Custom food form (per 100 g/ml values, servings, brand, barcode optional); editable later; prefill API so T11 can open it with AiLabelResult.
- Recipes: add ingredients via search, grams each, yield; per-serving nutrition; log a recipe portion; edit/delete.
- Saved meals: save current meal from Heute as template; log template in one tap.

**Acceptance:** e2e create recipe → log 1 portion → Heute totals match per-serving math; save meal template and re-log; custom food appears in search first.

## T09 — Weight & insights
**Wave 2 · Depends: T02, T03 · Owns: features/weight, features/insights, shared/trends.ts** · NUT-4, NUT-5

- Weight log: add/edit/delete, body fat and muscle optional, list + chart (lightweight SVG chart component, no heavy chart lib) with exponentially smoothed trend line; source badge (manuell / Health Connect / CSV).
- Fortschritt page: weekly summary (Mon–Sun): avg kcal vs target, macro split, logging streak, top 5 foods, weight trend delta, one rule-based suggested focus (e.g. "Protein lag an 5 von 7 Tagen unter dem Ziel"); week navigation; text alternative for charts.

**Acceptance:** unit tests for smoothing, streak, weekly aggregation, focus rules; e2e: add weights → trend shows; seeded week → summary values correct.

## T10 — Account data & admin
**Wave 2 · Depends: T02, T03 · Owns: features/account, pb_hooks/export*.pb.js, pb_hooks/account*.pb.js, docs/operations.md (admin part)** · ACC-5, ACC-7 (member management)

- Export JSON (all own collections) and CSV (zip or one CSV per collection — pick, log decision) via `/export`.
- Account delete with password confirmation, removing all own records and the user.
- Admin: remove member, reset a member's password (generates temporary password shown once) — no email server needed.
- PocketBase backup settings documented; `docs/operations.md`: first start, creating the superuser, env vars, backups, restore.

**Acceptance:** e2e export contains created data; delete account removes everything (server check); admin reset lets member log in with temp password.

## T11 — AI logging UI
**Wave 3 · Depends: T05, T07, T08 · Owns: features/photo, features/text-logging** · LOG-9, LOG-10, DB-3 (photo prefill)

- Foto tab: capture/pick, client-side downscale (≤ 1600 px, JPEG ~0.8), upload, review list (edit name/grams, remove, add item, confidence badges, low confidence highlighted), confirm → log entries (input_method photo) and cache foods (source ai unless matched).
- Text tab: free text → `/ai/text` → same review list.
- Etikett: label photo → custom food form prefilled (T08).
- Offline: requests stored in `ai_queue`, processed on reconnect, notification badge "Analyse fertig".

**Acceptance:** e2e (mocked Gemini) photo → review → confirm → entries in Heute; text flow; label flow prefills form; offline queue processes after reconnect.

## T12 — Nutrition extras
**Wave 3 · Depends: T07, T09 · Owns: features/water, features/micros, features/flags, no-numbers mode** · LOG-11, NUT-6, NUT-7, NUT-8

- Water: quick buttons (+250 ml, +500 ml, custom) on Heute, daily goal (default 2 l, editable).
- Micronutrients: fibre, sugar, salt, saturates shown on Heute details + weekly; vitamins/minerals when present in `micros`.
- Allergen/diet flags shown on foods (from OFF/USDA); user preferences (e.g. vegan, glutenfrei) highlight conflicts in search and quantity screen.
- "Keine Zahlen" mode: hides kcal/macro numbers everywhere (one central `useNumbersVisible()`), shows food-quality feedback (simple rules: vegetables/protein/fibre vs sugar/salt) instead.

**Acceptance:** e2e for water, a flag conflict warning, and no-numbers mode hiding all kcal text on Heute/Fortschritt (assert no "kcal" visible).

## T13 — Web Push
**Wave 3 · Depends: T02, T09 · Owns: features/push, pb_hooks/push*.pb.js, service worker push handler** · ACC-8

- VAPID keys from env (script `pnpm vapid` to generate); subscribe/unsubscribe in Einstellungen; reminders per meal (local time, tz stored); cron in PocketBase sends pushes (JS Web Push implementation in hooks or a small Go-free approach — if PocketBase JSVM cannot do the required crypto, decide and log an alternative such as a tiny Node sidecar **inside the same image**, keeping one container).
- Monday 08:00 weekly summary push "Deine Woche".
- iOS note in UI (only works when installed to home screen).

**Acceptance:** unit tests for schedule computation (time zones, DST); e2e: subscription stored; push send function invoked by cron in a test with a mock push endpoint; notification click opens the right page.

## T14 — Android shell + Health Connect
**Wave 3 · Depends: T03, T09 · Owns: android/**, features/health-connect (web side), .github/workflows/android.yml** · INT-1, INT-2, INT-3, INT-5

- Capacitor project wrapping the built PWA (load the remote server URL configured at first start, so the same server serves both; keep offline cache), app name Sumlife, German.
- Health Connect: use a maintained Capacitor Health Connect plugin if one fits, otherwise write a small Kotlin Capacitor plugin. Permissions: read Weight, BodyFat, LeanBodyMass/BoneMass if present, Steps, ActiveCaloriesBurned, TotalCaloriesBurned, ExerciseSession. Periodic background read via WorkManager (every ~1 h) + on app open, incremental using change tokens or last-read timestamps.
- Map to weight_entries / activity_days / workouts with `external_id` for dedupe; respect `profiles.sources` (INT-5: one source per type); write through the same sync repositories (or directly to PocketBase API from native if the WebView isn't running — decide and log).
- Settings screen (web, shown only inside the shell): grant permissions, choose sources, last sync time.
- Build: `pnpm android:build` produces a debug-signed APK locally (JDK 21 from Android Studio, see CLAUDE.md); `android.yml` builds on tag and attaches the APK to a GitHub Release (signing via secrets; debug signing if secrets absent).
- Tests: unit tests for mapping/dedupe logic (TS and Kotlin/JVM); instrumented tests only if an emulator AVD exists (`emulator -list-avds`), otherwise note in human-verification.

**Acceptance:** `pnpm android:build` produces an APK; mapping/dedupe unit tests pass; web side shows Health Connect data in weight log and Fortschritt when records are synced (e2e with seeded records).

## T15 — Activity integration UI
**Wave 4 · Depends: T07, T09, T14 · Owns: features/activity** · INT-3, INT-4

- Heute: activity card (steps, active kcal, workouts) when data exists; calorie target adjusted by active kcal per `profiles.activity_adjust` (aus/50 %/100 %), clearly labelled ("+ 320 kcal durch Aktivität").
- Fortschritt: activity per day next to intake; setting in Einstellungen.

**Acceptance:** unit tests for target adjustment; e2e with seeded activity_days showing adjusted remaining kcal for each setting.

## T16 — Release 3 features
**Wave 4 · Depends: T07, T08, T09 · Owns: features/share, features/import, features/voice, training-day targets** · NUT-9, DB-6, LOG-12, ACC-9, ACC-10

- Training/rest-day targets: second target set; day type chosen per day (default: training if a workout exists that day, else rest; manual override).
- Recipe import from URL: server fetches page, parses schema.org Recipe JSON-LD, maps ingredients to foods via search (user confirms matches).
- Voice logging: Web Speech API (de-DE) → text flow of T11; hidden when unsupported.
- CSV weight import (date, weight, optional body fat) with preview and dedupe.
- Share link: time-limited read-only report page (`/share/:token`) with daily intake, weight, targets; revoke.

**Acceptance:** e2e per feature (voice: feature-detect + text fallback test); share link works logged-out and expires; CSV import dedupes.

## T17 — Hardening & docs
**Wave 5 · Depends: all · Owns: e2e/full-*.spec.ts, docs/**, README.md**

- Full-journey e2e: register → onboarding → log via every input → recipe → weight → weekly summary → export, on mobile viewport (Pixel 7 profile) and desktop.
- Security tests: for every collection and custom route, a second user cannot read/write the first user's data; unauthenticated access rejected (except share/register).
- Offline suite; PWA audit (manifest, service worker, installability) via Lighthouse CI or equivalent; axe accessibility checks on every page (no serious/critical violations); performance budget (JS bundle, search p95).
- README (what it is, dev setup, scripts), `docs/operations.md` complete (deploy with Docker, env vars, backups, Android APK install), `docs/human-verification.md` final checklist for the owner (phone camera, PWA install on Android, Health Connect permissions, real Gemini accuracy).

**Acceptance:** all suites green in `pnpm verify` and CI workflow syntax valid (`actionlint` if available); docs complete.
