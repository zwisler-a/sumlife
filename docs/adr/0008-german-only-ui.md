# ADR-0008: German-only user interface

- Status: Accepted
- Date: 2026-12-06
- Task: PLAN
- Deciders: owner

## Context
All users speak German.

## Decision
UI text is German only, kept in per-feature string files under `apps/web/src/i18n/de/` so strings stay out of components. No language switcher.

## Alternatives considered
- German + English — extra work without users.

## Consequences
Adding a language later is possible because strings are already centralised.
