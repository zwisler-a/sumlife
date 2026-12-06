# ADR-0002: Ship a PWA instead of native app-store apps

- Status: Accepted
- Date: 2026-12-06
- Task: PLAN
- Deciders: owner

## Context
Private/family use, no wish to handle app stores. Devices: an Android phone and a laptop.

## Decision
Build one installable PWA (React) for all devices. Native capabilities that browsers lack are handled separately (see ADR-0006).

## Alternatives considered
- Native Android + separate desktop/web app — two codebases, sideloading updates.
- Flutter for all targets — one codebase but weaker web/PWA story.

## Consequences
One codebase, updates by redeploying files. No Health Connect, widgets or reliable background work in the PWA itself.
