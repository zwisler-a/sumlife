# ADR-NNNN: Android shell loads the remote server; Health Connect import via own Kotlin plugin

- Status: Accepted
- Date: 2026-12-06
- Task: T14
- Deciders: agent

## Context
ADR-0006 decided on a Capacitor shell that reads Health Connect. T14 had to settle how the shell
loads the app, which plugin reads Health Connect, how data reaches the server when the WebView is
not running, and how duplicates and INT-5 (one source per data type) are handled.

## Decision
- **Shell**: Capacitor 8.6.2 project in `android/` (native project at `android/` itself,
  `capacitor.config.json` → `android.path: "."`), app id `app.sumlife`, name "Sumlife", German
  locale only. The bundled `android/www` is just a setup page that asks for the server address
  (checked via `GET /api/health`) on first start; `MainActivity` then starts Capacitor with
  `server.url` = that address. The WebView loads the PWA from the same server, so the web app,
  its service worker offline cache and updates are shared with the browser version. "Server
  wechseln" in the Health Connect settings resets it. Cleartext HTTP is allowed because the
  address is chosen at runtime (ADR-0010: TLS is the owner's setup); offline caching needs HTTPS.
- **Plugin**: no maintained Capacitor plugin covers background reads (WorkManager) plus all needed
  types (lean/bone mass, exercise sessions, per-app aggregates), so Sumlife ships its own small
  Kotlin plugins `SumlifeHealth` and `SumlifeShell` on `androidx.health.connect:connect-client`
  1.1.0. The web app calls them through `window.Capacitor.nativePromise` (no `@capacitor/core` in
  the web bundle); outside the shell all Health Connect UI is hidden.
- **Two write paths, one result**: on app open/resume the WebView calls `read()`, maps the raw
  payload with `mapHealthPayload` (`@sumlife/shared`) and writes through the sync repositories
  (offline-capable, like any local change), then `commit()`. Every ~1 h a WorkManager job
  (network required, needs Health Connect's background-read permission) reads, maps with the
  Kotlin twin `HealthMapper` and writes straight to the PocketBase REST API with the token the
  WebView handed over via `configure()` (refreshed with `auth-refresh` each run).
- **Dedupe**: record ids are derived from `(owner, collection, external_id)` (FNV-1a 64, two
  seeds → 15 base-36 chars), so both paths address the same PocketBase record. `external_id` =
  `hc:<Health Connect record id>` for weights/workouts and `hc:day:<YYYY-MM-DD>` for daily
  activity. Existing record with equal values → skip; changed → update with a newer
  `modified_at` (LWW); soft-deleted by the user → never resurrected.
- **Mapping**: one weight entry per `WeightRecord`; body fat and lean body mass from the same app
  within ±10 min are merged in; `muscle_mass_kg` = lean mass − bone mass when both exist, else
  lean mass (Health Connect has no muscle-mass type). Daily steps/active/total kcal come from
  Health Connect's per-day aggregation in the device time zone. Workouts get the session's active
  calories and distance (extra `READ_DISTANCE` permission) and a coarse type key
  (`running`, `cycling`, …, `other`).
- **INT-5**: `profiles.sources` gains optional `weight_app` / `activity_app` (Health Connect
  package name; JSON field, no migration). A type is imported only when its source is
  `health_connect`; with an app set, only that app's records/aggregates count (e.g. weight only
  from the Starfit app even if Garmin writes weight too). After the first permission grant,
  unset types switch to Health Connect automatically.
- **Read window**: first sync reads 30 days; later syncs re-read from midnight of the day before
  the last read (late watch syncs, edited values), relying on dedupe.
- **Build**: `pnpm android:build` (Gradle wrapper 8.14.3, AGP 8.13, Kotlin 2.3.20, JDK 21 from
  Android Studio) → `android/dist/sumlife-debug.apk`. `android.yml` builds on tag `android-v*`,
  runs the TS and JVM tests and attaches the APK to a GitHub Release; release-signed when the
  keystore secrets exist, otherwise debug-signed. The mapping is tested in TypeScript and Kotlin
  against the same vectors (`packages/shared/src/__fixtures__/health-connect-vectors.json`).

## Alternatives considered
- `capacitor-health-connect` / `@capgo/capacitor-health` — no background reads, missing types or
  per-app filtering; we would still need native code for WorkManager.
- Bundle the PWA into the APK — a second copy of the app to update; separate offline cache and
  origin; login would not be shared with the server-served PWA.
- Only foreground import — data would arrive only when the app is opened (INT-1 asks for
  background reads).
- Native code posts raw data, server maps — would need a new route and server-side mapping;
  the client already has the repositories and the LWW contract.
- Health Connect change tokens — per-type tokens do not fit daily aggregates; time windows plus
  idempotent upserts are simpler and robust against missed runs.

## Consequences
- The mapping exists twice (TS + Kotlin); the shared vectors keep them in sync.
- The background worker stores a PocketBase token in app-private SharedPreferences; sign-out
  (or an empty session) clears it. A revoked session stops background imports until the app is
  opened again.
- Release builds created without the keystore secrets are debug-signed with the CI runner's
  key, so they cannot update an APK built elsewhere (uninstall first). Set the secrets for
  stable updates.
- Not verified on a device (no emulator AVD during the build): see `docs/human-verification.md`.
