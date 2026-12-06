# ADR-0038: Use Heute's per-day target in Fortschritt and the Monday push

- Status: Accepted
- Date: 2026-12-06
- Task: INT-INT4-NUT9
- Deciders: agent

## Context
Heute shows the target version valid on the day, of the day's type when training days are on
(NUT-9, ADR for T16), plus the activity bonus (INT-4, ADR-0031). Fortschritt's weekly summary
used day-type targets but no activity bonus. The Monday "Deine Woche" push took one general
target valid at the end of the week and ignored day types, the activity bonus and target versions
that changed during the week. The three views could report different targets for the same days.

## Decision
One rule everywhere: the target of a day = version valid that day → day-type target when training
days are on (fallback: general) → plus `activityBonusKcal(active kcal, activity_adjust)` with the
preferred activity source (macros unchanged). The weekly target is the average of those per-day
targets over the logged days that have a target (as `weeklySummary()` already did).
- Web: `weeklySummary()` takes an optional `activityBonus(date)`; `useWeeklySummary` passes it
  from `useActivityRange` + `useActivityAdjust`, so the average, the chart markers and the focus
  rules use the adjusted targets.
- Server: the JSVM cannot import `@sumlife/shared`, so `lib/share.js` (which already mirrors
  `targetForDate`/`resolveDayType`) gets mirrors of `activityBonusKcal` and `activityByDate`
  plus `dayTargetsKcal()` and `averageTargetKcal()`. `push.weeklyStats()` loads profile,
  targets, activity days and (when training days are on) workouts, and resolves workout dates in
  the subscription's time zone.

## Alternatives considered
- Average of the targets over all 7 days — differs from Fortschritt, which averages logged days.
- Keep one week-end target in the push and only mention it — the user sees two different "Ziel"
  numbers for the same week.

## Consequences
Heute, Fortschritt and the push agree. The JS mirrors must be kept in sync with the shared code
(covered by unit tests with the same cases). The share report (ACC-10) still shows the per-day
target without the activity bonus; it lists target versions, not "remaining" kcal, so it was
left as is.
