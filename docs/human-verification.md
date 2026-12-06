# Needs a human

Things agents could not verify without a person or physical device. Format: `- [ ] <task id>: <what to check> — <how>`

- [ ] T06/T07: Barcode scanning with the real Android phone camera — install the PWA, scan 5 German products.
- [ ] T14: Install the APK, grant Health Connect permissions, confirm Garmin and Starfit data arrive.
- [ ] T05/T11: Add `GEMINI_API_KEY` to `.env` (no key existed during the build), put meal photos in `eval/photos/`, run `pnpm eval:photos`, review `eval/report.md` and tune prompts if needed.
- [ ] T01: Install the PWA on the real Android phone (Chrome → "App installieren") and on an iPhone (Safari → "Zum Home-Bildschirm"); open it in flight mode — the app shell must load.
- [ ] T01: Pull and start the published image on the VPS (`docker-compose.example.yml`), create the superuser, check `/api/health` and that data survives a container restart (volume `/pb/pb_data`).
- [ ] T04: Review the German names of the generic foods (`server/data/usda-translations.de.tsv`, 1,961 lines) and fix awkward translations — edit the TSV, run `node server/scripts/import-usda.mjs`, add a migration that calls `seedGenericFoods()` again.
- [ ] T04: Live Open Food Facts check (tests use recorded fixtures) — on the running server, scan/look up 3 German products via `GET /api/sumlife/off/barcode/<code>` and try `/off/search?q=haferdrink`.
