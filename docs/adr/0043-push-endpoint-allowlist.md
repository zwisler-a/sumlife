# ADR-0043: Only send Web Push to an allowlist of browser push-service hosts

- Status: Accepted
- Date: 2026-12-06
- Task: INT-SSRF-PUSH
- Deciders: agent

## Context
ADR-0030 accepted any `https://` subscription endpoint. A member could therefore register
`https://10.0.0.5/...` or `https://127.0.0.1.nip.io:PORT/...`. The cron and
`POST /api/sumlife/push/test` would then POST to that internal host with server-chosen headers,
and `/push/test` answers `{ sent, failed }`, which tells the member whether the host returned 2xx.
That is a blind POST SSRF limited to https. Real endpoints only ever come from a few push
services, the ones the browser's `PushManager` uses.

## Decision
`lib/push.js` (`isAllowedEndpoint`) accepts an endpoint only when it is
`https://<host>[:443]/<path>` with no user info and the host is on `PUSH_SERVICE_HOSTS`:
`fcm.googleapis.com` (Chrome/Edge Android/Samsung/Opera/Brave), `*.push.services.mozilla.com`
(Firefox), `*.notify.windows.com` (Edge on Windows) or `web.push.apple.com` (Safari/iOS).
`POST /push/subscribe` rejects other hosts with `400 invalid_endpoint`. `sendToSubscription` checks
the stored endpoint again before every send. A subscription that fails the check (stored before
this change) is deleted like a gone subscription (404/410) and is never contacted.
`PUSH_ALLOW_HTTP=1` (e2e mock push service only) still accepts any http(s) URL.

## Alternatives considered
- Reuse the recipe-import host checks (ADR-0040: DNS resolution, private-range checks, pinned
  address through curl). This blocks internal hosts but still lets members send POSTs to any
  public host. It also needs `$os.cmd` with a binary request body. An allowlist is simpler and
  stricter, and the browser chooses the endpoint anyway.
- An operator-configurable extra-host list (e.g. self-hosted UnifiedPush). Nobody needs it yet.
  Add an environment variable if that changes.

## Consequences
- A browser whose push service is not on the list cannot subscribe. If a vendor adds a host, add
  it to `PUSH_SERVICE_HOSTS`.
- Redirects are not refused at the HTTP layer. PocketBase's `$http.send` uses Go's default client,
  which follows redirects and has no option to turn that off. A redirect to an internal address
  could therefore only come from Google, Mozilla, Microsoft or Apple's own push service, and the
  member gets nothing back except success or failure. We accept this residual risk instead of
  moving push delivery to curl.
- Tests: `server/tests/push-endpoint.test.ts`.
