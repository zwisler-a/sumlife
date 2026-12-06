// The signed-in user's profile from Dexie (T12): read live, update through the repository.
import { useCallback } from 'react';
import type { ProfileRecord } from '@sumlife/shared';
import { useDataSession, useLiveRecords } from '../../data';
import type { RecordInput } from '../../data/types';

/** The profile (live). undefined while loading, null when none is stored locally. */
export function useProfile(): ProfileRecord | null | undefined {
  return useLiveRecords(
    'profiles',
    async (repo) => {
      const rows = await repo.query();
      // one profile per user; the newest wins should a duplicate ever exist
      return rows.sort((a, b) => b.modified_at - a.modified_at)[0] ?? null;
    },
    [],
  );
}

export type ProfilePatch = Partial<RecordInput<'profiles'>>;

/** Updates fields of the stored profile (local first, synced). Throws when there is none. */
export function useUpdateProfile() {
  const session = useDataSession();
  return useCallback(
    async (patch: ProfilePatch) => {
      if (!session) throw new Error('not signed in');
      const repo = session.repo('profiles');
      const rows = await repo.query();
      const profile = rows.sort((a, b) => b.modified_at - a.modified_at)[0];
      if (!profile) throw new Error('no profile');
      return repo.update(profile.id, patch);
    },
    [session],
  );
}
