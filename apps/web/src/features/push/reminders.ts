import type { Meal, ReminderRecord } from '@sumlife/shared';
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
