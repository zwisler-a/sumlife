# ADR-0007: Email/password accounts with invite codes, fully isolated

- Status: Accepted
- Date: 2026-12-06
- Task: PLAN
- Deciders: owner

## Context
The owner and possibly family members use the app. Family members share nothing. No email server is planned.

## Decision
Email + password accounts. The first registered user becomes admin; later users need an invite code from the admin. Every user collection is owner-only by access rules. The admin resets passwords manually (no email). Google sign-in is optional and off by default.

## Alternatives considered
- Open registration — anyone reaching the server could sign up.
- Magic links / Google-only — need SMTP or OAuth setup.

## Consequences
No self-service password reset until SMTP is configured.
