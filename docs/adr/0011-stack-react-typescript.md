# ADR-0011: React, TypeScript, Vite, Tailwind for the frontend

- Status: Accepted
- Date: 2026-12-06
- Task: PLAN
- Deciders: agent (owner agreed to defaults)

## Context
Needs a mature PWA toolchain and libraries for camera, IndexedDB and a later Capacitor wrapper.

## Decision
React 19 + TypeScript (strict) + Vite + vite-plugin-pwa + Tailwind + react-router, pnpm workspaces, Vitest and Playwright.

## Alternatives considered
- SvelteKit — smaller bundle, smaller ecosystem.

## Consequences
Larger JS bundle than Svelte; widest library support.
