# ADR-0066: Hide kcal and macros on the AI review in "Keine Zahlen" mode

- Status: Accepted
- Date: 2026-12-06
- Task: INT-NUT8-AI-REVIEW (integrator fix pass, NUT-8 Keine Zahlen)
- Deciders: agent

## Context
ADR-0028 lists the screens that hide kcal/macro numbers when `useNumbersVisible()` is false and
names the only exceptions (quick-add, custom food form, targets). The AI review used by photo,
text and voice logging (LOG-9, LOG-10, LOG-12; `features/photo/AiReview.tsx`) was built without
the hook and still showed kcal per item, "x kcal pro 100 g" per item and a total line with kcal
and protein grams. That breaks NUT-8 ("hides calories") on a main logging path.

## Decision
The AI review calls `useNumbersVisible()`. When numbers are hidden it does not render the per-item
kcal (`ai-review-kcal`), the per-100 line (`ai-review-kcal-per-100`) or the total
(`ai-review-total`). Everything needed to check the estimate stays: names, amounts and units,
confidence badges, the low-confidence hint, the AI notes, add/remove and the meal picker. The
review is a logging screen, not a data-entry screen where the user types kcal on purpose, so it
is not one of ADR-0028's exceptions. The label photo flow is unchanged: it fills the custom food
form, which is an exception.

## Alternatives considered
- Replace the totals with quality feedback for the reviewed items: the quality rules work on whole
  days/weeks (ADR-0028) and the feedback appears on Heute right after confirming.
- Hide only kcal but keep protein grams: NUT-8 is one mode that hides calories and macros.

## Consequences
The review is a little shorter in "Keine Zahlen" mode. Unit tests (`photo.test.tsx`) cover both
ways of switching numbers off and the normal mode; `e2e/nutrition.spec.ts` checks the text review
in the real app. ADR-0028's rule still holds: new screens that render kcal/macros must call
`useNumbersVisible()`.
