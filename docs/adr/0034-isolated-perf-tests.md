# ADR-0034: Run latency budgets in an isolated Playwright project; wait for loaded data in tests

- Status: Accepted
- Date: 2026-12-06
- Task: INT-4 (integrator fix pass, test reliability)
- Deciders: agent

## Context
`pnpm verify` failed intermittently on main. (1) The unit test "setting off: 500 kcal remaining"
waited for 500 kcal remaining, but with `activity_adjust = off` Heute also shows 500 before
`activity_days` has loaded. The wait could resolve early, and then `getByTestId('activity-card')`
failed (3 of 9 runs). (2) The food-search p95 budgets (< 300 ms) ran alongside all other e2e
tests across every worker. On a loaded machine p95 reached 322 to 382 ms; run alone it was
118 ms (p50 40 ms). (3) The phone full journey exported JSON (built on the server) before the
weight saved just before had synced, so the export sometimes lacked 72.1 kg.

## Decision
- Unit tests that check a value which equals the not-yet-loaded state first wait for proof that
  the data has loaded (here `findByTestId('activity-card')` showing 640 kcal), then assert.
- E2E tests that measure latency or load times carry the tag `@perf`. They run in their own
  Playwright project `perf` (`grep: /@perf/`, `dependencies: ['chromium']`, `workers: 1`), so
  they start only after all other tests and run one at a time. The `chromium` project excludes
  them (`grepInvert`). The budgets themselves are unchanged.
- E2E steps that read server-side results of client writes first poll the server until those
  writes have synced (as the log-entry check already did).

## Alternatives considered
- Raise the p95 limit or add retries: hides real regressions; the spec budget is 300 ms.
- Run the whole e2e suite with fewer workers: slower for every run, and still not isolated.
- `test.describe.configure({ mode: 'serial' })`: only serialises within a file; other workers
  keep running.

## Consequences
The perf project adds a short serial tail (about 15 s) to the e2e run. If any `chromium` test
fails, Playwright skips the perf project for that run. New timing-based tests must be tagged
`@perf`.
