# ADR-0053: One meal picker while an AI request is open in the add sheet

- Status: Accepted; partly superseded by ADR-0070 (meal picker)
- Date: 2026-12-06
- Task: INT-AI-REVIEW-MEAL
- Deciders: agent

## Context
The add sheet shows a "Mahlzeit" picker above its tabs. The AI review list (Foto/Text tabs) has its
own "Mahlzeit" picker below the items, prefilled with the meal stored on the queued request. After
"Analysieren" both pickers were on screen in the same dialog, and it was not clear which one counts.

## Decision
While the Foto or Text tab shows a queued request (status card or review list), the add sheet hides
its own picker. The panels report this through `onDetailChange` (`useReportDetail` in
`PhotoPanel.tsx`), which resets to `false` when the panel unmounts, so a tab switch brings the sheet
picker back. The review keeps its picker, because it belongs to the request: a request opened later
from the queue or the "Analyse fertig" badge carries the meal chosen when it was sent, which can
differ from the sheet's current meal.

The multi-item confirm button now reads "{count} Lebensmittel eintragen" instead of "{count}
Einträge eintragen", which repeated the stem.

## Alternatives considered
- Drop the review's picker and use the sheet's picker — loses the stored meal of queued requests
  and ties the review to the add sheet, although it is a self-contained component.
- Keep both and label them differently — still two controls for one value.

## Consequences
The sheet picker only affects the input step of each tab. Any new tab that opens a detail view
with its own meal picker should report it through `onDetailChange` as well.
