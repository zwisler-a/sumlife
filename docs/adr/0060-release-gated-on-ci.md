# ADR-0060: Push the release image from ci.yml, only after the checks and container e2e pass

- Status: Accepted
- Date: 2026-12-06
- Task: INT-RELEASE-GATE (integrator fix pass, release.yml gating)
- Deciders: agent
- Amends: ADR-0012 (the `release.yml` workflow it describes is folded into `ci.yml`)

## Context
`release.yml` ran on every push to `main`, independently of `ci.yml`. Nothing tied it to the CI
result, so `ghcr.io/<owner>/sumlife:latest` was pushed even when lint, the unit tests or the e2e
suite against the container failed. `docs/operations.md` tells owners to update with
`docker compose pull && docker compose up -d` against `:latest`, so they could deploy an image
that failed CI. The spec (deployment section) and ADR-0012 name a separate `release.yml`.

## Decision
- The push job moves into `.github/workflows/ci.yml` as job `release` with
  `needs: [checks, image-e2e]` and runs only for `push`/`workflow_dispatch` on `refs/heads/main`.
  GitHub skips a job whose `needs` failed or were cancelled, so a red run never pushes.
- `packages: write` is granted on the `release` job only; the workflow default stays
  `contents: read`, so pull-request runs never get registry write access.
- The disabled `deploy` job moves with it and now `needs: release`.
- `release.yml` is deleted. `ci.yml` gains `workflow_dispatch` so a manual release still works
  (it runs the full checks first).
- `server/tests/ci-workflow.test.ts` parses the workflows and fails if any workflow other than the
  gated job pushes to ghcr.io, if `release` stops needing both check jobs, or if it can run on
  pull requests.

## Alternatives considered
- **Keep `release.yml`, trigger on `workflow_run` of CI with `conclusion == 'success'`.** Rejected:
  a `workflow_run` run executes in the default-branch context, so `github.sha`/`github.ref` point
  at the newest `main` commit, not the one CI tested. The checkout ref and the `sha-<short>` tag
  would need manual `head_sha` plumbing, and a mistake there pushes an untested commit — the bug
  this ADR fixes. One workflow with `needs:` gates by construction.
- **Push the exact image the e2e job tested.** Rejected for now: e2e loads a single-arch image;
  the release is multi-arch (amd64 + arm64). Both build from the same commit and the GHA cache.

## Consequences
- `:latest` (and `sha-<short>`) only exist for commits whose CI run on `main` passed.
- CI's `cancel-in-progress` also cancels an older `main` run's release when a newer push arrives;
  the newer run then releases, so `:latest` never moves backwards.
- A release now waits for the full CI run (a few minutes longer than before).
- Docs that mention `release.yml` (spec, ADR-0012, plan) describe the original plan; README,
  architecture and operations describe the current setup.
