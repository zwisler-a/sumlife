# ADR-0003: Self-hosted PocketBase in a single Docker image

- Status: Accepted
- Date: 2026-12-06
- Task: PLAN
- Deciders: owner

## Context
The owner wants data "as local as possible", has a VPS that easily runs one Docker image, and needs accounts plus sync across devices.

## Decision
Use PocketBase (SQLite, auth, realtime, JS hooks) as the backend. It also serves the built PWA. Everything ships as one Docker image with one data volume.

## Alternatives considered
- Supabase (managed or self-hosted) — managed is not local; self-hosted needs many containers.
- Custom Node/Postgres backend — more code and ops for the same features.

## Consequences
Very simple ops. Server-side logic is limited to PocketBase's JS hook runtime; anything it cannot do needs a decision (e.g. Web Push crypto).
