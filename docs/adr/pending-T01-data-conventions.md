# ADR-NNNN: Store calendar dates as text and synced instants as epoch milliseconds

- Status: Accepted
- Date: 2026-12-06
- Task: T01
- Deciders: agent

## Context
The architecture lists fields such as `targets.valid_from (date)`, `log_entries.date`, `logged_at`,
`measured_at` and `workouts.start/end` without fixing their storage type. PocketBase `date` fields
store UTC datetimes, so a local calendar day ("2026-12-06" in Berlin) can shift when converted. The
sync engine compares and sorts records in Dexie, where plain numbers/strings are simplest. PocketBase
number fields also return `0` (never `null`) when unset.

## Decision
- Calendar dates (`date`, `valid_from`, `from_date`, `to_date`) are **text** fields with pattern
  `^\d{4}-\d{2}-\d{2}$` (user's local calendar date).
- Instants in **synced** collections (`logged_at`, `measured_at`, `start`, `end`, like
  `modified_at`) are **number** fields holding epoch milliseconds.
- Instants in **server-only** collections (`invites.expires_at`, `share_links.expires_at`) are
  PocketBase `date` fields (only hooks compare them).
- Optional numeric values use `0` for "not set" (`birth_year`, `height_cm`, `body_fat_pct`,
  `muscle_mass_kg`, `distance_m`, …); JSON fields use `null`. The zod schemas in
  `packages/shared/src/schemas.ts` mirror exactly what PocketBase returns.

## Alternatives considered
- PocketBase `date` fields everywhere — time-zone drift for calendar days; string parsing in Dexie.
- ISO strings for instants — larger, slower comparisons, no benefit offline.

## Consequences
Date math is plain string/number arithmetic (`packages/shared/src/dates.ts`). Later tasks must not
store calendar days as datetimes. UI code must treat `0` as "no value" for optional numbers.
