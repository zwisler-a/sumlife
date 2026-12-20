# ADR-0084: Declare the camera in the Android shell

- Status: Accepted
- Date: 2026-12-20
- Task: POST-BUILD
- Deciders: owner (bug report), agent

## Context
In the Android app (Capacitor 8.6.2) neither camera path of the web app worked. Capacitor's
`BridgeWebChromeClient` handles both, and both depend on the manifest:
- Barcode scanner (`getUserMedia`): `onPermissionRequest` asks for the runtime permission
  `CAMERA`. The manifest did not declare it, so Android denied it without a prompt and the scanner
  always showed the "camera denied" state.
- "Foto aufnehmen" (`<input type="file" capture>`): Capacitor launches `ACTION_IMAGE_CAPTURE` only
  if `resolveActivity` finds a camera app. With targetSdk 36, package visibility (Android 11+)
  hides camera apps unless the manifest queries that intent, so it fell back to the file picker.

The PWA in Chrome was not affected.

## Decision
Declare `android.permission.CAMERA`, `android.hardware.camera` with `required="false"`, and an
`IMAGE_CAPTURE` intent under `<queries>`. `server/tests/android-camera.test.ts` checks these
manifest entries.

## Alternatives considered
- Capacitor Camera plugin: it adds a dependency and a native code path for something the WebView
  already supports.

## Consequences
- The app asks for camera access the first time the scanner or "Foto aufnehmen" is used.
- With CAMERA declared, Capacitor also asks for it before opening the camera app for photos.
- The fix needs a new APK (`android-v0.1.1`). The released APK is debug-signed, so it has to be
  uninstalled first.
