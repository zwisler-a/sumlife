# ADR-0010: Network access, VPN and HTTPS are out of scope

- Status: Accepted
- Date: 2026-12-06
- Task: PLAN
- Deciders: owner

## Context
The owner's infrastructure already handles network access and TLS for the VPS.

## Decision
The app neither configures nor depends on a VPN, reverse proxy or certificates. The container serves plain HTTP on port 8090; PocketBase login protects the app. Deployment specifics are deferred.

## Consequences
PWA install and camera need HTTPS in production — provided by the owner's setup. Local dev uses localhost (a secure context).
