# Operations

How to run, administer, back up and restore a Sumlife server. Sumlife is one Docker image:
PocketBase (API, auth, realtime, hooks) serving the built PWA. All data lives in the volume
mounted at `/pb/pb_data` (SQLite database, uploaded files, backups).

Contents: [Deploy with Docker](#deploy-with-docker) · [First start](#first-start) ·
[Superuser](#creating-the-superuser) · [Accounts](#app-accounts-and-the-household) ·
[Environment variables](#environment-variables) · [Push](#push-notifications) ·
[Android APK](#android-app-apk) · [Backups](#backups) · [Restore](#restore) ·
[Updating](#updating) · [Troubleshooting](#troubleshooting)

## Deploy with Docker

Requirements: a Linux host (amd64 or arm64) with Docker + Compose, ~200 MB RAM, a domain or VPN
address with HTTPS in front of it.

**Image:** every push to `main` whose CI run passes (lint, typecheck, unit tests and the e2e suite
against the container) builds and pushes `ghcr.io/<owner>/sumlife:latest` (plus a `sha-<short>`
tag) from the `release` job in `.github/workflows/ci.yml` (ADR-0060). A red run pushes nothing, so
`:latest` is always the last commit that passed CI. After every push to `main` that passes CI,
the `deploy` job POSTs the homelab webhook `https://hooks.home.zwisler.dev/hooks/sumlife`, which
pulls the image on the NAS and restarts the `sumlife` stack of the homelab-nas repo (ADR-0080).
Configure it with the repository secret `DEPLOY_HOOK_TOKEN` (sent as `X-Webhook-Token`). Without
it, the job does nothing. To deploy by hand, use the steps below. To build the image yourself instead:
`docker build -t sumlife .` (or `pnpm docker:test`, which also smoke-tests it).

**Reverse proxy:** PocketBase listens on port 8090 inside the container. Terminate HTTPS in front
of it, e.g. with Caddy:

```caddyfile
sumlife.example.de {
  reverse_proxy 127.0.0.1:8090
}
```

Realtime sync uses server-sent events (`/api/realtime`): proxies must not buffer responses
(Caddy and Traefik don't; for nginx set `proxy_buffering off;` and `proxy_read_timeout 1h;` on
that location). Uploads go up to 10 MB (the app normally resizes meals to ≤1024 px and labels to
≤1600 px before upload), so allow at least that body size (`client_max_body_size 10m;` in nginx).

**Client IPs and rate limits:** logins, registration and share links are rate limited per
client IP (ADR-0041: e.g. 10 login attempts per minute). Behind a reverse proxy PocketBase sees
only the proxy's address, so all users would share one limit — set the forwarding header once
in the dashboard: `/_/` → Settings → Application → "User IP proxy headers" → `X-Forwarded-For`
(Caddy, Traefik and nginx with `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`;
`CF-Connecting-IP` behind Cloudflare). Leave "Use leftmost IP" off unless the proxy strips
client-supplied `X-Forwarded-For` headers, otherwise clients can spoof their IP. Only trust the
header when port 8090 is reachable exclusively through the proxy (the example compose file binds
it to `127.0.0.1`, ADR-0063).
The limits themselves are under Settings → Application → "Rate limiting".

If Sumlife is only reachable through a VPN (ADR-0010), keep port 8090 bound to the VPN interface
(`ports: ['10.0.0.1:8090:8090']`). Phones still need HTTPS for the service worker (offline
mode), the camera and the microphone — use a certificate for the VPN host name (e.g. Tailscale
HTTPS certificates).

## First start

1. Copy `docker-compose.example.yml` to `docker-compose.yml` and `.env.example` to `.env` next to
   it. Set at least `GEMINI_API_KEY` (AI logging works with mocked answers without it).
2. Start the container:

   ```sh
   docker compose up -d
   docker compose logs -f sumlife   # wait for "Server started at http://0.0.0.0:8090"
   ```

3. Check health: `curl -fsS http://127.0.0.1:8090/api/health` → `{"code":200,...}`.
4. Put HTTPS (reverse proxy) or a VPN in front of port 8090 (ADR-0010). The PWA, service worker
   and camera access need HTTPS on phones (localhost is exempt). The example publishes 8090 on
   `127.0.0.1` only (ADR-0063), so plain HTTP, the `/_/` dashboard and the `pbinstall` link that
   the first start prints to the logs are not reachable from outside. Behind a VPN, change it to
   the VPN address; only publish on all interfaces if a firewall blocks 8090 from the internet.

Migrations in `/pb/pb_migrations` run automatically on every start; the generic food catalog is
seeded by a migration on the first start (takes a few seconds).

Upgrading past migration `1797100000_no_meals_no_water` (ADR-0070) removes meal categories and
water tracking for good: the `meal` field of entries, Vorlagen and reminders, the water goal and
all water entries are deleted (entries keep their time; reminders keep time and on/off state).
Take a backup first if you might want that data back. The app upgrades each device's local
database on the next start.

Upgrading past migration `1797300000_remove_recipes` (ADR-0086) deletes all recipes (they live
in Mealie now). Diary entries logged from a recipe stay with their name, amount and nutrients;
Vorlagen and own foods are not touched (Vorlagen are in the add sheet's Zuletzt tab, own foods under
Einstellungen → Eigene Lebensmittel, ADR-0089). Take
a backup first if you want the recipes. Devices that still run the old app version keep syncing
without errors until they load the new one.

## Creating the superuser

The PocketBase superuser administers the server (dashboard at `https://<host>/_/`). It is **not**
an app account. Create it once:

```sh
docker compose exec sumlife /pb/pocketbase superuser upsert you@example.com 'a-long-password' --dir /pb/pb_data
```

Run the same command again to change the superuser password. Use a long, unique password; the
dashboard can read and change every record.

## App accounts and the household

- The **first person who registers in the app** becomes the household admin. Everybody else
  needs an invite: Einstellungen → Haushalt → Mitglied einladen (code/link valid for 7 days).
- **Forgotten password of a member:** the admin opens Einstellungen → Haushalt → Mitglieder
  verwalten → Passwort zurücksetzen. The app shows a temporary password once; hand it over in
  person. The member signs in with it and sets a new one under Einstellungen → Konto & Daten →
  Passwort ändern. Resetting signs the member out on all devices. No email server is involved.
- **Removing a member:** same page → Entfernen. The member's account and all their data are
  deleted immediately (cannot be undone, except from a backup).
- **Forgotten admin password:** open the PocketBase dashboard as superuser → Collections →
  `users` → the admin record → set a new password.
- **Leaving:** every person can export their data (JSON, or a ZIP with one CSV per collection)
  and delete their account under Einstellungen → Konto & Daten. If the admin deletes their
  account, the longest-standing member becomes admin.

## Google sign-in (optional, off by default)

People can additionally sign in with Google ("Mit Google anmelden" on the login and registration
pages). It is off unless both variables below are set (ADR-0036).

1. Google Cloud Console → APIs & Services → Credentials → "Create credentials" → OAuth client ID
   → type "Web application". Authorised redirect URI: `https://<host>/api/oauth2-redirect` (the
   address you open the app with). Configure the OAuth consent screen (scopes: email, profile).
2. Put the client ID and secret into `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` and
   restart the container. The log shows "Google sign-in enabled". Remove both and restart to turn
   it off again. The `.env` file is the only switch: the OAuth2 settings of the `users`
   collection in the dashboard are overwritten on every start and every save.
3. The same household rules apply: the first account on the server becomes admin, everybody else
   needs an invite. New people enter the invite code on the registration page first and then
   press "Mit Google registrieren". Without a code Google sign-in answers "Für die Registrierung
   brauchst du einen Einladungscode." An existing account with the same email address is linked,
   so people who registered with a password can use either way.
4. Accounts created with Google have a random password. Deleting the account or changing the
   password asks for it, so reset it first: members via the admin's "Passwort zurücksetzen", the
   admin via the dashboard (see above).

The server needs outbound HTTPS to `oauth2.googleapis.com` and `www.googleapis.com`.

## Single sign-on with OIDC (e.g. Authelia, optional, off by default)

People can sign in through a generic OpenID Connect provider ("Mit <Name> anmelden"). It is on
only when all five `OIDC_*` connection variables are set; the `.env` file is the only switch, as
for Google (see ADR-0081).

1. At the provider, create a confidential client. Authelia example
   (`identity_providers.oidc.clients`):

   ```yaml
   - client_id: sumlife
     client_name: Sumlife
     client_secret: '$pbkdf2-sha512$...' # hash of the secret you put into OIDC_CLIENT_SECRET
     public: false
     authorization_policy: sumlife # e.g. one_factor/two_factor limited to group "sumlife"
     redirect_uris:
       - https://<host>/api/oauth2-redirect
     scopes: [openid, profile, email]
     response_types: [code]
     grant_types: [authorization_code]
     require_pkce: true
     pkce_challenge_method: S256
     token_endpoint_auth_method: client_secret_basic
     userinfo_signed_response_alg: none
   ```

   The redirect URI is exactly `https://<host>/api/oauth2-redirect` — the address you open the app
   with (scheme and host must match; also for the Android app's server address). Only users
   with a verified email address (`email_verified: true` in the userinfo answer) can sign in.
2. Put into `.env` and restart the container (log: "OIDC sign-in enabled"):

   ```sh
   OIDC_CLIENT_ID=sumlife
   OIDC_CLIENT_SECRET=<secret>
   OIDC_AUTH_URL=https://auth.example.org/api/oidc/authorization
   OIDC_TOKEN_URL=https://auth.example.org/api/oidc/token
   OIDC_USERINFO_URL=https://auth.example.org/api/oidc/userinfo
   OIDC_DISPLAY_NAME=Authelia
   OIDC_AUTO_JOIN=true    # new SSO users join the existing household without invite
   PASSWORD_LOGIN=false   # SSO only: no password form, no registration form
   ```

3. Existing accounts are linked by email address on their first SSO sign-in. Unknown people get a
   new account: the very first account on the server becomes admin of a new household; with
   `OIDC_AUTO_JOIN=true` everybody else becomes a member of the oldest admin's household, without
   `OIDC_AUTO_JOIN` they need an invite code (registration page with the invite link → "Mit
   <Name> registrieren"). Who may sign in at all is decided by the provider (e.g. Authelia access
   control on the LLDAP group `sumlife`).
4. `PASSWORD_LOGIN=false` switches password sign-in and `/api/sumlife/register` off for app
   users. The PocketBase dashboard (`/_/`, superusers) keeps its password login. The switch is
   ignored while neither OIDC nor Google is configured (log warning), so a typo cannot lock
   everybody out. Accounts created via SSO have a random password; deleting the account or
   changing the password asks for it, so an admin resets it first ("Passwort zurücksetzen").

The server needs outbound HTTPS to the provider's token and userinfo endpoints.

## Environment variables

Set them in `.env` (read by `docker compose` via `env_file`). Never commit `.env`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `AI_PROVIDER` | `gemini` | AI backend for photo, label, text and the Assistent: `gemini` or `hermes` (Hermes Agent, OpenAI-compatible Chat Completions). Unknown values → `gemini` (ADR-0083). |
| `HERMES_API_URL` | empty | Hermes API base incl. `/v1`, e.g. `http://hermes:8642/p/sumlife/v1`. With `AI_PROVIDER=hermes`: empty → mocked answers. |
| `HERMES_API_KEY` | empty | Bearer key of the Hermes API. With `AI_PROVIDER=hermes`: empty → mocked answers. |
| `HERMES_MODEL` | `sumlife` | `model` sent to Hermes (the Hermes agent name). |
| `HERMES_TIMEOUT_SECONDS` | `120` | HTTP timeout per Hermes call (photo/label/text). A timeout is not retried. The Assistent stays within its 70 s budget (ADR-0077). |
| `AI_MOCK` | unset | `1` forces mocked AI answers for any provider (tests). |
| `GEMINI_API_KEY` | empty | Google Gemini key for AI logging. Empty → mocked answers. |
| `GEMINI_MODEL` | `gemini-3.6-flash` | Override the Flash model. If AI calls fail with `http 404: models/… is not found`, the model was retired — set a current one (ADR-0071). |
| `GEMINI_THINKING_LEVEL` | `low` | How long Gemini 3.x thinks: `minimal` (3.6 only), `low`, `medium`, `high`. Higher is slower and may hit the 60 s timeout (`network: … context deadline exceeded`) (ADR-0072). |
| `GEMINI_CHAT_THINKING_LEVEL` | `minimal` | Thinking level for the Assistent only. Falls back to `low` automatically if the model rejects `minimal` (ADR-0078). |
| `GEMINI_CHAT_MODEL` | `GEMINI_MODEL` | Model for the Assistent only, e.g. a faster Flash-Lite model if chat answers are slow. |
| `GEMINI_MOCK` | unset | `1` forces mocked AI answers (tests). |
| `OFF_MOCK` | unset | `1` answers Open Food Facts lookups from recorded fixtures (tests only). |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | empty | Web Push keys (T13). Generate with `pnpm vapid`; empty → reminders off. See "Push notifications". |
| `PUSHY_URL` | empty | Base URL of a [Pushy](https://github.com/zwisler-a/pushy) server, e.g. `http://pushy:3000` on an internal Docker network. Set → users can opt in to reminders over Pushy (Einstellungen → Erinnerungen); empty → the Pushy channel is off. Plain http is allowed (admin-set; no auth header is sent). See "Pushy". |
| `PUSH_ALLOW_HTTP` | unset | `1` accepts plain-http push endpoints on any host (tests with a mock push service only). Unset, only the browser push services' hosts are accepted (ADR-0043). |
| `MCP_RATE_LIMIT_PER_MINUTE` | `120` | MCP requests per access token and minute (KI-Zugang, ADR-0087). |
| `MEALIE_URL` | empty | Base URL of the owner's [Mealie](https://mealie.io) as the **server** reaches it, e.g. `http://mealie:9000` on the shared Docker network. Set → the nav page „Rezepte“ lists the Mealie recipes and the MCP recipe tools are offered; empty → „Rezepte“ only shows a hint to set it up, the rest of the feature is off and hidden (ADR-0089). See "Mealie". |
| `MEALIE_API_TOKEN` | empty | Mealie API token (Mealie → Benutzerprofil → API-Tokens), sent as `Authorization: Bearer …`. Sumlife only reads. |
| `MEALIE_PUBLIC_URL` | empty | https URL users open Mealie with, e.g. `https://mealie.example.org`; shows „In Mealie öffnen“ in the recipe dialog. Empty → no link. |
| `MEALIE_GROUP_SLUG` | from Mealie | Group slug for the „In Mealie öffnen“ link (`/g/<slug>/r/<recipe>`); default: read once from `GET /api/groups/self`. |
| `MEALIE_RATE_LIMIT_PER_MINUTE` | `240` | Mealie requests (list, recipe, image) per user and minute. AI estimates also count against `AI_RATE_LIMIT_PER_MINUTE`. |
| `MCP_ALLOWED_ORIGINS` | empty | Extra browser origins (comma-separated) allowed to call `/api/sumlife/mcp`. Requests without `Origin` (agents) always pass; the Application URL and the request's own host are always allowed. |
| `AI_RATE_LIMIT_PER_MINUTE` | `10` | AI requests (photo/label/text) per user and minute; protects the Gemini free tier. |
| `GEMINI_API_BASE` | Google endpoint | Override the Gemini REST base URL (proxies, tests). |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | empty | Google OAuth client. Both set → "Mit Google anmelden" is offered; empty → off. See "Google sign-in". |
| `GOOGLE_AUTH_URL`, `GOOGLE_TOKEN_URL`, `GOOGLE_USERINFO_URL` | Google endpoints | Override the Google OAuth endpoints. Tests with a mock provider only — keep unset in production. |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | empty | OIDC client (e.g. Authelia). With all three `OIDC_*_URL` set → "Mit <Name> anmelden" is offered; any missing → off. See "Single sign-on with OIDC". |
| `OIDC_AUTH_URL`, `OIDC_TOKEN_URL`, `OIDC_USERINFO_URL` | empty | The provider's authorization, token and userinfo endpoints (Authelia: `https://<auth-host>/api/oidc/authorization`, `…/token`, `…/userinfo`). |
| `OIDC_DISPLAY_NAME` | `SSO` | Provider name on the button, e.g. `Authelia` → "Mit Authelia anmelden". |
| `OIDC_AUTO_JOIN` | `false` | `true`: new OIDC users (no account with that email) join the oldest admin's household as members without invite. The first user on an empty server still becomes admin. |
| `PASSWORD_LOGIN` | `true` | `false`: no password sign-in or registration for app users (SSO only; the login page shows only the SSO buttons). Ignored unless OIDC or Google is configured. Superusers are unaffected. |
| `SUMLIFE_DATA_DIR` | `/pb/data` | Seed data directory read by the food catalog migration. |
| `TZ` | `Europe/Berlin` (compose file) | Server time zone for cron jobs (purge at 03:30). |

## Push notifications

Reminders at the times each user picks (optional label, Einstellungen → Erinnerungen) and the Monday summary "Deine Woche" are sent with Web Push (T13, ADR-0070).

1. Generate a key pair once: `pnpm vapid mailto:you@example.com` (or any machine with Node 22:
   `node scripts/vapid.mjs`). Put the three printed lines into `.env` and restart the container.
   Keep the keys: new keys invalidate every existing subscription (users must switch
   notifications on again).
2. In the app: Einstellungen → Erinnerungen → "Mitteilungen aktivieren" on every device, then
   "Testmitteilung senden". iPhone/iPad: only after "Zum Home-Bildschirm" in Safari, opened from
   the home-screen icon.
3. A cron job (`sumlife_push`, every minute) sends what is due in each device's local time zone.
   Superusers can trigger it from the dashboard (Settings → Crons) or with
   `POST /api/crons/sumlife_push`. Failed deliveries are logged as "Push failed"; subscriptions
   the push service reports as gone (404/410) are deleted automatically.

The server needs outbound HTTPS to the browsers' push services (e.g. `fcm.googleapis.com`,
`*.push.services.mozilla.com`, `*.push.apple.com`).

### Pushy (optional second channel)

Reminders, "Deine Woche" and the test message can also go through the owner's
[Pushy](https://github.com/zwisler-a/pushy) server — with or without VAPID keys.

1. Put Sumlife and Pushy on a shared internal Docker network and set `PUSHY_URL=http://pushy:3000`
   (Pushy's admin API has no auth of its own; keep it unreachable from outside except through
   Authelia). Restart the container. `GET /api/sumlife/push/config` now answers `pushy: true`.
2. Each user: Einstellungen → Erinnerungen → Pushy → "Über Pushy senden". The topic defaults to
   `/sumlife/<name>` and can be changed (starts with `/`, letters, digits, `-_./`, max 255
   characters, no `*`). Subscribe the Pushy app to that topic, then "Testmitteilung über Pushy
   senden". The device's time zone is stored with the setting.
3. The same `sumlife_push` cron sends due reminders to every enabled channel: each Web Push
   subscription and the user's Pushy topic. Messages go to `POST {PUSHY_URL}/api/admin/notify`
   with `tag` `sumlife-reminder-<id>` / `sumlife-weekly-summary` / `sumlife-test` (repeats replace
   the old notification), `priority: default`, a status icon and a link to the app when the
   PocketBase "Application URL" setting is https. Failures are logged as "Pushy failed" (5 s
   timeout); 5xx/network errors are retried next minute, and an unreachable Pushy is skipped for
   the rest of that run.

Development only: `SUMLIFE_PORT_BASE` (PocketBase = base, Vite = base+1, preview = base+2) and
`SUMLIFE_ENV_FILE` (path to the `.env` file).

## KI-Zugang (MCP)

Sumlife has a built-in [MCP](https://modelcontextprotocol.io) server, so an LLM agent such as
Hermes Agent can read the diary and — with write permission — log food and weight (ADR-0087).

- Endpoint: `https://<host>/api/sumlife/mcp` (Streamable HTTP; every POST gets one JSON
  response, no SSE, stateless). Nothing to configure on the server.
- Each user creates their own token: Einstellungen → KI-Zugang (MCP) → name + "Nur lesen" or
  "Lesen und schreiben" → "Token erstellen". The token (`sl_pat_…`) is shown once; only its hash is
  stored. The list shows when each token was last used; "Widerrufen" locks it out immediately.
  Dates in the tools use the time zone of the device that created the token.
- The client sends `Authorization: Bearer <token>`. PocketBase session tokens are not accepted.
  Browser requests from other origins are refused (`MCP_ALLOWED_ORIGINS` to allow more).
- Tools: read `get_profile`, `get_day`, `get_summary`, `list_entries`, `search_foods`,
  `list_templates`, `get_weights`, `get_activity`; write `log_entries`, `log_template`,
  `update_entry`, `delete_entries` (soft delete), `log_weight`, `set_targets` (goal settings and a
  new general target version from today). Written entries sync to all devices
  like entries from the app. With Mealie configured also `search_recipes`, `get_recipe` (read) and
  `log_recipe` (write), see "Mealie".
- Limits: 120 requests per token and minute (`MCP_RATE_LIMIT_PER_MINUTE`) and 300 per IP and
  minute (PocketBase rate-limit rule `/api/sumlife/mcp`); ranges up to 92 days (weights 366).

Hermes Agent (`~/.hermes/config.yaml`, or `hermes mcp add`):

```yaml
mcp_servers:
  sumlife:
    url: 'https://<host>/api/sumlife/mcp'
    headers:
      Authorization: 'Bearer sl_pat_…'
```

Other clients: any MCP client with Streamable HTTP and custom headers, e.g. a quick check with
the MCP Inspector:

```sh
npx -y @modelcontextprotocol/inspector --cli https://<host>/api/sumlife/mcp --transport http \
  --method tools/list --header "Authorization: Bearer sl_pat_…"
```

Troubleshooting: `401` = token missing, mistyped or revoked; `403` = request came from a browser
page on another origin; `429` = rate limit (see `Retry-After`). Behind a reverse proxy the path
`/api/sumlife/mcp` must be passed through like the rest of `/api`.

## Mealie

Recipes live in the owner's [Mealie](https://mealie.io) (v3); Sumlife reads them, it never writes
to Mealie (ADR-0088). Users search Mealie recipes on „Rezepte“ in the bottom nav (ADR-0089; or + → Suche →
„Rezept aus Mealie eintragen“), open one, set how many portions the recipe makes and how many they
ate, and log it. The entry is a normal diary entry (unit Portion, input method „Rezept“) with the
nutrients of the eaten portions.

1. **API token:** in Mealie open Benutzerprofil (user menu) → API-Tokens → name e.g. `sumlife`
   → „Erstellen“ and copy the token (it is shown once). A normal user's token is enough; Sumlife
   sends only `GET` requests.
2. **Network:** the server must reach Mealie directly — a public URL behind Authelia does not work.
   Put both containers on a shared Docker network (here `proxy`) and use the internal URL:

   ```env
   MEALIE_URL=http://mealie:9000
   MEALIE_API_TOKEN=<token from step 1>
   MEALIE_PUBLIC_URL=https://mealie.example.org   # optional: „In Mealie öffnen“
   ```

   Restart. `GET /api/sumlife/mealie/config` (signed in) now answers `{"enabled": true}`; the
   app shows the tab on its next start.
3. **Images** are proxied by Sumlife (`/api/sumlife/mealie/images/<recipe id>?size=tiny|min`,
   max 2 MB, only Mealie's recipe image paths, cached by the browser for a day).
4. **Servings:** Mealie's servings number, else the number in the yield text („2 Portionen“),
   else 1; users can change it in the dialog.
5. **Nutrients:** opening a recipe uses Mealie's per-serving values (sodium in mg) or a cached
   estimate for this version (`mealie_estimates`, recipe id + `updatedAt`). Opening never starts AI.
   If neither exists, choose „Nährwerte mit KI schätzen“ to estimate from the ingredients before
   logging. Editing a recipe invalidates the old estimate without starting a new one. The detail
   endpoint accepts `?estimate=true`; MCP `get_recipe` also requires explicit `estimate: true` for a
   new estimate. MCP `log_recipe` can estimate missing values when asked to log portions.

Troubleshooting: „Mealie ist gerade nicht erreichbar“ = `MEALIE_URL` wrong or Mealie down (logs:
"Mealie request failed"); „Mealie hat den Zugriff abgelehnt“ = token missing/revoked; „Die
Nährwerte konnten nicht geschätzt werden“ = AI provider problem (see AI settings), the recipe can
be retried. Mealie being down affects only the recipe tab.

## Android app (APK)

The Android app is a thin Capacitor shell around the same PWA; it is only needed for Health
Connect (weight from the scale app, steps/calories from Garmin). Details: `docs/android.md`.

1. Get the APK: either from a GitHub release (push a tag `android-v1.0.0`; `android.yml`
   attaches `sumlife-<version>.apk`, e.g. `sumlife-1.0.0.apk`, release-signed with the keystore
   secrets; without them it attaches `sumlife-<version>-debug.apk` and the release notes warn that
   it is debug-signed), or build it locally with `pnpm android:build` →
   `android/dist/sumlife-debug.apk` (needs JDK 21 and the Android SDK, see `docs/android.md`).
2. Copy the APK to the phone (download link, USB or cloud drive), open it and allow
   "Installation aus unbekannten Quellen" for the app you opened it with.
3. Start Sumlife, enter the server address (`https://sumlife.example.de`), sign in.
4. Einstellungen → Health Connect → "Berechtigungen erteilen" (also "im Hintergrund lesen"),
   then choose the source per data type.

Updates: install the newer APK over the old one. A release-signed APK cannot replace a
debug-signed one (any file ending in `-debug.apk`): uninstall first; local data is re-synced from
the server.

## Backups

PocketBase has built-in backups of the whole `pb_data` directory (database + files) as ZIP files.

**Set up automatic backups (recommended):** dashboard `https://<host>/_/` → Settings → Backups →
"Backups options":

- Enable auto backups with a cron expression, e.g. `0 3 * * *` (daily at 03:00 server time).
- "Max auto backups" e.g. `14` (older auto backups are removed).
- Optional: "Store backups in S3 storage" for an off-site copy. Without S3 the files are kept
  in `/pb/pb_data/backups` — inside the same volume, so also copy them off the server.

**Manual backup:** dashboard → Settings → Backups → "Initialize new backup", or via the API:

```sh
TOKEN=$(curl -s https://<host>/api/collections/_superusers/auth-with-password \
  -H 'Content-Type: application/json' \
  -d '{"identity":"you@example.com","password":"…"}' | sed 's/.*"token":"\([^"]*\)".*/\1/')
curl -fsS -X POST https://<host>/api/backups -H "Authorization: $TOKEN" \
  -H 'Content-Type: application/json' -d '{"name":"manual_2026-12-06.zip"}'
```

Download a backup from the dashboard (or `GET /api/backups/<name>?token=<file token>`) and keep a
copy off the server. **Copying the raw volume** also works when the container is stopped
(`docker compose stop`, then archive the volume directory, then `docker compose start`); never
copy `data.db` while PocketBase is running.

Backups contain personal health data of every household member. Store them encrypted, and
remember that a deleted account stays in older backups until they rotate out.

## Restore

**From the dashboard:** Settings → Backups → pick a backup → "Restore". PocketBase replaces
`pb_data` with the backup and restarts. All changes since the backup are lost; devices that were
offline keep unsynced local changes and push them on the next sync.

**By hand (e.g. new server):** run these commands in the directory that holds your
`docker-compose.yml`. On a new server, run `docker compose up -d` once first, so the container and
its volume exist. Compose puts the project name (by default the directory name) in front of the
volume name. In a directory called `deploy`, the volume is `deploy_sumlife-data`, not
`sumlife_sumlife-data`. So the steps below ask the stopped container where `/pb/pb_data` lives
instead of guessing the volume name. That also works with a bind mount instead of a named volume.

```sh
docker compose stop sumlife
# the host path of the container's /pb/pb_data, whatever the compose project or volume is called
VOL=$(docker inspect -f '{{ range .Mounts }}{{ if eq .Destination "/pb/pb_data" }}{{ .Source }}{{ end }}{{ end }}' "$(docker compose ps -aq sumlife)")
BACKUP=./pb_backup.zip   # a downloaded backup, or one in the volume: "$VOL/backups/<name>.zip"
# copy the backup out of the volume first, then clear everything except backups/
RESTORE=$(mktemp -d)/restore.zip && sudo cp "$BACKUP" "$RESTORE"
sudo find "$VOL" -mindepth 1 -maxdepth 1 ! -name backups -exec rm -rf {} +
sudo unzip -o "$RESTORE" -d "$VOL" && sudo chown -R 1000:1000 "$VOL"
docker compose start sumlife
```

**Never wipe the whole volume** (`rm -rf "$VOL"/*`): without S3, the auto backups live in
`$VOL/backups` (see [Backups](#backups)). Wiping the volume deletes all of them, and it deletes
the backup you are restoring before `unzip` can read it. The steps above copy the chosen ZIP out
of the volume first. They then remove only the live data (`data.db*`, `auxiliary.db*`,
`storage/`, …) and keep `backups/`. A PocketBase backup ZIP never contains `backups/`, so the
other backups stay as they were. This is the same thing the dashboard restore does.

The container runs as uid 1000, so the restored files must belong to it. After a restore, check
`/api/health`, sign in to the app and confirm recent entries are present.

## Updating

```sh
docker compose pull && docker compose up -d
```

`:latest` only moves after a green CI run on `main` (ADR-0060); to pin a known-good build, set
`image: ghcr.io/<owner>/sumlife:sha-<short>` instead. Take a manual backup first. Migrations run automatically on start; the pinned PocketBase version
is in `server/POCKETBASE_VERSION`.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Container unhealthy | `docker compose logs sumlife`; `curl -fsS http://127.0.0.1:8090/api/health` inside the host. A failing migration stops the start — restore the last backup and report the log. |
| App says "Offline" although the server is up | HTTPS certificate valid? Reverse proxy forwards `/api/realtime` without buffering? |
| AI logging answers with sample data | `GEMINI_API_KEY` empty, `GEMINI_MOCK=1`/`AI_MOCK=1` set, or with `AI_PROVIDER=hermes` `HERMES_API_URL`/`HERMES_API_KEY` empty; `GET /api/sumlife/ping` (signed in) shows `gemini_mock` (any provider) and `ai_provider`. |
| Hermes: "KI … nicht richtig eingerichtet" / "nicht erreichbar" | Logs `AI request failed` / `AI chat failed` with `provider hermes`: `http 401` → wrong `HERMES_API_KEY`; `finish_reason error` → the Hermes agent run failed; `network: … deadline exceeded` → slower than `HERMES_TIMEOUT_SECONDS` (not retried). |
| "Zu viele KI-Anfragen …" on AI logging | Per-user limit `AI_RATE_LIMIT_PER_MINUTE`, or the Gemini free-tier quota (HTTP 429 from Google). |
| No reminders | VAPID keys set? Einstellungen → Erinnerungen → "Testmitteilung senden"; logs show "Push failed". |
| No reminders over Pushy | `PUSHY_URL` set and reachable from the container? Pushy app subscribed to the user's topic? Logs show "Pushy failed". |
| Install button missing on Android | Only over HTTPS, and only in Chrome; already installed apps don't show it. |
