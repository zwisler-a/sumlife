# ADR-NNNN: Raise only the kcal target by active calories, per day, computed on the client

- Status: Accepted
- Date: 2026-12-06
- Task: T15
- Deciders: agent

## Context
INT-4 asks that the calorie target adjusts by active calories burned, with the setting
aus / 50 % / 100 % (`profiles.activity_adjust`). The spec does not say whether macro targets
change too, whether the adjustment is stored, which activity counts when several records exist
for a day, or how Fortschritt shows activity (INT-3).

## Decision
- **Bonus** = `round(active_kcal × factor)` (aus 0, 50 % 0.5, 100 % 1) of the day's
  `activity_days` record; unset/unknown `activity_adjust` (older profiles) means aus. Only
  `active_kcal` counts (never `total_kcal`, which already contains the basal rate that the
  Mifflin-St Jeor target covers). Pure logic in `@sumlife/shared` (`activity.ts`).
- **Only kcal changes**: protein/carbs/fat targets stay as set; the extra energy is free to
  spend. The adjustment is computed live on the Heute view from the base target valid on the day
  and is **not stored** as a target version — changing the setting re-computes past days too.
- **Labelling**: when the bonus is > 0 the day summary shows "+ N kcal durch Aktivität" and the
  share used; the ring and "x von y kcal" use the adjusted target. In "Keine Zahlen" mode no kcal
  values are shown (activity card keeps steps and workouts).
- **Several records per date** (e.g. manual + Health Connect): the one from
  `profiles.sources.activity` wins, otherwise the newest (`modified_at`). Workouts belong to the
  local date they started on.
- **Fortschritt**: a table "Aktivität und Essen" (eaten kcal, active kcal, steps, workouts per day
  of the shown week) below the weekly summary, hidden for weeks without activity data. The weekly
  summary averages and chart keep the unadjusted target.
- **Setting**: Einstellungen → Aktivität (`/einstellungen/aktivitaet`), visible in the browser too
  (activity synced from the phone is shown everywhere), radio group aus / 50 % / 100 %.

## Alternatives considered
- Scale macros proportionally — changes protein targets on training days, which users rarely
  expect; carbs-only scaling is a training-day-target concern (T16 NUT-9).
- Store an adjusted target version per day — duplicates data, conflicts with target versioning
  and with late watch syncs that change active kcal after the fact.
- Use `total_kcal − TDEE` — depends on the profile's activity level and double-counts it.

## Consequences
- Weekly averages on Fortschritt compare intake with the base target, not the activity-raised
  one; a later task could switch to adjusted targets if wanted.
- Watch estimates of active kcal are often high; 50 % is offered as the cautious option, the
  default stays aus.
