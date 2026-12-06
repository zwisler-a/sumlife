# ADR-0064: E2e tests wait for a synced, seeded form before typing

- Status: Accepted
- Date: 2026-12-06
- Task: INT-E2E-TARGETS-FLAKE (integrator fix pass, container e2e flakiness)
- Deciders: agent

## Context
'rejects implausible calorie targets in German' (`e2e/targets.spec.ts`) was flaky in the container
CI run and only passed because of `retries: 1`. The test filled "Kalorien pro Tag" right after
`goto`. The page is local-first: it seeds its form from the target in Dexie, and that target only
arrives with the first sync after sign-in. When the test typed before that, the typed value was
lost, the stored 2000 kcal was submitted, the save succeeded and the German range error never
appeared.

## Decision
A test that types into a form seeded from local data first waits until that data is there:
`waitForSyncReady(page, user.id)`, then an assertion on the seeded value
(`toHaveValue('2000')`), then `fill()`, then an assertion that the typed value stuck. The calorie
test now also checks that the rejected value stays in the field. The app code is unchanged: once
the user has edited the form, the existing `touched` guard keeps later syncs from overwriting it.

## Alternatives considered
- Raise `retries` or keep relying on them: this hides the race and costs CI time.
- Hide the form until the first sync has finished: offline-first opening (spec: editing offline)
  needs the form to work with local data only, without waiting for a sync.

## Consequences
The test takes a little longer (it waits for the sync and realtime). Ran 20 times in a row
without retries with no failure, and passes in `pnpm verify` and the container e2e run. New
form tests should follow the same pattern.
