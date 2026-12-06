# ADR-NNNN: Release hardening: test suites, invite scoping, label-in-name rows

- Status: Accepted
- Date: 2026-12-06
- Task: T17
- Deciders: agent

## Context
T17 adds the release suites (full journey, security, offline, PWA audit, accessibility,
performance) and asks for "Lighthouse CI or equivalent" for the PWA audit and axe checks with no
serious/critical violations. Running them surfaced three real defects: (1) the `invites` rules
(`@request.auth.role = "admin"`) let the admin of *any* household list, read and delete every
open invite, so an admin of household B could read household A's codes and join it; (2) axe
`label-content-name-mismatch` (WCAG 2.5.3 Label in Name, level A) on the diary rows, the recent
list, recipe and custom-food cards and weight entries: their `aria-label` ("Magerquark
bearbeiten") did not contain the visible amount/kcal text inside the control; (3) muted text on
the selected option background in dark mode had a contrast of 4.08:1 (< 4.5:1).

## Decision
- **PWA audit via Chromium's own installability check** (DevTools protocol
  `Page.getInstallabilityErrors` + `Page.getAppManifest`) plus explicit manifest/icon/service
  worker/offline checks in `e2e/full-pwa.spec.ts`, instead of Lighthouse CI.
- **Accessibility** with `@axe-core/playwright` (new e2e dev dependency), tags `wcag2a`,
  `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`, light and dark colour scheme; serious and
  critical violations fail the test.
- **Invites** are scoped to the inviting household: new migration
  `1796900000_t17_invite_rules.js` sets list/view/delete to
  `@request.auth.role = "admin" && @request.auth.household != "" && created_by.household = @request.auth.household`.
- **Stretched controls** for list rows: the button/link wraps only its visible label (food name,
  recipe name, date of a weight entry) and keeps its accessible name ("Magerquark bearbeiten");
  a `.stretched` utility in `theme.css` (an `::after` overlay on the nearest `relative`
  ancestor) keeps the whole row clickable and draws the focus ring around the row. Amount and
  kcal sit next to the control in the same list item. Four e2e assertions that read the amount
  from the button now read it from the row (`entryRow()` in `e2e/fixtures/logging.ts`).
- **Dark `--sl-primary-soft`** changes from `#14532d` to `#12432a` (muted text 5.05:1, primary
  text 6.47:1 on it).
- The 404 page gets a real `<h1>`.
- `.webmanifest` is served as `application/manifest+json` by a small `routerUse` middleware
  (`pb_hooks/static.pb.js`); PocketBase's static handler sent `text/plain` in the container.
- **Performance budget** (`e2e/full-performance.spec.ts`): initial JS ≤ 300 kB gzip (currently
  ~250 kB, one chunk), all JS ≤ 360 kB, CSS ≤ 20 kB, zxing WebAssembly never in the initial
  load; search p95 < 300 ms; first load < 3 s, repeat load < 1 s (spec values). The bundle check
  is skipped when the suite runs against a container (no local `dist`).

## Alternatives considered
- Lighthouse CI — its PWA category was removed in Lighthouse 12, it needs its own Chrome and
  server setup, and would only re-run the same Chromium installability logic we query directly.
- Disabling the axe rule `label-content-name-mismatch` — it is a level-A WCAG criterion and the
  spec requires WCAG 2.2 AA; the restructure is small.
- Accessible names made of the full visible text ("Magerquark 200 g 134 kcal bearbeiten") —
  would also pass, but changes every name that ~30 existing tests and voice-control users rely
  on, and is verbose when moving through buttons.
- Code-splitting routes now to shrink the 870 kB (raw) main chunk — not needed for the budget;
  left as an option if the budget is ever exceeded.

## Consequences
- An admin no longer sees invites of other households (only relevant with several households on
  one server; the hook-based invite list was already scoped).
- New list rows should follow the stretched pattern (wrap the label, put details next to it).
- Raising a performance budget needs a new ADR.
