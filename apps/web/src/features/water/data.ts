// Water intake data (LOG-11, T12): entries per day from Dexie, writes through the repository.
import { useCallback } from 'react';
import { waterGoalMl, type WaterEntryRecord } from '@sumlife/shared';
import { useDataSession, useLiveRecords } from '../../data';
import { useProfile, useUpdateProfile } from '../profile/useProfile';

/** Non-deleted water entries of one day (live), oldest first. undefined while loading. */
export function useWaterEntries(date: string): WaterEntryRecord[] | undefined {
  return useLiveRecords(
    'water_entries',
    async (repo) =>
      (await repo.byIndex('date', date)).sort((a, b) => a.modified_at - b.modified_at),
    [date],
  );
}

/** The effective daily goal in ml (default 2 l). */
export function useWaterGoal(): number {
  return waterGoalMl(useProfile());
}

export function useWaterActions() {
  const session = useDataSession();
  const updateProfile = useUpdateProfile();

  const add = useCallback(
    async (date: string, ml: number) => {
      if (!session) throw new Error('not signed in');
      return session.repo('water_entries').put({ date, ml });
    },
    [session],
  );

  const remove = useCallback(
    async (id: string) => {
      if (!session) throw new Error('not signed in');
      await session.repo('water_entries').softDelete(id);
    },
    [session],
  );

  const restore = useCallback(
    async (id: string) => {
      if (!session) throw new Error('not signed in');
      await session.repo('water_entries').update(id, { deleted: false });
    },
    [session],
  );

  const setGoal = useCallback(
    (ml: number) => updateProfile({ water_goal_ml: Math.round(ml) }),
    [updateProfile],
  );

  return { ready: session !== null, add, remove, restore, setGoal };
}
