# ADR-0062: Name the Android release asset by version and mark debug-signed builds

- Status: Accepted
- Date: 2026-12-06
- Task: INT-APK-ASSET (integrator fix pass, docs accuracy for the Android release asset)
- Deciders: agent

## Context
`android.yml` renamed whatever `pnpm android:build` produced to `sumlife-<version>.apk`. Without
the keystore secrets that file is debug-signed with a throwaway key, but neither the file name nor
the release body said so. Android refuses to replace a debug-signed install with a release-signed
APK (and vice versa), so users only found out when an update failed. `docs/operations.md` also
named the asset `sumlife-release.apk`, which the workflow never attached.

## Decision
- A small script, `android/scripts/release-asset.mjs`, runs after the build. It detects the
  signing from the build output (`sumlife-release.apk` or `sumlife-debug.apk`) and renames it to
  `sumlife-<version>.apk` (release-signed) or `sumlife-<version>-debug.apk` (debug-signed).
- It writes the release body to a file; for debug builds the body carries a German warning that a
  later release-signed APK cannot replace it (uninstall first, data re-syncs from the server).
  The release step uses `body_path` and attaches exactly that asset.
- The script fails when the build output is missing or ambiguous, or the version contains
  characters outside `[0-9A-Za-z.+-]`.
- `docs/operations.md` and `docs/android.md` name both asset forms.
- `server/tests/android-release-asset.test.ts` runs the script on fake build outputs and checks
  the workflow wiring and the docs.

## Alternatives considered
- **Fail the release without keystore secrets.** Rejected: debug releases are useful for a
  single-user install and the existing docs promise them.
- **Inline shell with `${{ }}` conditionals in android.yml.** Rejected: not testable without
  running Actions; the script is.
- **Only a note in the release body.** Rejected: the file name travels on its own (download
  folders, cloud drives), the body does not.

## Consequences
- Users can tell a debug build apart before installing it.
- Switching from debug to release releases still needs one uninstall; the docs say so.
