# Needs a human

Things agents could not verify without a person or physical device. Format: `- [ ] <task id>: <what to check> — <how>`

- [ ] T06/T07: Barcode scanning with the real Android phone camera — install the PWA, scan 5 German products.
- [ ] T14: Install the APK, grant Health Connect permissions, confirm Garmin and Starfit data arrive.
- [ ] T05/T11: Add `GEMINI_API_KEY` to `.env` (no key existed during the build), put meal photos in `eval/photos/`, run `pnpm eval:photos`, review `eval/report.md` and tune prompts if needed.
- [ ] T05: With the key in `.env`, run the live smoke test (`pnpm --filter @sumlife/server test gemini.live`) and check the default model `gemini-2.5-flash` is still current (override with `GEMINI_MODEL`); try one real nutrition-label photo via `/api/sumlife/ai/label`.
- [ ] T01: Install the PWA on the real Android phone (Chrome → "App installieren") and on an iPhone (Safari → "Zum Home-Bildschirm"); open it in flight mode — the app shell must load.
- [ ] T06: Scanner on an iPhone (Safari uses the zxing-wasm path) and the torch toggle on the Android phone — + → Barcode, scan a product in dim light with "Licht einschalten"; deny the camera once and check the German hint and manual entry.
- [ ] T01: Pull and start the published image on the VPS (`docker-compose.example.yml`), create the superuser, check `/api/health` and that data survives a container restart (volume `/pb/pb_data`).
- [ ] T02: Onboarding step "Sumlife installieren" on Android Chrome — the "App installieren" button must open the native install dialog (not testable headless); on iPhone the Safari hint must show.
- [ ] T04: Review the German names of the generic foods (`server/data/usda-translations.de.tsv`, 1,961 lines) and fix awkward translations — edit the TSV, run `node server/scripts/import-usda.mjs`, add a migration that calls `seedGenericFoods()` again.
- [ ] T04: Live Open Food Facts check (tests use recorded fixtures) — on the running server, scan/look up 3 German products via `GET /api/sumlife/off/barcode/<code>` and try `/off/search?q=haferdrink`.
- [ ] T10: Backups on the VPS — enable auto backups in the PocketBase dashboard (Settings → Backups, see `docs/operations.md`), create one manually, download it, and restore it once on a test container; then export your data in the app (Einstellungen → Konto & Daten) and open the CSV ZIP in a spreadsheet app.
- [ ] T11: Photo logging on the real phone — + → Foto → "Foto aufnehmen" opens the rear camera; log a real meal, check the review (names, grams, low-confidence highlight) and the entries in Heute; photograph a nutrition label (also via an unknown barcode); turn on flight mode, take a photo, turn it off and check the "Analyse fertig" badge (needs `GEMINI_API_KEY`).
- [ ] T12: Review the "Keine Zahlen" food-quality rules with real days — switch on Einstellungen → Ernährung → Keine Zahlen and check that the Heute/Fortschritt feedback feels right (vegetable keyword list and thresholds in `packages/shared/src/quality.ts`, `QUALITY_RULES`); set "vegan"/an allergen and scan a real OFF product with that allergen to see the warning.
