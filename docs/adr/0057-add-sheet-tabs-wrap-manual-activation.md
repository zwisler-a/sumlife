# ADR-0057: Wrap the add sheet tabs and use the ARIA tabs pattern with manual activation

- Status: Accepted
- Date: 2026-12-06
- Task: INT-ADDSHEET-TABS
- Deciders: agent

## Context
At 390 px the add sheet's tab row (Zuletzt, Suche, Barcode, Foto, Text) scrolled sideways with
no hint, so "Text" was cut off at the right edge. The row had `role="tablist"`/`role="tab"` but
no keyboard pattern: every tab was its own Tab stop and the arrow keys did nothing. The Barcode
panel opens the camera as soon as it mounts.

## Decision
The tab row wraps (`flex-wrap`) and each chip grows to fill its row (`flex-auto`, `px-3`), so at
phone width all five chips sit on one row and at large text sizes they wrap onto more rows instead
of hiding off-screen. Keyboard: roving tabindex (only the selected tab has `tabindex=0`); Arrow
Left/Right (wrapping), Home and End move focus between tabs; Enter or Space selects the focused tab
(manual activation, the native button click).

## Alternatives considered
- Keep horizontal scrolling and add a fade hint — still hides a choice; a hint is easy to miss.
- Equal grid with five columns — at 320 px or with larger text "Barcode" no longer fits.
- Automatic activation (focus selects) — arrowing past "Barcode" would start the camera and ask for
  permission; the APG recommends manual activation when showing a panel has side effects.

## Consequences
All input types are visible without scrolling. Keyboard users get one Tab stop for the tab row.
With very large text the row takes two or three lines, which pushes the panel down a little.
