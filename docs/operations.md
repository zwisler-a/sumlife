# Operations

How to run, administer, back up and restore a Sumlife server. Sumlife is one Docker image:
PocketBase (API, auth, realtime, hooks) serving the built PWA. All data lives in the volume
mounted at `/pb/pb_data` (SQLite database, uploaded files, backups).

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
   and camera access need HTTPS on phones (localhost is exempt).

Migrations in `/pb/pb_migrations` run automatically on every start; the generic food catalog is
seeded by a migration on the first start (takes a few seconds).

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

## Environment variables

Set them in `.env` (read by `docker compose` via `env_file`). Never commit `.env`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | empty | Google Gemini key for AI logging. Empty → mocked answers. |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Override the Flash model. |
| `GEMINI_MOCK` | unset | `1` forces mocked AI answers (tests). |
| `OFF_MOCK` | unset | `1` answers Open Food Facts lookups from recorded fixtures (tests only). |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | empty | Web Push keys (T13). Generate with `pnpm vapid`; empty → reminders off. See "Push notifications". |
| `PUSH_ALLOW_HTTP` | unset | `1` accepts plain-http push endpoints (tests with a mock push service only). |
| `TZ` | `Europe/Berlin` (compose file) | Server time zone for cron jobs (purge at 03:30). |

## Push notifications

Meal reminders and the Monday summary "Deine Woche" are sent with Web Push (T13).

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

Development only: `SUMLIFE_PORT_BASE` (PocketBase = base, Vite = base+1, preview = base+2) and
`SUMLIFE_ENV_FILE` (path to the `.env` file).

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

**By hand (e.g. new server):**

```sh
docker compose stop sumlife
# replace the volume contents with the backup (path from: docker volume inspect sumlife-data)
VOL=$(docker volume inspect -f '{{ .Mountpoint }}' sumlife_sumlife-data)
sudo rm -rf "$VOL"/* && sudo unzip pb_backup.zip -d "$VOL" && sudo chown -R 1000:1000 "$VOL"
docker compose start sumlife
```

The container runs as uid 1000, so the restored files must belong to it. After a restore, check
`/api/health`, sign in to the app and confirm recent entries are present.

## Updating

```sh
docker compose pull && docker compose up -d
```

Take a manual backup first. Migrations run automatically on start; the pinned PocketBase version
is in `server/POCKETBASE_VERSION`.
