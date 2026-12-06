# ADR-0056: Set the document title per route from a route handle

- Status: Accepted
- Date: 2026-12-06
- Task: INT-A11Y-TITLE
- Deciders: agent

## Context
Every route had the document title "Sumlife" (the static `<title>` in `apps/web/index.html`).
Screen reader users, the browser tab strip, the history list and the Android task switcher could
not tell pages apart (WCAG 2.4.2 Page Titled). Nothing in `apps/web/src` set `document.title`.

## Decision
- Each route in `appRoutes`, `bareRoutes` and the 404 route gets `handle: title('<key>')`. The keys
  live in a new i18n file `apps/web/src/i18n/de/titles.ts`; the format is
  `"{page} – Sumlife"`, e.g. "Fortschritt – Sumlife".
- `DocumentTitle` (in `apps/web/src/app/DocumentTitle.tsx`) reads the deepest matched route with a
  `handle.title` via `useMatches()` and sets `document.title` in an effect. Both `AppLayout` and
  `BareLayout` render it, so every page is covered without touching the feature pages.
- Titles are static per route, not per record: the recipe editor is "Rezept bearbeiten", not the
  recipe name. Most page titles match the page's `<h1>`; the onboarding page uses "Einrichtung"
  instead of its greeting "Willkommen bei Sumlife" to avoid "Sumlife" twice, and the share report
  uses "Ernährungsbericht".
- `index.html` keeps `<title>Sumlife</title>` as the fallback before the app starts (the Docker
  smoke test and the SPA fallback check rely on it).

## Consequences
- New routes must add `handle: title('<key>')` and a key in `titles.ts`. The unit test
  `documentTitle.test.tsx` fails when a leaf route has no title or two routes share one, and it
  counts the routes, so a new route has to be added to its table.
- A page that wants a record-specific title (e.g. the recipe name) can later set
  `document.title` itself; it would need to run after `DocumentTitle`'s effect.
- `RequireAuth` shows nothing while it redirects; during that moment the previous title stays.
