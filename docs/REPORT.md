# Sumlife build report

Built 2026-12-06 by an unattended multi-agent workflow (17 tasks in 6 waves, 110 agents, ~11 h), followed by one owner-requested change (no meal categories, no water tracking — ADR-0070).

## Outcome

- **All 17 tasks merged** into `main`; none blocked or retried. Per-task details and known gaps: `docs/STATUS.md`.
- **Final review**: 5 lenses (spec coverage, security, sync/offline, UX/German/a11y, build/delivery), 2 rounds, ~45 findings fixed on main. Notable fixes: SSRF protection in recipe import and Web Push endpoints, login rate limits, registration email enumeration, sync cursor and soft-delete edge cases, offline edits of targets/profile, service-worker update flow, sign-out data clearing, WCAG font scaling, German wording (du-form, plurals).
- **Decisions**: 70 ADRs in `docs/adr/` (index: `docs/adr/README.md`).
- **Tests (after the ADR-0070 change)**: shared 316 · server 182 (+3 live Gemini tests skipped, no key) · web 363 · e2e 187 — all passing via `pnpm verify`; `pnpm docker:test` passing.

## What's in the app (by spec area)

| Area | Status |
| --- | --- |
| Logging (LOG-1…10, 12) | Search with typo tolerance, barcode (BarcodeDetector + zxing-wasm), quantities, one timed list per day, recent/frequent, copy selected entries or whole day, quick-add, edit/undo, Gemini photo and text logging (mocked until a key is set), voice → text. LOG-11 (water) retired. |
| Food data (DB-1…6) | Open Food Facts lookup + cache, ~2,000 USDA generic foods with German names, custom foods (label photo prefill), recipes, Vorlagen, recipe import from URL. |
| Nutrition (NUT-1…9) | Mifflin-St Jeor targets, macros, Heute view, weight trend, weekly summary with focus, micronutrients, allergen/diet flags, "Keine Zahlen" mode, training/rest-day targets. |
| Account (ACC-1…10) | Email/password with invite codes (optional Google sign-in, off by default), multi-device sync < 5 s, installable PWA, onboarding, export/delete, German UI, household admin, Web Push reminders at chosen times, CSV weight import, time-limited share links. |
| Health Connect (INT-1…5) | Capacitor Android shell reading weight, body fat, muscle, steps, active/total kcal and workouts; one source per data type; calorie target adjusted by activity (off / 50 % / 100 %). APK builds, **never run on a device**. |
| Delivery | One Docker image (PocketBase + PWA), CI green on GitHub, image pushed to ghcr.io; deploy job intentionally disabled (deployment deferred, ADR-0012). |

## Try it locally

```bash
pnpm install
pnpm dev            # PocketBase on :8090, app on :8091
```
Open http://localhost:8091, register — the first account becomes admin. Details: `README.md`, `docs/operations.md`.

Android APK: `pnpm android:build` → `android/dist/sumlife-debug.apk` (see `docs/operations.md` → Android app, `docs/android.md`).

## Upgrade warning (ADR-0070)

Migration `1797100000_no_meals_no_water` deletes all water entries and every entry's meal assignment. Nothing is deployed yet, so this only matters for local test data — but back up before upgrading any real instance.

## What needs you

The full list (35 items, by task) is `docs/human-verification.md`. Condensed:

1. **Deploy**: run the image on the VPS behind your HTTPS setup, create the superuser, enable PocketBase auto-backups and test one restore (`docs/operations.md`).
2. **Secrets**: add `GEMINI_API_KEY` and VAPID keys (`pnpm vapid`) to the server `.env`; run the live Gemini smoke test and confirm the default model is still current.
3. **Phone (PWA)**: install from Chrome, check offline use, scan ~5 German barcodes, take a meal photo, enable push reminders and check they arrive.
4. **Photo accuracy**: put 10–20 meal photos in `eval/photos/`, run `pnpm eval:photos`, read `eval/report.md` (goal ≥ 70 % items accepted unedited).
5. **Android APK + Health Connect**: install the APK, grant permissions incl. background reads, confirm Garmin and Starfit data arrive; compare Starfit muscle mass.
6. **Family**: invite a member, check accounts are fully separate, try the admin password reset.
7. **Content review**: skim the German generic food names (`server/data/usda-translations.de.tsv`) and the "Keine Zahlen" feedback rules on real days.
8. **Optional**: real Google sign-in, signed Android release via `android.yml`, recipe import from real German sites, share links through your domain, a TalkBack/VoiceOver pass.

## GitHub publish and CI

- Repository: https://github.com/zwisler-a/sumlife (visibility left unchanged — currently public).
- Secret scan before the first push: no secrets in history; `.env` never committed.
- First push: `main` at `f006d6b`, CI **success** (lint, typecheck, unit, image build, e2e against the container, push to ghcr.io; deploy skipped): https://github.com/zwisler-a/sumlife/actions/runs/47662778384
