# Needs a human

Things agents could not verify without a person or physical device. Format: `- [ ] <task id>: <what to check> — <how>`

## Final checklist for the owner (T17)

Everything below was built and tested with mocks, fakes and headless Chromium. Work through this
list once, in this order; the detailed per-task items further down say exactly how.

**1. Server**
- [ ] T17: Deploy the image on the VPS behind HTTPS (`docs/operations.md` → Deploy with Docker), create the superuser, enable auto backups, check `/api/health`; restart the container and confirm data survives.
- [ ] T17: Add the real secrets to `.env` on the server — `GEMINI_API_KEY` and the VAPID keys (`pnpm vapid`) — and restart. Signed in, `GET /api/sumlife/ping` must show `"gemini_mock": false`.

**2. PWA install (Android phone)**
- [ ] T17: Chrome on Android → open the server URL → register (first account = admin) → onboarding step "Sumlife installieren" → "App installieren" opens the native dialog; the app starts standalone from the home screen icon (green theme colour, no browser bar).
- [ ] T17: Flight mode → open the installed app → Heute shows your entries; log a food from "Zuletzt"; flight mode off → the header indicator returns to "Synchronisiert" and the entry appears on the laptop within ~5 s.
- [ ] T17: iPhone (if used): Safari → "Zum Home-Bildschirm", same offline check.

**3. Phone camera**
- [ ] T17: + → Barcode: scan 5 German products from the kitchen (expect ≥ 4 hits); an unknown one offers "Etikett fotografieren"; deny the camera once and check the German hint and the manual number entry.
- [ ] T17: + → Foto → "Foto aufnehmen" uses the rear camera; the photo is analysed (needs the Gemini key).

**4. Real Gemini accuracy**
- [ ] T17: Put 10–20 typical food photos in `eval/photos/`, run `pnpm eval:photos`, read `eval/report.md` (goal: ≥ 70 % of items accepted unedited, spec success metric); log 3 real plates by photo and 3 by text/voice and correct what is wrong; photograph one nutrition label.

**5. Health Connect (Android app)**
- [ ] T17: Install the APK (`docs/operations.md` → Android app), enter the server URL, sign in; Einstellungen → Health Connect → grant all permissions incl. background; choose Starfit for weight and Garmin Connect for activity; after a weigh-in and a walk the values appear in Fortschritt and on the laptop. Leave the app closed for 1–2 h and check that new values still arrive.

**6. Accessibility spot check**
- [ ] T17: Automated axe checks found no serious/critical issues; do one manual pass with TalkBack (Android) or VoiceOver: log a food via search, edit it, read the weekly summary. Set the system font size to the largest step and check that Heute and the add sheet stay usable.

**7. Household**
- [ ] T17: Invite a family member (Einstellungen → Haushalt), let them register on their phone, check that neither sees the other's diary; try "Passwort zurücksetzen" once.

## Details by task

- [ ] T06/T07: Barcode scanning with the real Android phone camera — install the PWA, scan 5 German products.
- [ ] T14: Install the APK, grant Health Connect permissions, confirm Garmin and Starfit data arrive.
- [ ] T05/T11: Add `GEMINI_API_KEY` to `.env` (no key existed during the build), put food photos in `eval/photos/`, run `pnpm eval:photos`, review `eval/report.md` and tune prompts if needed.
- [ ] T05: With the key in `.env`, run the live smoke test (`pnpm --filter @sumlife/server test gemini.live`) and check the default model `gemini-3.6-flash` is still current (ADR-0071) (override with `GEMINI_MODEL`); try one real nutrition-label photo via `/api/sumlife/ai/label`.
- [ ] T01: Install the PWA on the real Android phone (Chrome → "App installieren") and on an iPhone (Safari → "Zum Home-Bildschirm"); open it in flight mode — the app shell must load.
- [ ] T06: Scanner on an iPhone (Safari uses the zxing-wasm path) and the torch toggle on the Android phone — + → Barcode, scan a product in dim light with "Licht einschalten"; deny the camera once and check the German hint and manual entry.
- [ ] T01: Pull and start the published image on the VPS (`docker-compose.example.yml`), create the superuser, check `/api/health` and that data survives a container restart (volume `/pb/pb_data`).
- [ ] T02: Onboarding step "Sumlife installieren" on Android Chrome — the "App installieren" button must open the native install dialog (not testable headless); on iPhone the Safari hint must show.
- [ ] T04: Review the German names of the generic foods (`server/data/usda-translations.de.tsv`, 1,961 lines) and fix awkward translations — edit the TSV, run `node server/scripts/import-usda.mjs`, add a migration that calls `seedGenericFoods()` again.
- [ ] T04: Live Open Food Facts check (tests use recorded fixtures) — on the running server, scan/look up 3 German products via `GET /api/sumlife/off/barcode/<code>` and try `/off/search?q=haferdrink`.
- [ ] T10: Backups on the VPS — enable auto backups in the PocketBase dashboard (Settings → Backups, see `docs/operations.md`), create one manually, download it, and restore it once on a test container; then export your data in the app (Einstellungen → Konto & Daten) and open the CSV ZIP in a spreadsheet app.
- [ ] T11: Photo logging on the real phone — + → Foto → "Foto aufnehmen" opens the rear camera; log a real plate of food, check the review (names, grams, low-confidence highlight) and the entries in Heute; photograph a nutrition label (also via an unknown barcode); turn on flight mode, take a photo, turn it off and check the "Analyse fertig" badge (needs `GEMINI_API_KEY`).
- [ ] T12: Review the "Keine Zahlen" food-quality rules with real days — switch on Einstellungen → Ernährung → Keine Zahlen and check that the Heute/Fortschritt feedback feels right (vegetable/fruit classification and portions by amount, 100 g each, a third for mixed dishes, in `packages/shared/src/quality.ts`, `QUALITY_RULES`; ADR pending-veg-portions); set "vegan"/an allergen and scan a real OFF product with that allergen to see the warning.
- [ ] T14: No emulator AVD existed during the build, so the APK was never run. Install `android/dist/sumlife-debug.apk` (`pnpm android:build`) on the phone: setup page → server address → login works, the app loads the PWA from the server and opens offline after one online start (HTTPS needed for the offline cache).
- [ ] T14: Health Connect on the phone — Einstellungen → Health Connect → "Berechtigungen erteilen" (allow "im Hintergrund lesen" too); choose Gewicht = Health Connect / App = Starfit, Aktivität = Health Connect / App = Garmin Connect; check that weight (with body fat) appears in Fortschritt → Gewicht, and that `activity_days`/`workouts` match Garmin's daily steps/calories (PocketBase dashboard). Close the app for 1–2 h and confirm new values still arrive (background worker).
- [ ] T14: Starfit "muscle mass" — compare the Sumlife value (lean body mass − bone mass from Health Connect) with the value the Starfit app shows; adjust `HealthMapper.kt` + `healthConnect.ts` if Starfit writes something else.
- [ ] T14: Set the release keystore secrets (`ANDROID_KEYSTORE_BASE64`, …, see `docs/android.md`) and push a tag `android-v0.1.0` to check `android.yml` publishes a signed APK.
- [ ] T13: Real Web Push delivery — run `pnpm vapid`, put the keys into `.env`, restart; on the Android phone (installed PWA) and on an iPhone (added to the home screen, iOS 16.4+) open Einstellungen → Erinnerungen → "Mitteilungen aktivieren" → "Testmitteilung senden" (must arrive); tapping it must open the Erinnerungen page. Add a reminder two minutes ahead (optionally with a label) and wait for it; on a Monday check "Deine Woche" arrives at 08:00 and opens Fortschritt.
- [ ] Pushy: set `PUSHY_URL=http://pushy:3000` (shared Docker network with Pushy), restart; in Einstellungen → Erinnerungen → Pushy switch "Über Pushy senden" on, subscribe the Pushy Android app to the shown topic, "Testmitteilung über Pushy senden" must arrive (alarm/check icon, green). Add a reminder two minutes ahead and wait for it; with an https Application URL tapping it opens Sumlife.
- [ ] INT-SIGNOUT-PUSH: With push enabled on a phone, sign out in Einstellungen and send a test push from another device of the same account — the signed-out phone must receive nothing; Erinnerungen must show push as off after signing in again.
- [ ] T16: Voice logging on the real phone — + → Text → "Spracheingabe starten" in Chrome (Android) and Safari (iPhone): allow the microphone, say "zwei Eier und eine Scheibe Roggenbrot", check the text field, analyse and log (entries get input method "voice"). Headless tests used a scripted fake speech API.
- [x] ~~T16: Recipe import from 2–3 real German recipe sites~~ — obsolete: recipes and the recipe import were removed (ADR-0086).
- [ ] T16: Export a real CSV from the scale app (or a spreadsheet) and import it via Fortschritt → Gewicht → "CSV importieren"; re-import the same file and check nothing is duplicated.
- [ ] T16: Share link through the real domain/VPN setup — Einstellungen → Bericht teilen → link, open it on another device without login; check the URL uses the public host (behind a reverse proxy set the app URL in PocketBase settings if it does not) and decide whether the share page should be reachable from outside your network (ADR-0010).
- [ ] ACC-1: Real Google sign-in (optional) — create a Google OAuth client (`docs/operations.md`, "Google sign-in"), set `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, restart; on the phone sign in with "Mit Google anmelden" as an existing user (email must match), and register a second person with an invite code + "Mit Google registrieren" (also inside the installed PWA and the Android app, where the popup must open and close). Tests used a local mock provider.
- [ ] OIDC: Real Authelia sign-in — create the `sumlife` client (`docs/operations.md`, "Single sign-on with OIDC"), set the `OIDC_*` variables with `OIDC_AUTO_JOIN=true` and `PASSWORD_LOGIN=false`, restart. In a desktop browser and the installed PWA: the login page shows only "Mit Authelia anmelden"; the owner's existing account is linked by email (same data afterwards); a second LLDAP user in group `sumlife` lands in the owner's household as member; a user outside the group is stopped by Authelia. **Android app:** the SDK opens the provider in a popup; in the Capacitor WebView this is expected to hand the Authelia page to the system browser, and the app only finishes the sign-in if its realtime connection survives while the browser is in front (same IP for app and browser required by PocketBase). Check that sign-in completes in the app; if it does not, the Android shell needs a custom `urlCallback`/Custom Tab flow (not built; the Google sign-in has the same untested path).
- [ ] MCP (ADR-0087): On the deployed instance create a "Lesen und schreiben" token (Einstellungen → KI-Zugang (MCP)), add it to Hermes Agent (`mcp_servers.sumlife` with `url: https://<host>/api/sumlife/mcp` and the `Authorization: Bearer …` header, see `docs/operations.md`), restart Hermes and ask it for today's calories, then to log "ein Apfel um 10 Uhr" — the entry must appear on the phone. Check the reverse proxy passes `/api/sumlife/mcp` and that "zuletzt benutzt" updates. Tests used the MCP Inspector CLI and the TypeScript SDK against a local PocketBase.
- [ ] Mealie (ADR-0088): set `MEALIE_URL=http://mealie:9000` (Sumlife on the Docker network `proxy`), `MEALIE_API_TOKEN` (Mealie → Benutzerprofil → API-Tokens) and `MEALIE_PUBLIC_URL=https://mealie.home.zwisler.dev`, restart. On the phone: „Rezepte“ in the bottom nav (ADR-0089) lists the recipes with pictures; open one, check the portions from „2 Portionen“, the „geschätzt (KI)“ values look plausible for the ingredients (first open takes a few seconds), log 1 portion and see it on Heute; „In Mealie öffnen“ opens the recipe after Authelia. Also + → Suche → „Rezept aus Mealie eintragen“. Tests used a mock Mealie; one live list/detail call and one live Hermes estimate were made from the dev container.
- [ ] Rezepte page / Vorlagen in the add sheet (ADR-0089): on the Pixel, the bottom nav shows „Rezepte“ (Mealie list only); + → Zuletzt shows the Vorlagen, one tap logs one, the pencil renames/deletes (with „Rückgängig“); Einstellungen → „Eigene Lebensmittel“ lists, creates and edits own foods; an old `/vorlagen` bookmark opens Rezepte.
