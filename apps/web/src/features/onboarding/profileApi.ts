/**
 * Onboarding persistence (T02). The one-time onboarding save and the onboarding check still talk
 * to PocketBase directly with client-generated ids (architecture: record ids are created on the
 * client); the sync engine then pulls the records into Dexie. Later profile edits (targets
 * screen, nutrition settings) go through `repo('profiles')` (`useUpdateProfile`), never here,
 * so a dirty local profile is not bypassed (ADR-0041).
 */
import { useEffect, useState } from 'react';
import { ClientResponseError } from 'pocketbase';
import {
  profileSchema,
  toLocalDate,
  type ActivityLevel,
  type Goal,
  type ProfileRecord,
  type Sex,
  type TargetValues,
} from '@sumlife/shared';
import { pb } from '../../api/pocketbase';
import { isOnboardedCached, markOnboarded } from '../auth/session';
import { newRecordId } from './ids';

export async function fetchProfile(userId: string): Promise<ProfileRecord | null> {
  try {
    const record = await pb
      .collection('profiles')
      .getFirstListItem(pb.filter('owner = {:id}', { id: userId }));
    return profileSchema.parse(record);
  } catch (err) {
    if (err instanceof ClientResponseError && err.status === 404) return null;
    throw err;
  }
}

export type OnboardingStatus = 'loading' | 'pending' | 'done';

/**
 * Whether the user still needs onboarding. Cached locally after the first positive answer;
 * on network errors the app is shown (local-first — never lock a signed-in user out offline).
 */
export function useOnboardingStatus(userId: string | undefined): OnboardingStatus {
  const [state, setState] = useState<{ userId?: string; status: OnboardingStatus }>(() => ({
    userId,
    status: userId && isOnboardedCached(userId) ? 'done' : 'loading',
  }));

  // reset when the user changes (adjust state during render)
  if (state.userId !== userId) {
    setState({ userId, status: userId && isOnboardedCached(userId) ? 'done' : 'loading' });
  }

  useEffect(() => {
    if (!userId || isOnboardedCached(userId)) return;
    let cancelled = false;
    fetchProfile(userId)
      .then((profile) => {
        if (cancelled) return;
        if (profile?.onboarded) {
          markOnboarded(userId);
          setState({ userId, status: 'done' });
        } else {
          setState({ userId, status: 'pending' });
        }
      })
      .catch(() => {
        if (!cancelled) setState({ userId, status: 'done' });
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  return state.userId === userId ? state.status : 'loading';
}

export type OnboardingData = {
  goal: Goal;
  sex: Sex;
  age: number;
  birthYear: number;
  heightCm: number;
  weightKg: number;
  activity: ActivityLevel;
  paceKgWeek: number;
  targetWeightKg: number | null;
  targets: TargetValues;
  reminders: boolean;
  showCalories: boolean;
};

/** Default reminder times created when reminders are enabled in onboarding. */
export const DEFAULT_REMINDERS = [
  { meal: 'breakfast', local_time: '08:00' },
  { meal: 'lunch', local_time: '12:30' },
  { meal: 'dinner', local_time: '18:30' },
] as const;

/**
 * Persists the onboarding result: first `targets` version (valid from today), a manual weight
 * entry, optional reminders, then the profile with `onboarded = true` (written last, so an
 * interrupted save simply shows onboarding again).
 */
export async function saveOnboarding(userId: string, data: OnboardingData): Promise<void> {
  const now = Date.now();
  const today = toLocalDate(now);
  const sync = () => ({ owner: userId, modified_at: Date.now(), deleted: false });

  await pb.collection('targets').create({
    id: newRecordId(),
    ...sync(),
    valid_from: today,
    kcal: Math.round(data.targets.kcal),
    protein_g: Math.round(data.targets.protein_g),
    carbs_g: Math.round(data.targets.carbs_g),
    fat_g: Math.round(data.targets.fat_g),
    fibre_g: Math.round(data.targets.fibre_g),
    day_type: 'all',
  });

  await pb.collection('weight_entries').create({
    id: newRecordId(),
    ...sync(),
    measured_at: now,
    weight_kg: data.weightKg,
    body_fat_pct: 0,
    muscle_mass_kg: 0,
    source: 'manual',
    external_id: '',
  });

  if (data.reminders) {
    for (const r of DEFAULT_REMINDERS) {
      await pb
        .collection('reminders')
        .create({ id: newRecordId(), ...sync(), ...r, enabled: true });
    }
  }

  const profile = {
    ...sync(),
    birth_year: data.birthYear,
    sex: data.sex,
    height_cm: data.heightCm,
    activity: data.activity,
    goal: data.goal,
    pace_kg_week: data.goal === 'lose' || data.goal === 'gain' ? data.paceKgWeek : 0,
    target_weight_kg: data.targetWeightKg ?? 0,
    show_calories: data.showCalories,
    no_numbers: false,
    activity_adjust: 'off',
    macro_mode: 'grams',
    sources: { weight: 'manual', activity: 'manual' },
    onboarded: true,
  };
  const existing = await fetchProfile(userId);
  if (existing) {
    await pb.collection('profiles').update(existing.id, profile);
  } else {
    await pb.collection('profiles').create({ id: newRecordId(), ...profile });
  }
  markOnboarded(userId);
}
