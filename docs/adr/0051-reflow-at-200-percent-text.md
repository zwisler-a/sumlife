# ADR-0051: Reflow layouts at 200 % text size (Heute summary, bottom nav, wrap rules)

- Status: Accepted
- Date: 2026-12-06
- Task: INT-A11Y-FONT
- Deciders: agent

## Context
The spec requires WCAG 2.2 AA, which includes 1.4.4 (resize text to 200 %) and 1.4.10 (reflow).
With `html { font-size: 200% }` at 390 x 844 the Heute page was 524–625 px wide: the kcal ring
(`size-28`, rem-based) and the macro column sat in a row that could not wrap, and the bottom nav
clipped "Fortschritt" and hid "Einstellungen". A sweep of all app pages found the same class of
bug in the date switcher, card headers, the Rezepte tab row, the flag checkbox grid
(`CheckGroup`), long e-mail addresses (Einstellungen, Haushalt) and the Haushalt member rows.

## Decision
- Rows that hold text get `flex-wrap` and their text children `min-w-0`; the Heute summary
  column has `basis-40 grow`, so it sits beside the ring at 100 % and moves under it when the ring
  plus 10 rem no longer fit. Unbreakable strings (e-mail addresses) use `overflow-wrap: anywhere`.
- `CheckGroup` uses `repeat(auto-fill, minmax(min(100%, 10rem), 1fr))` instead of a fixed
  two-column grid (two columns on a phone at 100 %, one column at 200 %).
- Bottom nav: two equal halves (`ul` each) around the centred add button. Inside a half the
  items size to their labels (`flex-auto min-w-0`), so all labels fit on one line at 100 % and
  wrap (with `hyphens: auto`, `lang="de"`, and `overflow-wrap: anywhere` as a fallback) only when
  text is enlarged. The nav is now two lists of two links plus the button, not one list of five.
- The add button keeps 4 rem but is capped at 64 px: it is an icon-only control, and at 128 px it
  would take a third of the bar. Icons are px-sized already.
- E2E guard in `e2e/full-a11y.spec.ts`: at 390 px and 200 % root font size no app page scrolls
  sideways, the Heute summary text and every nav label are inside the viewport and not clipped,
  and at 100 % every nav label is a single line.

## Consequences
- Layouts at 100 % look the same on a phone; at 200 % Heute stacks the ring above the macros.
- New pages are covered automatically when added to `APP_PAGES`; components that hard-code a
  non-wrapping row of text will fail the sweep.
- Real OS-level text scaling on Android/iOS (which also scales px in some WebViews) stays on the
  owner checklist in `docs/human-verification.md`.
