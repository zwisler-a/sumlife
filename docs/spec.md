# Sumlife — Product Specification

Source of truth for agents. Mirrors the shared spec doc (https://claude.ai/artifact/DprckzN8bKPGS2LAGC25u1) as of 2026-12-06. If this file and the doc differ, this file wins for the build.

## Overview

A private, installable web app (PWA) for logging food in under 10 seconds per item and comparing intake to personal goals, on any device. Built for personal and family use: no business model, no app stores. **UI language: German only.**

**Goals**
- Fast logging: barcode, photo, text and "repeat yesterday" as first-class inputs.
- Calories, macronutrients and selected micronutrients against personal targets.
- Same data on every device: an account syncs phone and laptop.
- Private by default: data lives on the user's devices and a self-hosted server; only Gemini and Open Food Facts are called externally.
- Run at €0/month (existing VPS, Gemini free tier).

**Non-goals:** monetisation, native app-store apps, medical advice, social features, exercise tracking beyond importing data, meal categories (Frühstück/Mittagessen/…), water tracking (owner decision, ADR-0070), recipes (kept in Mealie, ADR-0086; Sumlife reads and logs them from Mealie, ADR-0088).

## Users

The owner and possibly family members. Each person has a separate, private account and food log. **Nothing is shared between accounts.**

## Functional requirements

Priorities: **Must** = MVP, **Should** = Release 2, **Could** = Release 3. All three releases are in scope for the build.

### Food logging
| ID | Requirement | Priority |
| --- | --- | --- |
| LOG-1 | Search foods by name with typo tolerance; results in < 300 ms | Must |
| LOG-2 | Scan an EAN/UPC barcode with the camera in the browser (BarcodeDetector API where supported, zxing-wasm fallback) | Must |
| LOG-3 | Log by quantity in grams, ml, pieces or servings; metric by default | Must |
| LOG-4 | Entries form one chronological list per day (no meal categories), each with an editable time | Must |
| LOG-5 | Recent and frequent foods shown first; one-tap re-log | Must |
| LOG-6 | Copy selected entries or a whole day to another date | Must |
| LOG-7 | Quick-add calories/macros without a food item | Must |
| LOG-8 | Edit and delete any entry; undo for 5 seconds | Must |
| LOG-9 | Photo logging via Google Gemini: recognises foods, estimates grams and nutrition; user confirms before saving | Must |
| LOG-10 | Natural-language logging via Gemini ("2 Eier und eine Scheibe Roggenbrot") | Should |
| ~~LOG-11~~ | ~~Water intake tracking~~ — removed (non-goal, ADR-0070); the ID stays retired | — |
| LOG-12 | Voice logging via the Web Speech API (de-DE), feeding LOG-10 | Could |

### Food database and Vorlagen
| ID | Requirement | Priority |
| --- | --- | --- |
| DB-1 | Packaged products from the Open Food Facts API by barcode or name; cached in the app's database after first lookup | Must |
| DB-2 | Generic foods (Apfel, Reis, Eier) from USDA FoodData Central (public domain), with German names | Must |
| DB-3 | Create custom foods with nutrition label values; a label photo read by Gemini pre-fills the form | Must |
| ~~DB-4~~ | ~~Recipes from ingredients with yield~~ — removed (recipes live in Mealie, ADR-0086); the ID stays retired | — |
| DB-5 | Vorlagen: named sets of foods, saved from selected entries and logged again at a chosen time | Must |
| ~~DB-6~~ | ~~Import a recipe from a URL~~ — removed with recipes (ADR-0086); the ID stays retired | — |

### Nutrition, goals and insights
| ID | Requirement | Priority |
| --- | --- | --- |
| NUT-1 | Daily calorie target from age, sex, height, weight, activity and goal (Mifflin-St Jeor) | Must |
| NUT-2 | Macro targets (protein, carbs, fat) as grams or percentages, user-editable | Must |
| NUT-3 | Today view: remaining calories and macros, the day's entries in time order | Must |
| NUT-4 | Weight log with trend line (smoothed moving average) | Must |
| NUT-5 | Weekly summary: average intake vs target, streak, top foods, one suggested focus | Must |
| NUT-6 | Micronutrients: fibre, sugar, salt, saturated fat (vitamins/minerals when data exists) | Should |
| NUT-7 | Allergen and diet flags (vegan, glutenfrei, laktosefrei) on foods | Should |
| NUT-8 | "Keine Zahlen" mode that hides calories and shows food-quality feedback instead | Should |
| NUT-9 | Different targets for training and rest days | Could |

### Account, sync and PWA
| ID | Requirement | Priority |
| --- | --- | --- |
| ACC-1 | Account required: email + password (Google OAuth optional, configurable, off by default); each device stays signed in | Must |
| ACC-2 | Sync across devices: changes appear on other signed-in devices within 5 s when online | Must |
| ACC-3 | Installable PWA: manifest, icons, offline app shell; Chrome (Android), desktop browsers, Safari (iOS) | Must |
| ACC-4 | Onboarding in under 2 minutes that sets goals and targets | Must |
| ACC-5 | Export all data as CSV/JSON; delete account and all data | Must |
| ACC-6 | German UI only | Must |
| ACC-7 | Household: the owner (admin) invites family members via invite link/code; each person has a separate private account; nothing is shared | Should |
| ACC-8 | Reminders at chosen times (optional label) + Monday weekly summary via Web Push | Should |
| ACC-9 | Weight import from CSV | Could |
| ACC-10 | Share a read-only report (time-limited link) with a dietitian or coach | Could |

### Garmin and Starfit integration (Android)
Garmin Connect and the Starfit scale app write to Android Health Connect (confirmed working on the owner's phone). Browsers cannot read Health Connect, so a Capacitor Android shell around the same PWA reads it and syncs the data to the server; the laptop sees it from there.

| ID | Requirement | Priority |
| --- | --- | --- |
| INT-1 | Android shell: PWA wrapped with Capacitor + Health Connect access, sideloaded APK; reads new records periodically/in background and syncs them | Should |
| INT-2 | Starfit: weight, body fat (and muscle mass if present) appear in the weight log automatically | Should |
| INT-3 | Garmin: active calories, total calories, steps and workouts per day appear next to food intake | Should |
| INT-4 | Calorie target adjusts by active calories burned; setting: aus / 50 % / 100 % | Should |
| INT-5 | One source per data type (e.g. weight only from Starfit) to avoid double counting | Should |

Garmin writes after each watch sync: steps, active/total calories, heart rate, sleep, weight, body fat, exercise data. Not available: running power, Body Battery, training load, HRV status.

## Key user flows

**Onboarding (< 2 min):** register/sign in → goal (abnehmen, halten, zunehmen, ausgewogener essen) → age, sex, height, weight, activity; optional target weight and pace 0.25–1 kg/week → review targets → reminders + show calories? → install prompt → Today view. A second device skips straight to Today with synced data.

**Log a food (< 10 s known food):** tap + (time defaults to now, editable) → recent list (default) / search / barcode / photo → select (last quantity pre-filled) → confirm; totals update instantly, offline too. Unknown barcode → photograph the nutrition label → Gemini pre-fills a custom food.

**Copy or reuse entries:** Heute → Auswählen → tick entries → Kopieren (pick a date; times kept) or Als Vorlage speichern (name it). "Tag kopieren" copies the whole day. A Vorlage is logged from the add sheet (+ → Zuletzt → Vorlagen, one tap, at the sheet's date and time) and renamed or deleted there via its pencil (ADR-0089).

**Photo logging:** photo → server hook sends to Gemini with structured output → list of foods with grams, nutrition, confidence → user corrects, low-confidence flagged → confirmed items logged at the chosen time; image discarded. Offline: photo queued, analysed on reconnect.

**Weekly review:** Monday push "Deine Woche" → average kcal vs target, macro split, weight trend, streak → one suggested focus.

## Data model (summary — exact schema in docs/architecture.md)

Nutrition stored per 100 g/ml; log entries keep a nutrient snapshot. Entities: users, profiles, targets (versioned by valid_from), foods (source: off, usda, user, ai), servings, meal_templates (Vorlagen), log_entries, weight_entries (source: manual, health_connect, csv), reminders, activity_days, workouts, push_subscriptions, households/invites, share_links.

Nutrients from day one: energy (kcal, kJ), protein, carbohydrates, sugars, fat, saturates, fibre, salt (EU label, Reg. 1169/2011).

## Non-functional requirements

| Area | Requirement |
| --- | --- |
| Privacy | Data only on devices + self-hosted server. External calls: Open Food Facts, Gemini (free tier accepted). Photos never stored. |
| Security | Login required for every API call; per-user access rules on every collection (no cross-account reads); Gemini key server-side only. Network/HTTPS/VPN are handled outside the app. |
| Cost | €0/month. Gemini free-tier rate limits handled gracefully (retry/backoff, clear German error). |
| Performance | First load < 3 s; repeat load < 1 s; search < 300 ms p95; Today view renders from local data instantly. |
| Offline | Logging, viewing, editing offline; sync on reconnect, last-write-wins per record; AI requests queued. |
| Browsers | Last two versions of Chrome (Android, desktop), Firefox, Edge, Safari. |
| Accessibility | WCAG 2.2 AA; respects font scaling; labels on all controls; charts with text alternatives. |
| Localisation | German UI; de-DE number/date formats. |
| Observability | Server logs only; no analytics. |

## Architecture

Local-first PWA (IndexedDB via Dexie) syncing to PocketBase (SQLite, auth, realtime, JS hooks), which also serves the PWA files. One Docker image. Barcode lookups → Open Food Facts, cached locally. Generic foods imported once from USDA with German names. Photos → PocketBase hook → Gemini (Flash model, structured JSON) → discarded.

## Deployment

Details deferred. Plan: multi-stage Dockerfile (node build → alpine runtime with pinned PocketBase, pb_public, pb_migrations, pb_hooks), port 8090, volume `/pb/pb_data`, non-root, health check `/api/health`, secrets via env (`GEMINI_API_KEY`, VAPID keys, optional SMTP, initial admin). GitHub Actions: `ci.yml` (lint, typecheck, tests, image build, e2e), `release.yml` (push image to ghcr.io; deploy step left as a disabled placeholder), `android.yml` (APK on tag `android-v*`).

## Success criteria

Logging ≥ 5 days/week; < 10 s per recent food; photo-to-confirmed entries < 30 s; ≥ 70 % of Gemini items accepted unedited; barcode hit rate ≥ 85 % for German products; sync < 5 s; €0/month.
