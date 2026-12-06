# ADR-0069: Test 200 % text with a wide font; header row and long words wrap

- Status: Accepted
- Date: 2026-12-06
- Task: INT-CI-FONT-REFLOW (integrator fix pass, CI / delivery: image-e2e red on main)
- Deciders: agent

## Context
CI on main (runs 47649082911, 47658657789) failed the three "font scaling 200 %" e2e tests:
`document.scrollWidth` was 423 px in a 390 px viewport on every page. Locally on macOS they
passed. The page only fit with the narrow macOS system font. Ubuntu's fallback font is wider
and so is Roboto on Android. The sticky header row ("Sumlife" plus `SyncStatusIndicator` in a
`justify-between` flex row, fixed `h-12`) could neither wrap nor shrink. Because the release
job needs image-e2e (ADR-0060), no image was pushed after ci.yml took over releasing, and ghcr
`:latest` came from a commit that had failed CI.

Forcing a wide font locally also showed overflows that CI had not reached yet: long German
compounds at 200 % ("Wochenrückblick", "Einstellungen", "Kohlenhydrate") are wider than the
content column, and some flex rows (Details summary on Heute, weight entry rows, the
"Keine Zahlen" toggle) lacked `min-w-0`.

## Decision
- The 200 % helper in `e2e/full-a11y.spec.ts` also forces `Verdana, 'DejaVu Sans', sans-serif`
  on every element. Both are wider than the macOS system font and Roboto, and both exist on the
  platforms we test on (macOS dev machines, Ubuntu CI). The test result no longer depends on the
  machine's font.
- Header row: `min-h-12 flex-wrap` with gaps instead of `h-12`. The right group is
  `min-w-0 flex-wrap`, and the sync label may break. On a narrow screen at large text the status
  moves onto a second header line instead of off-screen. The Heute font test asserts that the
  header row, app name and sync status are fully shown.
- `body { overflow-wrap: break-word }`: a word is broken only when it cannot fit on a line by
  itself, so layouts at 100 % do not change. Flex children that hold text get `min-w-0` where
  needed (DayMicros summary, WeightPage entry, NutritionSettings toggle).

## Alternatives considered
- Install the same font in CI as on macOS: this hides the bug that real Android users with
  large text would see.
- `hyphens: auto` globally: nicer breaks, but it changes paragraph wrapping at 100 %, and
  headless Chromium on Linux may lack hyphenation dictionaries, so it cannot be the guarantee.
- Truncate the sync label with an ellipsis: this would hide status text at 200 %, which goes
  against WCAG 1.4.4.
- `overflow-wrap: anywhere` globally: this also shrinks min-content widths, so buttons and chips
  could break letter by letter even at 100 %.

## Consequences
- The font tests are stricter than before and the same on every OS. New layouts must reflow with
  a wide font.
- At 200 % with a wide font, a very long word may break without a hyphen. That is readable and
  better than scrolling sideways.
- Once CI is green, the release job pushes `:latest` again from a commit that passed CI.
