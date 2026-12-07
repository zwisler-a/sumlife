# Sumlife — Technical contracts

Every task builds against these contracts. Changing a contract requires an ADR (`docs/adr/`) and must stay backward compatible with merged code. T01 implements the skeleton of everything below; later tasks fill it in.

## Repository layout

```
apps/web/                 React PWA
  src/app/                router, layout, bottom nav, providers
  src/components/ui/      shared UI kit (T01): Button, Input, NumberField, Select, Sheet, Dialog, Card, Toast, EmptyState, Spinner
  src/features/<feature>/ one folder per feature (auth, onboarding, today, logging, search, barcode, photo, recipes, weight, insights, settings, account, push, activity, share)
  src/data/               Dexie db, sync engine, repositories (T03)
  src/api/                PocketBase client + typed wrappers for custom routes
  src/i18n/de/            German strings, one file per feature + index.ts
packages/shared/src/      types.ts, schemas.ts (zod), nutrition.ts, targets.ts, units.ts, dates.ts, index.ts
server/
  POCKETBASE_VERSION      pinned version (latest stable at T01 time)
  pb_migrations/          JS migrations, timestamp-prefixed, one file per task change
  pb_hooks/               *.pb.js route + event hooks; lib/ for shared hook code; fixtures/ai/ for Gemini mocks
  data/                   seed data (generic-foods.de.json from T04)
  scripts/                fetch-pocketbase.sh, import scripts
android/                  Capacitor project (T14)
e2e/                      Playwright tests, fixtures (isolated PocketBase per run)
docs/                     spec, architecture, plan, adr/ (decision records), STATUS, human-verification
.github/workflows/        ci.yml (checks, container e2e, gated ghcr.io release), android.yml
Dockerfile, docker-compose.example.yml, .env.example
```

## Shared types (packages/shared/src/types.ts)

```ts
export type NutrientSet = {
  kcal: number; kj: number;
  protein_g: number; carbs_g: number; sugar_g: number;
  fat_g: number; sat_fat_g: number; fibre_g: number; salt_g: number;
  micros?: Record<string, number>; // e.g. { vitamin_c_mg: 12 }
};
export type Unit = 'g' | 'ml' | 'piece' | 'serving';
export type InputMethod = 'search' | 'barcode' | 'photo' | 'text' | 'voice' | 'quick_add' | 'copy' | 'recipe' | 'template';
export type FoodSource = 'off' | 'usda' | 'user' | 'ai';
export type Serving = { label: string; grams: number };
export type SyncFields = { id: string; owner: string; modified_at: number; deleted: boolean };
```

All nutrient math (scaling per 100 g → amount, summing, kcal↔kJ, recipe per serving) lives in `nutrition.ts` with unit tests. Dates: a log "date" is the user's local calendar date as `YYYY-MM-DD`.

## PocketBase collections

Conventions for **synced user collections**: fields `owner` (relation → users, required), `modified_at` (number, client ms timestamp), `deleted` (bool). Record ids are generated **on the client** (15 chars `[a-z0-9]`, PocketBase format) so offline-created records keep their id. Rules on every synced collection:

- list/view/update/delete: `owner = @request.auth.id`
- create: `@request.auth.id != "" && @request.body.owner = @request.auth.id`

| Collection | Fields (besides id/created/updated and sync fields) | Synced to Dexie | Task |
| --- | --- | --- | --- |
| users (auth) | name, role (select admin, member), household (relation) | own record | T01/T02 |
| profiles | birth_year, sex (female, male, diverse), height_cm, activity (sedentary, light, moderate, active, very_active), goal (lose, maintain, gain, balanced), pace_kg_week, show_calories (bool), no_numbers (bool), activity_adjust (off, half, full), macro_mode (grams, percent), sources (json: {weight: 'manual'\|'health_connect', activity: ...}), onboarded (bool), diet_prefs (json string[]: diet preferences + avoided allergens), training_days (bool), day_type_overrides (json { 'YYYY-MM-DD': 'training' \| 'rest' }) | yes | T01/T02/T12/T16 |
| targets | valid_from (date), kcal, protein_g, carbs_g, fat_g, fibre_g, day_type (all, training, rest) | yes | T02 |
| foods | owner (optional — empty = global catalog), source, source_id, barcode, name_de, brand, base_unit (g, ml), nutrients_per_100 (json NutrientSet), servings (json Serving[]), allergens (json string[]), diet_flags (json string[]), image_url, verified (bool), search_text | own custom foods + every food the user has logged (cached) | T01/T04 |
| recipes | name, yield_servings, items (json [{food_id, name, grams, nutrients_per_100, allergens?, diet_flags?}]), nutrients_per_serving (json), source_url | yes | T08 |
| meal_templates | Vorlagen (named sets of foods, ADR-0070): name, items (json [{food_id, name, quantity, unit, grams, nutrients}]) | yes | T08 |
| log_entries | date, logged_at (orders the day, ADR-0070), food (relation, optional), recipe (relation, optional), name, quantity, unit, grams, nutrients (json NutrientSet for the logged amount), input_method | yes | T01/T07 |
| weight_entries | measured_at, weight_kg, body_fat_pct, muscle_mass_kg, source (manual, health_connect, csv), external_id | yes | T09/T14 |
| reminders | label (text ≤ 60, optional, '' = none), local_time (HH:MM), enabled | yes | T13 |
| activity_days | date, active_kcal, total_kcal, steps, source, external_id | yes | T14 |
| workouts | start, end, type, kcal, distance_m, source, external_id | yes | T14 |
| push_subscriptions | owner, endpoint, keys (json), tz | no | T13 |
| invites | code, created_by, expires_at, used_by | no (admins of the inviting household only, T17) | T02 |
| share_links | owner, token, expires_at, from_date, to_date, tz (IANA zone of the creating device) | no | T16 |

Global catalog foods (`owner` empty): list/view for any authenticated user; create/update only by hooks (superuser context). Custom foods (`owner` set) follow the synced rules.

Search: `foods_fts` — SQLite FTS5 virtual table over `name_de`, `brand`, `search_text` (normalised: lowercase, umlauts folded ä→ae etc., trigram-friendly), maintained by hooks. If FTS5 is unavailable in the pinned PocketBase build, fall back to normalised `LIKE` + trigram scoring in the hook; log the decision.

## Sync protocol (T03)

- Dexie DB name `sumlife-<userId>`; one table per synced collection with the same field names, plus `dirty` (0/1) index; table `meta` (pull cursors per collection); table `ai_queue` (offline AI requests). Schema v2 (ADR-0070) dropped the meal indexes and the old `water_entries` table and strips stale `meal`/`water_goal_ml` properties on upgrade.
- **Writes** always go to Dexie first through repositories (`repo('log_entries').put(record)`), which set `modified_at = Date.now()`, `dirty = 1`. UI reads only from Dexie (`useLiveQuery`).
- **Push**: for each dirty record → upsert to PocketBase (create with client id, or update). Server hook `onRecordUpdateRequest` rejects an update whose `modified_at` is older than the stored one (last-write-wins); the client then accepts the server version. Deletes are soft (`deleted = true`) and purged server-side after 30 days.
- **Pull**: per collection, list records with `updated >= cursor − 60 s` (server timestamps; the overlap catches saves that commit after their `updated` stamp, unchanged rows are skipped locally, ADR-0049), sorted by `updated,id`; next pages continue by keyset after the last row (`updated > u || (updated = u && id > id)`, ADR-0046), never by offset; store and advance cursor. Runs on app start, on reconnect, every 60 s, and on realtime events. If the last complete pull of a collection started more than `PURGE_AFTER_DAYS − 1` days ago, the next pull is a full pull and clean server-confirmed rows the server no longer returns are dropped locally; an update that gets 404 re-creates the record only when the local change is newer than the purge window (ADR-0047).
- **Realtime**: subscribe to all synced collections; on event → pull that collection. Goal: other device updated < 5 s.
- Sync status exposed as a hook `useSyncStatus()` → `{ online, pending, lastSyncedAt, error }` and shown as a small indicator in the header.

## Custom routes (pb_hooks, prefix `/api/sumlife`)

All require auth unless noted. Request/response types live in `packages/shared/src/api.ts` with zod schemas; the web client wrapper is `apps/web/src/api/sumlife.ts`.

| Method & path | Body / query | Response | Task |
| --- | --- | --- | --- |
| GET `/foods/search` | `q`, `limit` (default 20) | `Food[]` ranked: own custom → recently used → catalog | T04 |
| GET `/off/barcode/:code` | — | `Food` (cached into catalog) or 404 | T04 |
| GET `/off/search` | `q` | `Food[]` from Open Food Facts (de), cached | T04 |
| POST `/ai/photo` | multipart `image` | `AiFoodsResult` | T05 |
| POST `/ai/label` | multipart `image` | `AiLabelResult` | T05 |
| POST `/ai/text` | `{ text }` | `AiFoodsResult` | T05 |
| POST `/ai/chat` | `{ messages: {role,text}[] (≤30), today, tz }` | `{ reply, proposals: (log \| recipe)[] }`; Gemini function calling over the user's own data, proposals are never written by the server (ADR-0076) | POST-BUILD |
| POST `/invites` | — (admin) | `{ code, url, expires_at }` | T02 |
| POST `/register` | `{ email, password, name, invite_code? }` (no auth) | auth token; first user becomes admin, later users need a valid invite | T02 |
| PocketBase POST `/api/collections/users/auth-with-oauth2` | `{ provider: "google", …, createData: { invite_code?, name? } }` | only when `GOOGLE_CLIENT_ID/SECRET` are set; new accounts follow the `/register` rules (ADR-0036) | INT-ACC1 |
| GET `/export` | `format=json\|csv` | file download (all own data) | T10 |
| POST `/account/delete` | `{ password }` | 204, removes all own records | T10 |
| DELETE `/household/members/:id` | — (admin, same household) | 204, removes the member and all their records | T10 |
| POST `/household/members/:id/reset-password` | — (admin, same household) | `{ password }` temporary password, shown once | T10 |
| POST `/push/subscribe` | PushSubscription + tz | 204 | T13 |
| POST `/share-links` | `{ from_date, to_date, days_valid, tz? }` | `{ url, id, token, expires_at, from_date, to_date }` | T16 |
| GET `/share/:token` | — (no auth) | read-only report JSON (`shareReportSchema`); 404 unknown/revoked, 410 expired | T16 |
| POST `/import/recipe-url` | `{ url }` | parsed recipe draft `{ name, yield_servings, ingredients, source_url, image_url }`; 422 no recipe, 502 page not loadable | T16 |

```ts
type AiItem = { name_de: string; grams: number; confidence: 'high' | 'medium' | 'low';
                nutrients_per_100: NutrientSet; matched_food_id?: string };
type AiFoodsResult = { items: AiItem[]; notes?: string };
type AiLabelResult = { name_de?: string; brand?: string; base_unit: 'g' | 'ml';
                       nutrients_per_100: NutrientSet; servings?: Serving[] };
```

Gemini: REST `generateContent` with a Flash model (configurable via `GEMINI_MODEL`, default the current Flash model), `responseMimeType: application/json` + `responseSchema`. German prompts. Timeouts 30 s, retry with backoff on 429/5xx, German error messages. `GEMINI_MOCK=1` or missing key → fixtures from `server/pb_hooks/fixtures/ai/`. The hook tries to match each item to a catalog food via search and sets `matched_food_id`.

## UI conventions

- Mobile-first, works on desktop (max content width ~640 px, centred). Bottom nav: **Heute**, **Rezepte**, **Fortschritt**, **Einstellungen**, plus a central **+** button opening the add sheet (Zuletzt · Suche · Barcode · Foto · Text).
- Tailwind with design tokens in `apps/web/src/app/theme.css` (CSS variables, light + dark via `prefers-color-scheme`). Use the UI kit; don't create new base components in feature folders.
- Numbers via `Intl.NumberFormat('de-DE')`; dates via `Intl.DateTimeFormat('de-DE')`.
- Accessibility: every control labelled; focus visible; tap targets ≥ 44 px; charts have a text summary.

## Testing conventions

- Unit: Vitest next to code (`*.test.ts`). Pure logic goes in `packages/shared` and is unit tested.
- E2E: Playwright in `e2e/`, one spec file per feature (`e2e/<feature>.spec.ts`). The global setup starts an isolated PocketBase (temp data dir, port from `SUMLIFE_PORT_BASE`), applies migrations, seeds a small food fixture set and test users via helpers in `e2e/fixtures/`. Gemini always mocked in e2e.
- Two-device sync tests use two browser contexts with the same user.
- `pnpm verify` runs everything; it must be green on every merged commit.
