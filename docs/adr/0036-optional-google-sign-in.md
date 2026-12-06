# ADR-0036: Optional Google sign-in, configured by environment variables, with invite rules

- Status: Accepted
- Date: 2026-12-06
- Task: INT-ACC1
- Deciders: agent

## Context
ACC-1 asks for email + password accounts with Google OAuth "optional, configurable, off by
default" (ADR-0007). Until now OAuth2 was only switched off in the T02 migration. Switching it on in
the PocketBase dashboard would have let PocketBase create users itself: no household, no role and
no invite check, because the registration rules live in `/api/sumlife/register`.

## Decision
- **Configuration:** Google sign-in is on only when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`
  are set. The environment is the single source of truth: an `onCollectionUpdate` hook writes the
  OAuth2 options (enabled + Google provider, or off with no providers) into every save of the
  `users` collection, and the server saves the collection on every start (`onBootstrap`). Turning
  it on in the dashboard without the variables has no effect. `GOOGLE_AUTH_URL`,
  `GOOGLE_TOKEN_URL` and `GOOGLE_USERINFO_URL` override Google's endpoints for tests with a mock
  provider.
- **Rules for new accounts:** an `onRecordAuthWithOAuth2Request` hook creates unknown Google
  accounts with the same `registerUser()` as the register route (first user → admin of a new
  household; later users need a valid, unexpired, unused invite sent as `createData.invite_code`;
  same German per-field errors) and hands the record to PocketBase, which then only links the
  Google identity. PocketBase never creates users on its own. Google accounts get a random
  password; an existing account with the same email is linked, not duplicated.
- **UI:** the login and registration pages ask `GET /api/collections/users/auth-methods` and show
  "Mit Google anmelden" / "Mit Google registrieren" only when Google is offered (popup flow of the
  PocketBase SDK). The registration page sends the entered invite code and name.

## Alternatives considered
- Leave it off and document "not supported" — ACC-1 says configurable.
- Configure it in the dashboard only — bypassed the invite and household rules and is not
  reproducible from `.env`.
- Let PocketBase create the user and fix household/role in `onRecordCreate` — the invite check
  would run after the user exists and errors would not reach the client as field messages.
- Redirect flow instead of the popup — needs an extra callback route; the popup flow works in the
  installed PWA and the Android shell loads the same pages.

## Consequences
- Operators register the redirect URL `https://<host>/api/oauth2-redirect` at Google
  (docs/operations.md). Without outbound HTTPS to Google the sign-in fails with a German message.
- Google-created accounts do not know their password. Deleting the account or changing the
  password (both ask for it) needs a reset first: members via the admin's "Passwort zurücksetzen",
  the admin via the PocketBase dashboard.
- The SDK cannot tell when the user closes the popup; the button stays clickable and a second
  click cancels the pending flow.
- Real Google sign-in needs a human with a Google OAuth client (docs/human-verification.md); the
  tests use a local mock provider.
