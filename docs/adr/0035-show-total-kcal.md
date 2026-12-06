# ADR-0035: Show total kcal on Heute and Fortschritt; 0 means "not reported"

- Status: Accepted
- Date: 2026-12-06
- Task: INT-3 (integrator fix pass)
- Deciders: agent

## Context
INT-3 says active calories, total calories, steps and workouts per day appear next to food
intake. `activity_days.total_kcal` was imported from Health Connect (Garmin) but no screen showed
it. The Health Connect mapping stores a missing total as 0, so 0 cannot be told apart from
"not reported". ADR-0031 already keeps total kcal out of the INT-4 target bonus.

## Decision
- Heute: the activity card shows a third tile "2.500 kcal gesamt" (`activity-total-kcal`) next to
  steps and active kcal, only when `total_kcal > 0`.
- Fortschritt: the "Aktivität und Essen" table gets a column "Gesamt" between "Aktiv" and
  "Schritte"; days with `total_kcal = 0` show "–". The table sits in a horizontally scrollable
  wrapper so the extra column never causes page-level horizontal scroll at phone width.
- In "Keine Zahlen" mode (NUT-8) total kcal is hidden like all other kcal values.
- The weekly average line stays steps + active kcal; total kcal is display-only, not used for
  targets or averages.

## Alternatives considered
- Show 0 kcal when not reported: misleading, a day never burns 0 kcal.
- Fold total into the active cell ("500 / 2.500"): denser but harder to read and to label for
  screen readers.

## Consequences
Users see the watch's total burn next to what they ate. A real total of 0 (impossible in
practice) would show as "–".
