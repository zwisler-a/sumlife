import { normalizeDietPrefs } from '@sumlife/shared';
import { useMemo } from 'react';
import { useProfile } from '../profile/useProfile';

/** The user's diet preferences and avoided allergens (NUT-7). */
export function useDietPrefs(): string[] {
  const profile = useProfile();
  const prefs = profile?.diet_prefs;
  return useMemo(() => normalizeDietPrefs(prefs), [prefs]);
}
