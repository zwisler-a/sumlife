// Data access for logging (T07): reads from Dexie, writes through repositories.
import { useCallback, useMemo } from 'react';
import {
  combineDateTime,
  copyEntries,
  formatDateDe,
  isLocalDate,
  dayTypeFor,
  targetForDay,
  toLocalDate,
  type FoodRecord,
  type LogEntryDraft,
  type LogEntryRecord,
  type Meal,
  type TargetRecord,
} from '@sumlife/shared';
import { foodSchema } from '@sumlife/shared';
import { pb } from '../../api/pocketbase';
import type { DataSession } from '../../data';
import { useToast } from '../../components/ui';
import { useDataSession, useLiveRecords } from '../../data';
import { t } from '../../i18n';
import { useDayTargetContext } from '../training-days/useDayType';

/** Toast after saving AI-recognised entries: names a single entry, counts several. */
export function aiLoggedMessage(saved: readonly Pick<LogEntryRecord, 'name'>[]): string {
  return saved.length === 1
    ? t('aiLogging.review.loggedOne', { name: saved[0]!.name })
    : t('aiLogging.review.logged', { count: saved.length });
}

/** How many of the latest entries feed the Zuletzt/Häufig lists. */
const RECENT_WINDOW = 400;

/** Non-deleted entries of one day (live). undefined while loading. */
export function useDayEntries(date: string): LogEntryRecord[] | undefined {
  return useLiveRecords('log_entries', (r) => r.byIndex('date', date), [date]);
}

/** The latest entries, newest first (live), for recent/frequent lists and quantity prefill. */
export function useLatestEntries(): LogEntryRecord[] | undefined {
  return useLiveRecords(
    'log_entries',
    async (r) => {
      const rows = await r.table.orderBy('logged_at').reverse().limit(RECENT_WINDOW).toArray();
      return rows.filter((row) => !row.deleted) as LogEntryRecord[];
    },
    [],
  );
}

/** All target versions (live). */
export function useTargets(): TargetRecord[] | undefined {
  return useLiveRecords('targets', (r) => r.query(), []);
}

/**
 * The target valid on `date`. T16 (NUT-9): with training/rest days on, the target of the day's
 * type wins (falls back to the general one).
 */
export function useTargetForDate(date: string): TargetRecord | undefined {
  const targets = useTargets();
  const dayCtx = useDayTargetContext();
  return useMemo(
    () => (targets ? targetForDay(targets, date, dayTypeFor(date, dayCtx)) : undefined),
    [targets, date, dayCtx],
  );
}

/** Every food stored locally: own custom foods and every food the user has logged (live). */
export function useLocalFoods(): FoodRecord[] | undefined {
  return useLiveRecords('foods', (r) => r.query(), []);
}

/** Parses the `datum` search param of the Heute view (falls back to today). */
export function parseDateParam(value: string | null | undefined): string {
  return value && isLocalDate(value) ? value : toLocalDate();
}

/** `logged_at` for an entry on `date` at local time `HH:MM`. */
export function loggedAt(date: string, time: string): number {
  return combineDateTime(date, time);
}

/** Write actions used by the Heute view and the add sheet. */
export function useLogActions() {
  const session = useDataSession();
  const toast = useToast();

  /** Stores entries; a catalog food is cached locally first so it can be re-used offline. */
  const addEntries = useCallback(
    async (drafts: LogEntryDraft[], food?: FoodRecord | null) => {
      if (!session) throw new Error('not signed in');
      if (food && food.owner === '') await session.repo('foods').cache(food);
      const repo = session.repo('log_entries');
      const saved: LogEntryRecord[] = [];
      for (const draft of drafts) saved.push(await repo.put(draft));
      return saved;
    },
    [session],
  );

  const updateEntry = useCallback(
    async (id: string, patch: Partial<LogEntryDraft>) => {
      if (!session) throw new Error('not signed in');
      return session.repo('log_entries').update(id, patch);
    },
    [session],
  );

  /** Soft-deletes an entry and offers "Rückgängig" for 5 seconds (LOG-8). */
  const deleteEntry = useCallback(
    async (entry: LogEntryRecord) => {
      if (!session) throw new Error('not signed in');
      const repo = session.repo('log_entries');
      await repo.softDelete(entry.id);
      toast.show({
        message: t('logging.edit.deleted', { name: entry.name }),
        action: {
          label: t('common.undo'),
          onAction: () => void repo.update(entry.id, { deleted: false }),
        },
      });
    },
    [session, toast],
  );

  /** Copies entries to another date (and optionally meal); returns the number copied. */
  const copyTo = useCallback(
    async (entries: LogEntryRecord[], toDate: string, meal?: Meal) => {
      if (!session) throw new Error('not signed in');
      const drafts = copyEntries(entries, toDate, { meal });
      const repo = session.repo('log_entries');
      for (const draft of drafts) await repo.put(draft);
      toast.show({
        message:
          drafts.length === 1
            ? t('logging.copy.doneOne', { date: formatDateDe(toDate) })
            : t('logging.copy.done', { count: drafts.length, date: formatDateDe(toDate) }),
        variant: 'success',
      });
      return drafts.length;
    },
    [session, toast],
  );

  return { ready: session !== null, addEntries, updateEntry, deleteEntry, copyTo };
}

/**
 * A food by id: from Dexie, else from the server (then cached for offline use). undefined when
 * it is unknown or the server cannot be reached.
 */
export async function loadFood(session: DataSession, id: string): Promise<FoodRecord | undefined> {
  if (!id) return undefined;
  const local = await session.repo('foods').get(id);
  if (local) return local;
  try {
    const food = foodSchema.parse(await pb.collection('foods').getOne(id, { requestKey: null }));
    await session.repo('foods').cache(food);
    return food;
  } catch {
    return undefined;
  }
}
