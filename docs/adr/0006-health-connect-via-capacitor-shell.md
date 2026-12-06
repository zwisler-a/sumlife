# ADR-0006: Read Health Connect through a Capacitor Android shell

- Status: Accepted
- Date: 2026-12-06
- Task: PLAN
- Deciders: owner

## Context
Garmin Connect and the Starfit scale app write to Android Health Connect (confirmed on the owner's phone). Browsers cannot read Health Connect.

## Decision
Wrap the same PWA in a Capacitor Android app with Health Connect access, distributed as a sideloaded APK. It reads new records periodically and syncs them to the server.

## Alternatives considered
- Unofficial Garmin Connect API from the server — broke in March 2026 when Garmin changed login.
- Separate native companion app — second UI codebase.

## Consequences
Android-only for health data; the laptop sees it via sync. An APK must be built and installed manually.
