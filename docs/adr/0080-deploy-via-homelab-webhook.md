# ADR-0080: Deploy through the homelab webhook (tollgate) instead of n8n

- Status: Accepted
- Date: 2026-12-18
- Task: POST-BUILD
- Deciders: owner

## Context
Sumlife ran as a hand-managed container on the VPS, updated by an n8n workflow (ADR-0074). The
owner now manages it as the `sumlife` stack in the homelab-nas repo, deployed by tollgate, at
`https://sumlife.home.zwisler.dev`. That repo already has a webhook receiver for image updates
(`hooks.home.zwisler.dev`, used by Pushy).

## Decision
After `release` pushes the image, the `deploy` job sends `POST
https://hooks.home.zwisler.dev/hooks/sumlife` with the header `X-Webhook-Token`, taken from the
repository secret `DEPLOY_HOOK_TOKEN`. The receiver answers 200 at once; tollgate then pulls
`ghcr.io/zwisler-a/sumlife:latest` and restarts the stack. Without the secret the job skips.
The old secrets `DEPLOY_WEBHOOK_URL`, `DEPLOY_WEBHOOK_USER` and `DEPLOY_WEBHOOK_PASSWORD` are no
longer used.

## Alternatives considered
- Keep n8n — a second deploy path next to the homelab's own, and the container was outside git.

## Consequences
- Stack config, secrets (Gemini key, VAPID keys) and the route live in homelab-nas; the server
  address changes to `sumlife.home.zwisler.dev`.
- The CI run shows only that the pull was started; the result is in the receiver's and tollgate's logs.
