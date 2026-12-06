# Sumlife für Android (T14)

The Android app is a Capacitor shell around the same PWA the server delivers, plus Health
Connect access (ADR-0006 and the T14 ADR). Code: `android/`.

## Build locally

Requirements: Android Studio (its JDK 21 is used automatically), Android SDK with platform 36.

```sh
pnpm install
pnpm android:build      # → android/dist/sumlife-debug.apk (debug-signed)
pnpm android:test       # Kotlin unit tests (mapping, dedupe, upload, server address)
```

`JAVA_HOME` / `ANDROID_HOME` from the environment win over the Android Studio defaults
(`android/scripts/gradle.mjs`). To open the project in Android Studio, run
`pnpm --filter @sumlife/android sync` first (it generates `capacitor.settings.gradle`) and open
the `android/` folder.

Release signing: set `SUMLIFE_KEYSTORE_FILE`, `SUMLIFE_KEYSTORE_PASSWORD`, `SUMLIFE_KEY_ALIAS`,
`SUMLIFE_KEY_PASSWORD`; `pnpm android:build` then produces `android/dist/sumlife-release.apk`.

## Release via GitHub

Push a tag `android-v1.0.0` → `.github/workflows/android.yml` builds the APK and attaches it to
a GitHub Release as `sumlife-<version>.apk` (e.g. `sumlife-1.0.0.apk`). Add the secrets
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`,
`ANDROID_KEY_PASSWORD` so every release is signed with the same key. Without them the APK is
debug-signed with a throwaway key and cannot update a previous install; it is then attached as
`sumlife-<version>-debug.apk` and the release notes say so (ADR-0062,
`android/scripts/release-asset.mjs`).

Create a keystore once:

```sh
keytool -genkeypair -v -keystore sumlife-release.jks -alias sumlife -keyalg RSA -keysize 4096 -validity 10000
base64 -i sumlife-release.jks | pbcopy   # → ANDROID_KEYSTORE_BASE64
```

## Install and first start

1. Download the APK on the phone, allow "Installation aus unbekannten Quellen".
2. Start Sumlife, enter the server address (e.g. `https://sumlife.example.de`). The app checks
   `/api/health` and then loads Sumlife from that server. Log in as usual.
3. Einstellungen → **Health Connect** (only visible in the app): "Berechtigungen erteilen"
   (including background access), choose the source per data type (Gewicht / Aktivität,
   optionally one app such as the Starfit app or Garmin Connect).
4. Data is imported when the app opens or returns to the foreground, and about hourly in the
   background (WorkManager, needs network and Health Connect's background permission).

"Server wechseln" on the same page resets the address (the app restarts on the setup page).

## How it works

- `MainActivity` starts Capacitor with `server.url` = the stored address; the bundled
  `android/www/index.html` is only the setup page.
- `SumlifeHealthPlugin` (Kotlin) exposes `getStatus`, `requestHealthPermissions`,
  `openHealthConnect`, `configure`, `read`, `commit`, `listOrigins`, `syncInBackground` — the
  TypeScript contract is `apps/web/src/features/health-connect/bridge.ts`.
- Foreground: the web app maps the raw payload (`mapHealthPayload` in `@sumlife/shared`) and
  writes through the sync repositories. Background: `HealthSyncWorker` maps with the Kotlin
  `HealthMapper` and upserts via the PocketBase REST API. Both use deterministic record ids, so
  nothing is imported twice; entries deleted in Sumlife stay deleted.
- Mapping rules and test vectors: `packages/shared/src/healthConnect.ts`,
  `packages/shared/src/__fixtures__/health-connect-vectors.json`.
