# ADR-0063: Publish PocketBase on 127.0.0.1 in the example compose file

- Status: Accepted
- Date: 2026-12-06
- Task: INT-COMPOSE-EXPOSURE (integrator fix pass, docker-compose.example.yml exposure)
- Deciders: agent

## Context
`docker-compose.example.yml` published `'8090:8090'`, which Docker binds on all host interfaces
(and Docker's iptables rules bypass ufw on many VPS setups). Port 8090 is plain HTTP and serves
auth, the superuser dashboard `/_/` and the `pbinstall` token link that PocketBase prints to the
logs on the first start. The documented Caddy setup already proxies to `127.0.0.1:8090`, and the
rate-limit section only trusts `X-Forwarded-For` when 8090 is reachable solely through the proxy.

## Decision
The example publishes `'127.0.0.1:8090:8090'`. A comment and `docs/operations.md` say to use the
VPN address instead for a VPN-only setup (ADR-0010). `server/tests/compose-example.test.ts`
checks the file, and with Docker available checks that `docker compose config` resolves the port
to `host_ip: 127.0.0.1`.

## Alternatives considered
- Keep `8090:8090` and rely on the host firewall — Docker-published ports often skip ufw/firewalld
  rules, so a forgotten setting exposes the first-start installer link unencrypted.
- No published port, proxy on a shared Docker network — needs the proxy in Docker too; the doc
  uses a host Caddy.

## Consequences
A fresh copy of the example is reachable only from the host itself until a reverse proxy or VPN
is set up. Testing from another machine over plain HTTP needs an explicit change of the binding.
