# ADR-NNNN: Single sign-on via a generic OIDC provider, password login switchable off

- Status: Accepted
- Date: 2026-12-19
- Task: OIDC
- Deciders: owner (env-only config, auto-join, password switch), agent (details below)

## Context
The owner runs Authelia (users from LLDAP, group `sumlife`) and wants Sumlife to use it:
SSO-only, with no password form, and new SSO users should land in the existing household without
an invite. Until now there were email/password accounts with invites (ADR-0007, ADR-0018) and
optional Google sign-in configured from the environment (ADR-0036). PocketBase 0.40.6 ships a
generic `oidc` OAuth2 provider.

## Decision
- **Provider:** PocketBase's built-in `oidc` provider, configured only from the environment, like
  Google (`server/pb_hooks/lib/oauth.js`). It is on when `OIDC_CLIENT_ID`,
  `OIDC_CLIENT_SECRET`, `OIDC_AUTH_URL`, `OIDC_TOKEN_URL` and `OIDC_USERINFO_URL` are all set.
  PKCE (S256) is forced on; `OIDC_DISPLAY_NAME` is the button label ("Mit Authelia anmelden",
  default "SSO"). Google and OIDC can be active together (provider list `google`, `oidc`). The
  userinfo URL is always set, so PocketBase reads `sub`, `email`, `email_verified`, `name` and
  `preferred_username` from the userinfo endpoint (no id_token parsing, no JWKS needed).
- **Email:** PocketBase only takes the email when `email_verified` is true. Without a verified
  email a new OIDC account is refused with a German message naming the provider. Existing users
  are matched by that email (PocketBase links the identity), as with Google.
- **Password switch:** `PASSWORD_LOGIN=false` sets `users.passwordAuth.enabled = false` on every
  start and every save of the `users` collection (same environment-is-truth hook as ADR-0036) and
  makes `POST /api/sumlife/register` answer 403. Superusers (`/_/`) are a separate collection and
  are unaffected. **Agent decision:** the switch is ignored (with a warning in the log) while no
  Google/OIDC provider is configured — a typo in one OIDC variable would otherwise lock everybody
  out with an empty login page.
- **Auto-join:** with `OIDC_AUTO_JOIN=true` an unknown OIDC user (no account with that email) is
  created without invite as `member` of the household of the oldest admin (`role = "admin"`,
  sorted by `created`). The first user on an empty server still becomes admin of a new household.
  If the user did send an invite code, the invite rules apply as before. Google accounts never
  auto-join. Who may sign in at all is decided by the identity provider, not by Sumlife.
- **Client:** the login and registration pages read `GET /api/collections/users/auth-methods`
  (password enabled + providers; no new endpoint) and remember the answer in localStorage
  (`sumlife.signInOptions`) so an SSO-only server shows no password form on later visits. Without
  any answer (first visit offline) the password form is shown, as before. With password sign-in
  off, the login page shows only the SSO button(s), the registration page only the SSO button(s)
  and passes an invite code from the link. `GoogleSignIn` became `SsoSignIn`, one button per
  provider, same SDK popup flow (redirect URI `https://<host>/api/oauth2-redirect`).

## Alternatives considered
- A Sumlife-specific `/api/sumlife/config` endpoint for the client — PocketBase's auth-methods
  already reports password and providers.
- Reading claims from the id_token (no userinfo URL) — needs `jwksURL`/`issuers` for real
  validation, and newer Authelia versions may put only a minimal claim set into the id_token.
- Honouring `PASSWORD_LOGIN=false` without any SSO provider — strict, but locks everybody out on a
  configuration mistake.
- Auto-join for Google too — Google accounts are open to everybody; only the OIDC provider is
  under the owner's access control.

## Consequences
- Operators register `https://<host>/api/oauth2-redirect` at the identity provider; the server
  needs outbound HTTPS to it. Authelia's client needs `client_secret_basic`, PKCE S256, scopes
  `openid profile email`, and must return `email_verified: true` (docs/operations.md).
- SSO-created accounts have a random password. With password login off, deleting one's account
  or changing the password still asks for a password: an admin must first use "Passwort
  zurücksetzen" and hand over the temporary password (the dashboard for the admin).
- Turning password login off does not end existing password sessions (tokens stay valid until
  they expire or are refreshed); new password sign-ins fail.
- Android shell: the SDK popup flow is the same as for Google; on a real phone it must be checked
  that the provider page opens (system browser) and the app receives the result
  (docs/human-verification.md).
