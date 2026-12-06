# ADR-0030: Send Web Push from the PocketBase JSVM with a plain-JS VAPID/RFC 8291 implementation

- Status: Accepted; partly superseded by ADR-0070 (per-meal reminders)
- Date: 2026-12-06
- Task: T13
- Deciders: agent

## Context
ACC-8 needs meal reminders and a Monday summary via Web Push, sent by a PocketBase cron, in the
single Docker image (ADR-0003). Web Push needs ES256-signed VAPID JWTs (RFC 8292) and
ECDH + HKDF + AES-128-GCM payload encryption (RFC 8291/8188). The PocketBase JSVM (goja) has no
WebCrypto and `$security` offers only hashes, HMAC-JWT and a string AES helper. Probing 0.40.6
showed it has BigInt (100k P-256 mulmods ≈ 50 ms), typed arrays, `$http.send` accepts a
`Uint8Array` body unchanged, and a `Timezone` binding (Go `time.LoadLocation`).

## Decision
- **Crypto in plain JS** in `server/pb_hooks/lib/pushCrypto.js`: SHA-256/HMAC/HKDF, AES-128-GCM,
  P-256 (Jacobian coordinates, Montgomery ladder, RFC 6979 deterministic ECDSA nonces, low-s),
  VAPID JWT and the aes128gcm message format (one record, no padding, rs 4096, TTL 4 h,
  `Urgency: normal`). Randomness (ephemeral key, salt) comes from `$security` (Go crypto/rand).
  Verified against node:crypto, the RFC 6979 A.2.5 vector and the RFC 8291 appendix A vector.
  No Node sidecar, no extra process in the image.
- **Schedule in local wall-clock time** (`lib/pushSchedule.js`): a cron runs every minute; a
  reminder is due when the device's local time is in `[local_time, local_time + 120 min)` and it
  was not sent for that local date yet; the weekly summary is due Mondays from 08:00. The time
  zone is the IANA name the browser reports (`push_subscriptions.tz`, refreshed on every app
  start); conversion uses PocketBase's `Timezone` binding (Intl in unit tests). DST needs no
  special case: a time inside the spring-forward gap fires right after it, the repeated
  fall-back hour fires once. The image already ships `tzdata`.
- **At most once per key and local date**: new field `push_subscriptions.last_sent`
  (`{ "reminder:<id>" | "weekly": "YYYY-MM-DD" }`, pruned to 14 days). Keys are claimed in a
  transaction before sending, so the cron and a manual run cannot both send; network/5xx/429
  failures release the claim (retried next minute within the window), 404/410 delete the
  subscription.
- **Reminders are skipped when the meal is already logged** that local day (spec: reminders
  should help, not nag). The weekly summary goes to every subscribed device (no separate
  toggle); its body hides kcal when `show_calories` is off or `no_numbers` is on.
- **Routes** (all under `/api/sumlife`, auth): `GET /push/config` (`{ enabled, public_key }`),
  `POST /push/subscribe` (contract route; also refreshes tz and moves an endpoint to the
  current account), `POST /push/unsubscribe`, `POST /push/test`; superuser
  `POST /admin/push/run { now?, owner? }` for operations and deterministic tests. These are
  additive contract extensions. Endpoints must be `https://` unless `PUSH_ALLOW_HTTP=1`
  (e2e mock push service) — limits SSRF from authenticated users. Tightened by ADR-0043: only
  known push-service hosts are accepted.
- **Service worker**: `apps/web/public/push-sw.js`, loaded via Workbox `importScripts`; shows
  `{ title, body, url, tag }` and on click navigates/focuses an open window or opens one; only
  same-origin paths are followed.
- **No keys → feature off**: without `VAPID_*` the config route reports `enabled: false` and the
  UI explains it; `pnpm vapid` prints a key pair in the `web-push` package format.

## Alternatives considered
- Node sidecar with the `web-push` package inside the image — adds a runtime (~50 MB), a process
  supervisor and an internal API; the task prefers staying in PocketBase when the JSVM can do it.
- Bundling `@noble/*` libraries — a large generated vendor file that has to be kept goja-compatible;
  the needed subset is small and fully cross-checked by tests.
- Payload-less pushes (VAPID only) with the service worker fetching the text — the worker has no
  auth token, and ES256 is needed anyway.
- Client-computed fire times or UTC offsets per subscription — break across DST/travel when the
  app is not opened; the server has tzdata.

## Consequences
- Our own crypto is security relevant; it is tested against node:crypto and RFC vectors, uses
  constant-sequence scalar multiplication, but BigInt arithmetic is not constant time. Exposure is
  limited (the VAPID key only authenticates pushes; timing would have to be measured on the
  server's outgoing push requests).
- One encryption ≈ two scalar multiplications plus a signature (tens of ms in goja); fine for a
  household, not for thousands of subscribers.
- Headless Chromium has neither a push service nor notification permission in the default shell:
  e2e stubs `PushManager`/`Notification` for the subscribe flow, delivers pushes to the real
  service worker via the DevTools protocol, and runs that spec with the full Chromium build
  (`channel: 'chromium'`). Real delivery to phones is in `docs/human-verification.md`.
- Logging out does not unsubscribe the device; a later sign-in by another account on the same
  browser moves the subscription to that account on the next app start.
