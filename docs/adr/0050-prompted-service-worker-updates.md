# ADR-0050: Prompt for service-worker updates instead of reloading open tabs

- Status: Accepted
- Date: 2026-12-06
- Task: INT-SW-UPDATE
- Deciders: agent

## Context
The PWA used vite-plugin-pwa's `registerType: 'autoUpdate'` with Workbox `skipWaiting` and
`clientsClaim` (ADR-0015). A new deploy's service worker activated at once and every open tab
reloaded as soon as it took control. Anything typed but not saved was lost (a half-filled log
sheet, the custom food form, the targets form). Data already written to Dexie was safe, but the
user got no warning and could not defer the reload.

## Decision
Use `registerType: 'prompt'` and drop `skipWaiting` (keep `clientsClaim`, so the first install still
controls the page and offline works right away). A new worker installs and waits. The app shows a
non-modal "Update verfügbar" banner (`apps/web/src/app/UpdatePrompt.tsx`) with "Neu laden" and
"Später". "Neu laden" sends `SKIP_WAITING` to the waiting worker and reloads once it controls the
page. "Später" hides the banner; the waiting worker activates when all Sumlife tabs are closed, or
when the next update is found. workbox-window reports only the first update in a tab, so
`wireServiceWorker` (`apps/web/src/app/swUpdate.ts`) also watches the registration's `updatefound`
and shows the banner again for later deploys. Open tabs check for a new worker once an hour.

## Alternatives considered
- Keep auto-update and defer the reload until no form is dirty: every form would need to report
  its dirty state, and a form missed later would lose input again.
- Auto-update and save drafts of every form: same coverage problem, more storage.
- Prompt without `clientsClaim`: the first visit would only work offline after a reload.

## Consequences
- Supersedes the "auto-update" part of ADR-0015's PWA setup.
- No input is lost to a deploy. A user who keeps choosing "Später" runs the old version until all
  tabs close; old and new versions share the same Dexie schema only if migrations stay additive
  (as they already must for offline clients).
- Tests: `apps/web/src/app/UpdatePrompt.test.tsx`, `e2e/sw-update.spec.ts`.
