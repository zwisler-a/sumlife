import { useMemo } from 'react';
import {
  addDays,
  dayTypeFor,
  startOfWeek,
  toLocalDate,
  weeklySummary,
  type WeeklySummary,
} from '@sumlife/shared';
import { useLiveRecords } from '../../data';
import { useDayTargetContext } from '../training-days/useDayType';

/** How far back log dates are read for the streak (a streak longer than this is capped). */
const STREAK_LOOKBACK_DAYS = 400;

/**
 * Live weekly summary (Mon–Sun) for the week containing `date`, computed from Dexie
 * (log entries, targets, weights). undefined while loading or signed out.
 */
export function useWeeklySummary(date: string, today: string = toLocalDate()) {
  const weekStart = startOfWeek(date);
  const weekEnd = addDays(weekStart, 6);
  const from = addDays(weekStart, -STREAK_LOOKBACK_DAYS);

  // tagged with the range, so a result of the previous week is never shown for the new one
  const result = useLiveRecords(
    'log_entries',
    async (repo) => ({
      weekStart,
      rows: await repo.query(null, {
        where: (t) => t.where('date').between(from, weekEnd, true, true),
      }),
    }),
    [from, weekEnd, weekStart],
  );
  const entries = result?.weekStart === weekStart ? result.rows : undefined;
  const targets = useLiveRecords('targets', (repo) => repo.query(), []);
  const weights = useLiveRecords('weight_entries', (repo) => repo.query(), []);
  const dayCtx = useDayTargetContext();

  return useMemo<WeeklySummary | undefined>(() => {
    if (!entries || !targets || !weights || !dayCtx) return undefined;
    return weeklySummary({
      date: weekStart,
      entries,
      targets,
      weights,
      loggedDates: entries.map((e) => e.date),
      today,
      dayType: (d) => dayTypeFor(d, dayCtx),
    });
  }, [entries, targets, weights, weekStart, today, dayCtx]);
}
