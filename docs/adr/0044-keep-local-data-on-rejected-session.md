# ADR-0044: Keep the local database when the server rejects the session token

- Status: Accepted
- Date: 2026-12-06
- Task: INT-SIGNOUT
- Deciders: agent

## Context
On every app start the route guard refreshes the PocketBase token. A 401/403/404 cleared the auth
store, and the data `SessionManager` treated every empty auth store as a sign-out: it deleted
`sumlife-<uid>` with all dirty records and the AI queue. Tokens are rejected in normal use: a
password change ends all sessions, the admin password reset ends the member's sessions, and tokens
expire after 30 days without use. A phone that logged meals offline lost them for good on its next
online start after the password was changed on another device.

## Decision
An empty auth store only closes the data session; the local database stays. When the token refresh
is rejected, the auth store is cleared and the login page says the session expired and that
unsynced entries stay on the device. Local databases are deleted only:
- by an explicit sign-out (`logout()` → `signOut()` → `SessionManager.purge()`), which deletes all
  `sumlife-*` databases. Settings asks first ("Trotzdem abmelden?") when
  `SessionManager.unsyncedCount()` (dirty records plus unfinished AI queue items) is above 0;
  deleting the account also counts as an explicit sign-out;
- when a different user signs in on the device: every other user's `sumlife-*` database is deleted
  before the new user's database opens (one person's data never stays readable for another).

Signing in again as the same user reopens the kept database and the sync engine pushes the dirty
records with the new token.

## Alternatives considered
- Keep the user inside the app with the rejected token and show a banner — pushes keep failing,
  realtime and AI calls fail, and the stale token stays in localStorage; a clear "sign in again"
  step is simpler and the data is safe either way.
- Ask before deleting another user's data on sign-in — the device then holds two people's data
  for an open-ended time. The spec treats each device as personal; a different account signing in
  is rare and is the point where the previous owner's data must go.
- Also delete nothing on explicit sign-out — a shared or sold device would keep the previous
  user's food diary readable in IndexedDB.

## Consequences
- Data from a rejected session stays in IndexedDB until the same user signs in again, someone
  signs out explicitly, or a different user signs in. If a *different* user signs in first, the
  unsynced entries are lost; the login notice asks to sign in with the same account.
- The cleanup of leftover databases (e.g. a sign-out interrupted by closing the tab) now runs on
  explicit sign-out and on sign-in of another user instead of whenever nobody is signed in.
- `logout()` is now async (it awaits the database deletion).
