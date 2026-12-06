# Sumlife — agent rules

Sumlife is a private, local-first food tracking PWA (German UI) with a self-hosted PocketBase backend, shipped as one Docker image. The full product spec is `docs/spec.md`; technical contracts are `docs/architecture.md`; the work breakdown is `docs/plan/tasks.md`.

## Autonomous mode

This project is built by multiple agents **without any human interaction**. Never ask the user a question and never wait for input.

- When something is ambiguous, pick the option that best fits `docs/spec.md`, implement it, and record it as an ADR (see below).
- When something truly needs a human (a physical device, a real phone, a missing secret), build everything else, use mocks, and add a line to `docs/human-verification.md`.
- Never weaken a test to make it pass. Never delete another task's tests. Never skip `pnpm verify`.
- Never commit secrets. `.env` is untracked.
- **No `GEMINI_API_KEY` exists during the build.** All AI features are built and tested against mocks (`GEMINI_MOCK=1`); never block on a live call. The owner adds the key at the end.

## Architecture Decision Records

Decisions are tracked as ADRs in `docs/adr/` (index: `docs/adr/README.md`, template: `docs/adr/template.md`). Read the accepted ADRs before starting a task.

- Write an ADR for any decision a later reader would ask "why?" about: library choice, data/contract change, deviation from spec or architecture, workaround for a platform limit, security trade-off. Skip trivial choices (variable names, file layout inside your feature).
- In a task worktree, name it `docs/adr/pending-<task id>-<slug>.md` with `Status: Accepted` and `ADR-NNNN` left as is. **Do not number it and do not edit the README index** — the integrator numbers pending ADRs at merge.
- To reverse an earlier decision, write a new ADR that says "Supersedes ADR-XXXX"; the integrator updates the old one's status. Never delete or rewrite accepted ADRs.

## Stack (fixed — do not swap)

- pnpm workspaces, Node 22, TypeScript strict everywhere.
- `apps/web`: React 19, Vite, react-router, Tailwind CSS, vite-plugin-pwa (Workbox), Dexie + dexie-react-hooks, zod.
- `packages/shared`: types, zod schemas, nutrition math, i18n-free pure logic. Imported by web and by tests.
- `server`: PocketBase (pinned version in `server/POCKETBASE_VERSION`), JS migrations in `server/pb_migrations`, JS hooks in `server/pb_hooks`.
- `android`: Capacitor shell (Release 2, task T14).
- Tests: Vitest (unit, in each package), Playwright (`e2e/`).

## Commands

- `pnpm install` — install everything.
- `pnpm dev` — PocketBase + Vite dev server.
- `pnpm verify` — lint + typecheck + unit tests + Playwright e2e. **Must pass before every commit that ends a task.**
- `pnpm docker:test` — build the image and smoke-test `/api/health` and the app shell.

## Parallel work rules

- Several agents run at once in separate git worktrees. Stay inside the paths your task owns (listed in `docs/plan/tasks.md`). Shared files (`packages/shared/src/index.ts`, router, nav, i18n index) may only get **additive** edits: append exports, routes, keys. Never reorder or rewrite other tasks' lines.
- Ports: never hard-code. Read `SUMLIFE_PORT_BASE` (default 8090). PocketBase = base, Vite = base+1, Playwright preview = base+2. Your task prompt gives you a base.
- Secrets live in `/Users/zwisler/workspace/sumlife/.env` (absolute path, untracked; worktrees don't contain it). Load via `SUMLIFE_ENV_FILE` defaulting to that path. Tests must pass **without** secrets: Gemini is mocked when `GEMINI_MOCK=1` or no key is present.
- German UI strings go in `apps/web/src/i18n/de/<feature>.ts`, one file per feature, registered additively in `apps/web/src/i18n/de/index.ts`. No English text in the UI.
- Git: work on branch `task/<id>`. Commit in small steps with clear messages. When finished, **run `git switch --detach`** so the branch is free for reviewers and fixers in other worktrees. End every commit message with:
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- Do not push to GitHub unless your task says so.

## Definition of done (every task)

1. Every acceptance criterion in the task's section of `docs/plan/tasks.md` is met and covered by a test.
2. `pnpm verify` passes on your branch.
3. Decisions recorded as pending ADRs; anything needing a human in `docs/human-verification.md`.
4. Your section in `docs/STATUS.md` updated (status, summary, known gaps).

## Android build environment (T14 only)

- `JAVA_HOME="$HOME/Applications/Android Studio.app/Contents/jbr/Contents/Home"` (JDK 21). Do not use Homebrew's JDK 24 for Gradle.
- `ANDROID_HOME="$HOME/Library/Android/sdk"` (platforms 35/36, build-tools 34–36).
