import { addDays, smoothWeights, toLocalDate, type WeightEntryRecord } from '@sumlife/shared';
import { useLiveRecords } from '../../data';
import { formatNumber } from '../../i18n';

export type WeightPointRecord = WeightEntryRecord & { trend_kg: number };

/** All (non-deleted) weight entries with their smoothed trend, oldest first. undefined = loading. */
export function useWeightTrend(): WeightPointRecord[] | undefined {
  return useLiveRecords('weight_entries', async (repo) => smoothWeights(await repo.query()), []);
}

export type WeightRange = 'd30' | 'd90' | 'd365' | 'all';

export const WEIGHT_RANGES: readonly WeightRange[] = ['d30', 'd90', 'd365', 'all'];

const RANGE_DAYS: Record<Exclude<WeightRange, 'all'>, number> = { d30: 30, d90: 90, d365: 365 };

/**
 * Points within the range ending today. The trend is computed over all data before filtering,
 * so the line does not restart at the left edge.
 */
export function pointsInRange<T extends { measured_at: number }>(
  points: readonly T[],
  range: WeightRange,
  today: string = toLocalDate(),
): T[] {
  if (range === 'all') return [...points];
  const from = addDays(today, -(RANGE_DAYS[range] - 1));
  return points.filter((p) => toLocalDate(p.measured_at) >= from);
}

/** "78,4" (one decimal, German). */
export function formatKg(value: number): string {
  return formatNumber(value, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/** "−0,6" / "+0,3" / "±0,0" with a real minus sign. */
export function formatSignedKg(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  if (rounded === 0) return `±${formatKg(0)}`;
  return `${rounded > 0 ? '+' : '−'}${formatKg(Math.abs(rounded))}`;
}

const TIME = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });

/** "07:30" in local time. */
export function formatTime(ms: number): string {
  return TIME.format(new Date(ms));
}

/** Local "HH:MM" for a time input. */
export function toTimeInput(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Epoch ms of a local date + "HH:MM", or null when invalid. */
export function fromDateTimeInput(date: string, time: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const ms = new Date(`${date}T${time}`).getTime();
  return Number.isFinite(ms) ? ms : null;
}
