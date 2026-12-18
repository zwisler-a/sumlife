# ADR-0074: Deploy by triggering an n8n webhook from CI

- Status: Superseded by ADR-0080
- Date: 2026-12-07
- Task: POST-BUILD
- Deciders: owner
- Resolves: the open deploy method from ADR-0012

## Context
The CI `deploy` job was disabled because the deploy method was still open (ADR-0012). The owner
runs n8n and wants CI to trigger an n8n workflow that updates the VPS.

## Decision
After `release` pushes the image to ghcr.io, the `deploy` job sends a GET to the webhook with
HTTP basic auth. The webhook node is configured for GET, and a POST got 404 "not registered for
POST requests". The build info is in the query string:
`image=ghcr.io/<repo>:latest`, `pinned_image=ghcr.io/<repo>:sha-<short>`, `sha`, `run_url`.
URL, user and password are repository secrets (`DEPLOY_WEBHOOK_URL`, `DEPLOY_WEBHOOK_USER`,
`DEPLOY_WEBHOOK_PASSWORD`). The repository is public, so none of them are in the code. If the
URL is not set, the job skips. curl retries transient errors (timeouts, 429, 5xx) 3 times and fails the job on any other non-2xx answer.

## Alternatives considered
- SSH from CI to the VPS: it needs a deploy key and an open SSH port for GitHub's runners. The
  owner already runs n8n.
- Watchtower polling ghcr.io: no feedback in CI, and the update is delayed.

## Consequences
- Every green push to `main` deploys. The deploy is only as good as the n8n workflow, which lives
  outside this repo.
- A failing webhook turns the CI run red, even though the image is already published.
