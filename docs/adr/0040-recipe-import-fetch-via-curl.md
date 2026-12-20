# ADR-0040: Fetch recipe pages through curl with per-hop checks and a pinned address

- Status: Superseded by ADR-0086 (recipe import removed)
- Date: 2026-12-06
- Task: INT-SSRF (integrator fix for T16 / DB-6)
- Deciders: agent

## Context
ADR-0032 guarded `POST /api/sumlife/import/recipe-url` with a string check on the first URL only.
A review showed three bypasses that need no setup: a public URL that redirects to `127.0.0.1` (the
JSVM `$http.send` uses Go's `http.DefaultClient`, which follows up to 10 redirects with no hook),
wildcard-DNS names such as `127.0.0.1.nip.io` or `localtest.me` that resolve to loopback, and IP
shorthands such as `127.1` or `0177.0.0.1` that the regex missed. `$http.send` also reads the whole
body into memory. The JSVM (PocketBase 0.40.6) offers no redirect switch, no body limit and no
resolver API, but it can run commands (`$os.cmd`).

## Decision
The hook fetches pages with **curl** (`lib/recipeImport.js` → `fetchPage`), not `$http.send`:
- `checkUrl` accepts only plain ASCII host names or canonical dotted-quad IPv4. Numeric shorthands
  (`127.1`, octal, hex, a single integer, leading zeros), whitespace, control characters and
  backslashes are refused. Without `RECIPE_IMPORT_ALLOW_PRIVATE=1` it also refuses names that carry
  a private IPv4 (`127.0.0.1.nip.io`, `10-0-0-1.sslip.io`) and more reserved ranges (192.0.0/24,
  documentation, 198.18/15).
- Each hop resolves the name with the system resolver (`getent ahosts` in the Alpine image,
  `dscacheutil` on macOS for development). **Every** resolved address must be public (IPv4 not in a
  private/loopback/link-local/CGNAT/reserved range; IPv6 only in 2000::/3, 6to4 checked by its
  embedded IPv4, Teredo/documentation/ORCHID refused). The request is then pinned to a checked
  address with `--connect-to ::<ip>:<port>` (empty source host matches whatever host curl parses),
  so curl neither resolves the name again nor connects anywhere else. TLS still checks the name.
- curl runs with `-q` (no `.curlrc`), `--proto =http,https`, `--max-redirs 0`, `--noproxy '*'`,
  15 s total / 10 s connect timeout and `--max-filesize 3000000`. Pages over 3 MB fail (502) instead
  of being cut, so memory stays bounded.
- Redirects are followed by hand, at most 5. Each `Location` goes through the same URL check,
  resolution and pinning. A refused target answers 400 `blocked_url` without any request to it; a
  loop answers 502.
- The Docker image installs `curl` (`apk add curl`, about 1 MB). Without curl the route answers 502
  and logs the error.

## Alternatives considered
- Keep `$http.send` and only refuse 3xx — impossible: the Go client follows redirects before the
  hook sees the response, and there is no final URL to check afterwards.
- Resolve names over DNS-over-HTTPS with `$http.send` — sends every imported host name to a third
  party, and the fetch would still resolve again and still follow redirects.
- A list of wildcard-DNS services (nip.io, sslip.io, localtest.me, …) — never complete; the
  resolved-address check covers them all. The embedded-IPv4 check stays as a cheap first filter.
- Refuse all redirects — many recipe sites redirect http → https or to `www.`; checked hops keep
  those working.

## Consequences
- Supersedes the "Server-side fetch safety" part of ADR-0032; the rest of ADR-0032 stands.
- Remaining risk, accepted: the resolver and curl see the same DNS answer because the address is
  pinned, so classic DNS rebinding no longer works. What stays: an address that is public but
  routes to something internal (e.g. a NAT or a cloud provider's public metadata alias) is not
  detected, and the 400/422/502 answers still tell a signed-in member whether a *public* host and
  port answer. Only signed-in household members can call the route.
- Host names with non-ASCII letters (IDN) must be entered in punycode (`xn--…`); they answer
  `invalid_url` otherwise.
- Each hop starts two short processes (getent, curl); fine for a manual, rare action.
- The e2e PocketBase still sets `RECIPE_IMPORT_ALLOW_PRIVATE=1`; with it, resolution and pinning
  are skipped but every hop is still URL-checked and curl still does not follow redirects itself.
