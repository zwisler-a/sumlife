# ADR-0032: Release 3 features — training days, recipe URL import, voice, CSV weights, share links

- Status: Accepted (server-side fetch safety superseded by ADR-0040)
- Date: 2026-12-06
- Task: T16
- Deciders: agent

## Context
T16 adds five "Could" requirements (NUT-9, DB-6, LOG-12, ACC-9, ACC-10). The architecture already
had `targets.day_type`, the `share_links` collection and the routes `POST /share-links`,
`GET /share/:token`, `POST /import/recipe-url`, but not where a per-day training/rest choice lives,
how ingredients become foods, how a logged-out viewer gets a report, or which hosts the server may
fetch. T15 (activity UI) ran in parallel and also touches profiles and Heute targets.

## Decision
- **Training/rest days (NUT-9):** two new profile fields (migration `1796800000_t16_release3.js`):
  `training_days` (bool, off by default) and `day_type_overrides` (json `{ "YYYY-MM-DD": "training"
  | "rest" }`). A day's type is: override → a non-deleted workout whose start falls on that local
  date → rest. Training/rest targets are ordinary `targets` versions with `day_type` training/rest
  (edited on Einstellungen → Trainings- & Ruhetage); without one, the general (`all`) target
  applies. `targetForDay()` / `resolveDayType()` live in `@sumlife/shared/dayType.ts`;
  `useTargetForDate()` (Heute) and the weekly summary use them. Overrides equal to the automatic
  type are not stored, and overrides older than 400 days are pruned on write, so the profile field
  stays small. Overrides on the profile follow the profile's record-level LWW (two devices
  overriding different days at the same moment can lose one) — accepted, it is a rare manual action
  and keeps T16 out of the Dexie schema that T15 may change.
- **Recipe import (DB-6):** the server (`lib/recipeImport.js`) only fetches the page (15 s timeout,
  first 3 MB) and returns the first schema.org `Recipe` from the JSON-LD blocks (arrays, `@graph`,
  `mainEntity`; type lists and full IRIs) as `{ name, yield_servings, ingredients[], source_url,
  image_url }`; no recipe → 422, unreachable page → 502. Ingredient lines are parsed on the client
  (`parseIngredientLine`: quantity incl. fractions/ranges, German and English units, name without
  notes) and searched one after another with the normal food search (own foods first). The best
  match is preselected; the user confirms, switches (search picker) or skips every row and can fix
  grams. Fixed units convert directly (EL 15 g, TL 5 g, Prise 0.5 g, Tasse 240 g, ml as g); counts
  use the food's first serving, otherwise the user enters grams. The saved recipe keeps
  `source_url` and opens in the normal recipe editor.
- **Server-side fetch safety:** only http(s); without `RECIPE_IMPORT_ALLOW_PRIVATE=1` the hook
  refuses localhost/`*.local`/`*.internal`, dotless names, IPv6 literals and private, loopback,
  link-local and CGNAT IPv4 literals. The e2e PocketBase sets the variable to serve test pages from
  127.0.0.1. Hostnames that *resolve* to private addresses (DNS rebinding) are not checked — the JSVM
  has no resolver API, and only signed-in household members can call the route.
- **Voice (LOG-12):** a microphone button in the Text tab, only when `SpeechRecognition` or
  `webkitSpeechRecognition` exists (Firefox: hidden; the text field is the fallback). `de-DE`,
  single utterance, interim text shown live, final text appended to the text field so the user can
  edit before "Analysieren". Dictated requests carry `context.input = 'voice'` in the AI queue and
  their entries get `input_method: 'voice'`. Recognition runs in the browser vendor's service
  (Chrome sends audio to Google) — the browser asks for microphone permission; nothing is stored by
  Sumlife.
- **CSV weights (ACC-9):** parsed in `@sumlife/shared/weightCsv.ts`: delimiter `;`, tab or `,`
  (from the first line), RFC 4180 quotes, decimal comma, optional header (columns found by name:
  Datum/Gewicht/Körperfett and English equivalents; else date, weight, fat by position), dates ISO
  or German (`01.03.2026`, optional time; date only → 08:00). Valid: 20–400 kg, body fat 0–75 %, not
  in the future. A row is a duplicate when a stored entry (any source, not deleted) has the same
  local date and a weight within 0.05 kg, or the same `external_id` (`csv:<date>T<time>:<kg>`), or
  an earlier row of the file matches. The preview shows every row with its status; only new rows are
  written (`source: 'csv'`, via the repository, so offline works and sync follows).
- **Share links (ACC-10):** `POST /share-links` creates a 32-character random token (62-letter
  alphabet), `expires_at = now + days_valid`, the range (≤ 366 days) and the creating device's time
  zone (new field `share_links.tz`, used to put workouts on local dates). The response keeps the
  contract's `url` (Origin header → app URL setting → host, like invite links) and adds `id`,
  `token`, `expires_at`, `from_date`, `to_date`. `GET /share/:token` needs no auth and returns the
  report built on the server (`lib/share.js`): per day totals (kcal, macros, fibre, sugar, salt),
  entries (meal, name, grams, kcal), day type and the target valid that day; weights in the range;
  target versions relevant to the range; owner's display name. Unknown/revoked → 404, expired → 410
  (`Cache-Control: no-store`, `X-Robots-Tag: noindex`). Listing and revoking use the collection API
  (`share_links` list/view/delete = owner, create/update only via the hook). The page `/share/:token`
  is a bare route outside the auth guard. The report shows numbers even in "Keine Zahlen" mode — it
  is meant for a dietitian or coach.

## Alternatives considered
- A synced `day_types` collection (one record per overridden date) — exact per-day LWW, but needs a
  new Dexie table/schema version while T15 works on the same area; not worth it for a rare action.
- Parsing ingredients on the server and returning matched foods — duplicates the client's food
  ranking and offers no way to confirm; client-side parsing keeps the server route small and the
  matching consistent with the search the user already knows.
- Sending the share report data with the link or computing it in the client — a logged-out viewer
  has no data session; a server-built report also never exposes raw records.
- Storing the tz on the profile — the share link records the zone it was created in, which is all
  the report needs.

## Consequences
- `profiles` has two more fields with zod defaults (older records parse); typed test fixtures that
  build complete profiles need `training_days` and `day_type_overrides`.
- The Monday push summary (T13) still uses the general target; per-day-type targets show on Heute,
  Fortschritt and in share reports.
- Share links are server-only records: creating/revoking needs a connection (German offline hint).
- Recipe import depends on sites publishing schema.org JSON-LD; others answer 422 with a German
  message.
