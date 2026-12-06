// "Keine Zahlen" mode (NUT-8, T12): the one central switch for showing kcal/macro numbers.
import type { ProfileRecord } from '@sumlife/shared';
import { useProfile } from '../profile/useProfile';

/**
 * Whether kcal/macro numbers may be shown for a profile. Hidden when "Keine Zahlen" is on or
 * "Kalorien anzeigen" was switched off in onboarding (`show_calories = false`). Without a
 * profile (loading, not synced yet) numbers are shown.
 */
export function numbersVisibleFor(
  profile: Pick<ProfileRecord, 'no_numbers' | 'show_calories'> | null | undefined,
): boolean {
  if (!profile) return true;
  return !profile.no_numbers && profile.show_calories !== false;
}

/** Use this everywhere kcal or macro numbers are rendered. */
export function useNumbersVisible(): boolean {
  return numbersVisibleFor(useProfile());
}

/** Profile fields to store for the "Keine Zahlen" switch (keeps show_calories consistent). */
export function noNumbersPatch(noNumbers: boolean) {
  return { no_numbers: noNumbers, show_calories: !noNumbers };
}
