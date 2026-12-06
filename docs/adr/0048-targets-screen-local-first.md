# ADR-0048: Read and write the targets screen through the local repositories

- Status: Accepted
- Date: 2026-12-06
- Task: INT-OFFLINE-TARGETS
- Deciders: agent

## Context
The targets screen (Einstellungen → Ziele) was written before the sync engine existed and read
`targets`/`profiles` and wrote new target versions and `macro_mode` straight to PocketBase. Offline
it showed a load error and could not save, which breaks the spec's "Logging, viewing, editing
offline". `updateProfile` also wrote around Dexie: a dirty local profile with a newer
`modified_at` later overwrote that server write through LWW, so the saved macro mode could be lost.

## Decision
The screen reads live from Dexie (`useTargets`, `useProfile`) and writes through `repo('targets')`
(`createTargetVersion(repo, …)`) and `repo('profiles')` (`useUpdateProfile`), like every other
settings page; the sync engine pushes. The direct `updateProfile` helper is removed. The history
lists only general (`day_type = 'all'`) versions, the ones the form edits (day-type targets have
their own page). The form follows the stored target/profile until the user edits it, so values
that arrive with the first sync after sign-in still fill it. The macro mode is only written when
it changed and a local profile exists (a save before the first pull still stores the target).
The one-time onboarding save and the onboarding check keep their direct server access (out of
scope; the sync engine pulls those records).

## Alternatives considered
- Keep direct PocketBase calls with a Dexie fallback — two write paths and the LWW race stay.
- Show a spinner until the first pull completes — the page would never open offline on a device
  that has not synced yet in this session.

## Consequences
The targets screen works offline and saves are queued in the outbox like other edits. Server-side
checks in e2e tests now poll until the push lands. Onboarding remains online-only.
