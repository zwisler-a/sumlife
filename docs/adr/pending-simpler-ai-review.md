# ADR-NNNN: One clear action on the AI review

- Status: Accepted
- Date: 2026-12-21
- Task: post-build (add flow)
- Deciders: owner (one clear way to log), agent (layout)

## Context
After a photo (or text/voice) analysis the add sheet showed the tab chips (Text, Foto, Suche,
Zuletzt, Barcode), the review list with a ✕ per item, „Lebensmittel hinzufügen“, a time field and
„Eintragen“/„Verwerfen“. The action that actually logs was the last control after scrolling, and
„Lebensmittel hinzufügen“ (which only opens a search to extend the list) read like the action
that adds the meal. The owner found it unclear how to actually add one thing. While an analysis
was running the card also had a „Fertig“ button that only closed the sheet, next to the sheet's ✕.

## Decision
- While an AI request is open (status card or review) the add sheet hides its tab chips, like it
  already hid its time field (ADR-0070). Verwerfen or ✕ lead back.
- The review shows its time field at the top. „Eintragen“ / „N Lebensmittel eintragen“ is the only
  primary button, in a footer that stays at the bottom of the sheet (sticky), with the total and a
  quiet „Verwerfen“.
- Extending the list is a link-style „+ Weiteres Lebensmittel“ directly under the list.
- The waiting card drops „Fertig“; the sheet's ✕ closes it (the hint already says so) and the
  badge reports the result. Only „Verwerfen“ (and „Erneut versuchen“ after a failure) remain.

## Alternatives considered
- Logging each item with its own button — more buttons, and one photo is one meal group
  (ADR-0075).
- Moving „Verwerfen“ into a menu — hides a common action behind another tap.

## Consequences
- Photo, text and voice reviews share the layout (all use `AiReview`).
- The Foto tab's input step (take/pick photo, label photo) is unchanged.
