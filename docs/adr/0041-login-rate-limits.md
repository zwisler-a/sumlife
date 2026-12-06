# ADR-0041: Switch on PocketBase rate limits for logins, registration and share links

- Status: Accepted
- Date: 2026-12-06
- Task: INT-BRUTEFORCE
- Deciders: agent

## Context
PocketBase ships with rate limiting switched off (`settings.rateLimits.enabled = false`) and no
migration changed that: 30 wrong passwords in a row on
`/api/collections/users/auth-with-password` all got 400, none was throttled, and the same held
for `_superusers` (the `/_/` dashboard login). ADR-0010 relies on "PocketBase login protects the
app", and ACC-10 share links make the server reachable by outsiders, so the login is the only
barrier. PocketBase limits per client IP; behind a reverse proxy every client has the proxy's IP
unless `trustedProxy` names the forwarding header.

## Decision
- Migration `1797000000_t18_rate_limits.js` enables the limiter with these rules (per IP and
  label; `*:auth` is counted per auth collection):
  - `*:auth` (password, OAuth2 and OTP logins of `users` and `_superusers`): 10 per 60 s
  - `*:requestPasswordReset`, `*:requestVerification`, `*:requestOTP`: 5 per 60 s each
  - `/api/sumlife/register` (invite code guessing): 10 per 60 s
  - `/api/sumlife/share/` (share token guessing): 30 per 60 s
- PocketBase's pre-filled (never enabled) defaults `/api/` (300/10 s), `*:create` (20/5 s) and
  `/api/batch` (3/1 s) are dropped: a first sync of an offline device can create far more
  records than that, and the first matching rule in list order wins, so `/api/` would shadow the
  share rule. If an operator had already enabled rate limiting, their rules are kept after ours.
- `auth-refresh` is not limited (`*:authRefresh` is a separate label), so session refreshes and
  sync are unaffected. The UI already shows "Zu viele Versuche …" on HTTP 429.
- The migration does not set `trustedProxy` (it depends on the proxy). `docs/operations.md`
  tells operators to set "User IP proxy headers" (`X-Forwarded-For`, or `CF-Connecting-IP` /
  `X-Real-IP`) in the dashboard when Sumlife runs behind a reverse proxy.
- Tests: the shared e2e PocketBase switches the limiter off through an e2e-only migration
  (`e2e/scripts/pb_migrations_e2e`, skipped with `E2E_RATE_LIMITS=prod`) because the whole suite
  logs in from 127.0.0.1; `e2e/rate-limit.spec.ts` starts its own PocketBase with the production
  settings and proves throttling of user, superuser, registration and share requests.
  `scripts/docker-test.sh` checks that the 11th wrong login against the image gets 429 and
  switches the limiter off over the API before running the suite against the container.

## Alternatives considered
- Account lockout after N failures (per e-mail) — lets anyone lock the owner out; PocketBase has
  no built-in lockout either, so it would need a custom hook around its auth endpoint.
- Rate limiting only in the reverse proxy — not every deployment has one (VPN setup, ADR-0010)
  and it is easy to forget; the app should be safe on its own.
- Keeping PocketBase's catch-all defaults — risk of throttling legitimate sync bursts and
  shadowing the narrower share rule.

## Consequences
- Online password guessing drops to 10 tries per minute per IP and auth collection; with the
  8-character minimum this makes brute force impractical. Distributed attacks from many IPs are
  not stopped (out of scope, like the rest of network security in ADR-0010).
- Several household members behind one NAT share a bucket; 10 logins per minute is ample for
  that.
- Behind a reverse proxy without `trustedProxy`, all clients share one bucket, so an attacker
  could throttle everyone's logins for a minute at a time — hence the operations note.
- The e2e suite against the Docker image (CI) needs a superuser to switch the limiter off, which
  `scripts/docker-test.sh` already creates.
