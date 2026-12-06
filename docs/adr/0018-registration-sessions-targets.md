# ADR-0018: Registration via invite route, local-first sessions and target math conventions

- Status: Accepted
- Date: 2026-12-06
- Task: T02
- Deciders: agent

## Context
T02 adds registration, sessions, onboarding and target math. Several details are not fixed by the
spec or architecture: what "first user" means under concurrency, how a member joins a household,
how long a session lives in a local-first PWA, which Mifflin-St Jeor constant applies to "divers",
where the optional target weight from the onboarding flow is stored, how targets are rounded, and
how the e2e suite can test "first user becomes admin" while other specs create users in parallel.

## Decision
- **Registration** (`POST /api/sumlife/register`) runs in one DB transaction: if `users` is empty
  the caller becomes `admin` of a new household ("Haushalt von <Name>"); otherwise a valid invite
  (exists, `used_by` empty, `expires_at` in the future) is required, the user becomes `member` of
  the inviter's household and the invite is marked used. Emails are lower-cased; codes are
  10 characters from an unambiguous alphabet, matched case-insensitively with spaces/dashes
  ignored. Errors are German with per-field codes (`required`, `invalid`, `used`, `expired`,
  `taken`, `too_short`, `too_long`). Users are created `verified` (no mail server).
- **Invites** (`POST /api/sumlife/invites`, admins only) are valid 7 days; the link is
  `<origin>/registrieren?code=…` (Origin header → `appURL` setting → request host).
  New route `GET /api/sumlife/household` returns the caller's household members and, for admins,
  their open invites (users can only read their own `users` record through the API).
- **Sessions**: user auth tokens last 30 days (migration) and are refreshed on every app start
  when online. The client treats a stored session as signed in even if it cannot reach the server
  (offline) and clears it only when the server rejects the token (401/403/404). The onboarding
  state is cached per user in localStorage (`sumlife.onboarded.<id>`); without cache the guard
  asks the server and, on network errors, shows the app instead of locking the user out.
- **Target math** (`packages/shared/src/targets.ts`): "divers" uses the mean of the male (+5) and
  female (−161) constants (−78); kcal targets are rounded to 10 kcal before the safety floor is
  applied; pace is clamped to 0.25–1 kg/week; fibre default 30 g/day (DGE). Macro grams are whole
  numbers. Percent mode requires exactly 100 %; converting grams → percent lets carbs absorb the
  rounding so the total is 100. Valid kcal input range in settings: 800–6000.
- **Profile field** `target_weight_kg` (number, 0 = not set) added by migration and to the zod
  schema with default 0 (backward compatible).
- **Onboarding writes**: first `targets` version (valid from today), a manual `weight_entries`
  record with the entered weight, three default reminders (08:00, 12:30, 18:30) if enabled, and the
  profile with `onboarded = true` last. Until T03's repositories exist, T02 writes directly to
  PocketBase with client-generated ids (`features/onboarding/profileApi.ts`,
  `features/settings/targetsApi.ts` are the only places to switch).
- **e2e**: the "first user becomes admin" test starts its own empty PocketBase on
  `SUMLIFE_PORT_BASE + 7` (skipped when the suite runs against an external container). Existing
  T01 specs that open app pages now sign in first (`signIn()` fixture seeds the session in
  localStorage); their assertions are unchanged.

## Alternatives considered
- "First user" = "no admin exists" — survives admin deletion but makes concurrent tests and
  semantics murkier; the transaction on an empty table is simpler.
- Strict token expiry checks on the client — would sign users out while offline for a week.
- Storing the target weight only locally — lost on a second device.

## Consequences
T03 should replace the direct PocketBase writes with repositories and may react to
`pb.authStore.onChange` (empty store) to clear the local DB on sign-out. T10 builds member
removal/password reset on the household route. Other e2e specs should use `createOnboardedUser()`
+ `signIn()` to reach app pages.
