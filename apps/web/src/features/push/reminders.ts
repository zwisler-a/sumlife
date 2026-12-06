import type { ReminderRecord } from '@sumlife/shared';
import type { Repository } from '../../data';

/** Time of a newly added reminder. */
export const DEFAULT_REMINDER_TIME = '12:00';
/** Longest label stored with a reminder (also enforced by the server). */
export const REMINDER_LABEL_MAX = 60;

export function isValidLocalTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** A trimmed label that fits the server limit ('' = no label). */
export function normalizeLabel(label: string): string {
  return label.trim().slice(0, REMINDER_LABEL_MAX);
}

/**
 * The reminders to show (ACC-8, ADR-0070): user-chosen times with an optional label, not
 * deleted, earliest time first (ties: the older one first, so the order is stable).
 */
export function sortedReminders(records: readonly ReminderRecord[]): ReminderRecord[] {
  return records
    .filter((r) => !r.deleted)
    .sort(
      (a, b) =>
        a.local_time.localeCompare(b.local_time) ||
        (a.created ?? '').localeCompare(b.created ?? '') ||
        a.id.localeCompare(b.id),
    );
}

type ReminderRepo = Pick<Repository<'reminders'>, 'put' | 'update' | 'softDelete'>;

/** Adds a reminder (switched on). */
export function addReminder(
  repo: ReminderRepo,
  input: { local_time?: string; label?: string } = {},
): Promise<ReminderRecord> {
  const time = input.local_time ?? DEFAULT_REMINDER_TIME;
  return repo.put({
    label: normalizeLabel(input.label ?? ''),
    local_time: isValidLocalTime(time) ? time : DEFAULT_REMINDER_TIME,
    enabled: true,
  });
}

/** Changes time, label or the on/off state of a reminder. Invalid times are ignored. */
export function updateReminder(
  repo: ReminderRepo,
  id: string,
  patch: Partial<Pick<ReminderRecord, 'enabled' | 'local_time' | 'label'>>,
): Promise<ReminderRecord> {
  const clean: typeof patch = { ...patch };
  if (clean.local_time !== undefined && !isValidLocalTime(clean.local_time)) {
    delete clean.local_time;
  }
  if (clean.label !== undefined) clean.label = normalizeLabel(clean.label);
  return repo.update(id, clean);
}

export function removeReminder(repo: ReminderRepo, id: string): Promise<void> {
  return repo.softDelete(id);
}
