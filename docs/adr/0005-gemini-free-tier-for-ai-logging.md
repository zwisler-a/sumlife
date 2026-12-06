# ADR-0005: Use the Gemini API free tier for photo and text logging

- Status: Accepted
- Date: 2026-12-06
- Task: PLAN
- Deciders: owner

## Context
Photo logging needs a vision model at near-zero cost. The owner accepted that on the free tier Google may use prompts and images to improve its products.

## Decision
Call Gemini (Flash model, structured JSON output) from a PocketBase hook so the key stays server-side. Photos are never stored. No API key is available during the build: everything is developed and tested against mocks (`GEMINI_MOCK=1`); the owner adds the key at the end and runs `pnpm eval:photos`.

## Alternatives considered
- Paid tier / other vision APIs — cost.
- Self-hosted vision model — hardware and accuracy.

## Consequences
Prompt quality and portion accuracy are unverified until the key exists (tracked in docs/human-verification.md). Free-tier rate limits are shared by the household.
