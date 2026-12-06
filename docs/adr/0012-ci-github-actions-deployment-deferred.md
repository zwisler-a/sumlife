# ADR-0012: GitHub Actions for CI and image builds; deployment deferred

- Status: Accepted
- Date: 2026-12-06
- Task: PLAN
- Deciders: owner

## Context
The owner wants GitHub pipelines but will settle deployment later.

## Decision
`ci.yml` runs lint, typecheck, tests, image build and e2e. `release.yml` builds and pushes the image to ghcr.io; its deploy job exists but is disabled. `android.yml` builds the APK on tags.

## Consequences
A deploy step must be added once the VPS deploy method is known.
