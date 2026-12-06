# ADR-NNNN: Weight trend by time-aware exponential smoothing; rule-based weekly summary

- Status: Accepted
- Date: 2026-12-06
- Task: T09
- Deciders: agent

## Context
NUT-4 asks for a weight log "with trend line (smoothed moving average)", T09 for an
"exponentially smoothed trend line". Weigh-ins are irregular (manual, Health Connect, CSV), so a
fixed per-sample factor would over-weight bursts of measurements. NUT-5 asks for a weekly summary
(average intake vs target, streak, top foods, one suggested focus) without defining how missing
days, streaks or the focus are computed. Everything has to run offline from Dexie.

## Decision
All logic lives in `packages/shared/src/trends.ts` (pure, unit tested), the UI only formats it.

- **Trend**: exponential smoothing with a daily factor α = 0.1 (Hacker's Diet), applied as
  `1 − (1 − α)^Δdays` for the time since the previous measurement; the first trend value is the
  first weight. The trend is computed over all data, then cut to the chart range.
- **Weekly averages** (Mon–Sun) count only days with at least one log entry; unlogged days are
  unknown, not 0 kcal. The target is the version valid on each day (`targetForDate`).
- **Streak** = consecutive logged days ending on the reference day (today in the current week,
  else the week's Sunday); a reference day without entries yet does not break it. Log dates are
  read up to 400 days back.
- **Top foods**: top 5 by number of entries (ties: more kcal), grouped by food id, recipe id or
  normalised name.
- **Weight trend delta**: trend at the last weigh-in of the week minus the trend at the last
  weigh-in before the week (or the first one in the week).
- **Focus** (one per week): no logs → `no_data`; ≥ 3 elapsed days unlogged → `log_more`;
  otherwise the nutrient rule that matched on the most logged days, if it matched on
  ≥ max(3, ⌈days/2⌉) days — protein < 90 % of target, kcal > 110 %, kcal < 75 %, fibre < 80 %
  (ties in that priority order); else `on_track`.
- **Charts**: hand-written SVG components (weight line, daily kcal bars) with a text summary as
  the accessible description; no chart library.
- The Fortschritt page reads the week from `?woche=YYYY-MM-DD` so weeks are linkable.

## Alternatives considered
- Simple 7-day moving average — lags more, jumps when old values drop out, and needs daily data.
- Per-sample EMA ignoring time gaps — two weigh-ins on one day would move the trend twice.
- Counting unlogged days as 0 kcal — makes the average look like severe under-eating.
- A chart library (Recharts, Chart.js) — 50–200 kB for two simple charts.

## Consequences
The same functions can feed the Monday push summary (T13) and share reports (T16). Thresholds sit
in `FOCUS_RULES` and can be tuned in one place. Health Connect / CSV entries (T14, ACC-9) only
need to write `weight_entries` with their `source` to show up with the right badge.
