import type { Meal, ReminderRecord } from '@sumlife/shared';
import type { Repository } from '../../data';
import { DEFAULT_REMINDERS } from '../onboarding/profileApi';

export const REMINDER_MEALS: Meal[] = ['breakfast', 'lunch', 'dinner', 'snacks'];

/** Time used when a reminder is switched on for a meal that has none yet. */
export const DEFAULT_REMINDER_TIMES: Record<Meal, string> = {
  breakfast: '08:00',
  lunch: '12:30',
  dinner: '18:30',
  snacks: '15:30',
  ...Object.fromEntries(DEFAULT_REMINDERS.map((r) => [r.meal, r.local_time])),
};

export type ReminderRow = {
  meal: Meal;
  record?: ReminderRecord;
  enabled: boolean;
  local_time: string;
};

/**
 * One row per meal. When several (not deleted) reminders exist for a meal (e.g. created on two
 * devices), the most recently modified one is shown and edited.
 */
export function reminderRows(records: ReminderRecord[]): ReminderRow[] {
  return REMINDER_MEALS.map((meal) => {
    const record = records
      .filter((r) => r.meal === meal && !r.deleted)
      .sort((a, b) => b.modified_at - a.modified_at)[0];
    return {
      meal,
      record,
      enabled: record?.enabled ?? false,
      local_time: record?.local_time ?? DEFAULT_REMINDER_TIMES[meal],
    };
  });
}

export function isValidLocalTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/**
 * Updates the reminder of a meal, or creates it (switched on, default time) when there is none.
 * Reads the current records first, so it is safe to call repeatedly in a row.
 */
export async function saveReminder(
  repo: Pick<Repository<'reminders'>, 'query' | 'update' | 'put'>,
  meal: Meal,
  patch: Partial<Pick<ReminderRecord, 'enabled' | 'local_time'>>,
): Promise<ReminderRecord> {
  const row = reminderRows(await repo.query()).find((r) => r.meal === meal)!;
  if (row.record) return repo.update(row.record.id, patch);
  return repo.put({ meal, local_time: row.local_time, enabled: true, ...patch });
}
