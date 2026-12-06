import type { BrowserContext, Page } from '@playwright/test';
import { toLocalDate } from '@sumlife/shared';
import { api, newId, superuserToken } from './pocketbase';
import { createUser, type TestUser } from './users';

/**
 * Puts a PocketBase session into the browser's localStorage before any page script runs, as if
 * the user had signed in on this device (T02). With `onboarded` (default) the local onboarding
 * cache is set too, so the route guard needs no profile lookup.
 */
export async function signIn(
  target: Page | BrowserContext,
  user: TestUser,
  options: { onboarded?: boolean } = {},
): Promise<void> {
  const record = await api<Record<string, unknown>>(`/api/collections/users/records/${user.id}`, {
    token: user.token,
  });
  if (record.status !== 200) throw new Error(`signIn: cannot load user (${record.status})`);
  await target.addInitScript(
    ({ token, model, onboarded }) => {
      // only seed once per context, so tests can sign out and reload
      if (sessionStorage.getItem('e2e-seeded')) return;
      sessionStorage.setItem('e2e-seeded', '1');
      localStorage.setItem('pocketbase_auth', JSON.stringify({ token, record: model }));
      if (onboarded) localStorage.setItem(`sumlife.onboarded.${model.id as string}`, '1');
    },
    { token: user.token, model: record.body, onboarded: options.onboarded ?? true },
  );
}

/** Writes a finished profile and a first target version for the user (server side). */
export async function completeOnboarding(
  user: TestUser,
  target: { kcal: number; protein_g: number; carbs_g: number; fat_g: number } = {
    kcal: 2000,
    protein_g: 120,
    carbs_g: 230,
    fat_g: 67,
  },
): Promise<void> {
  const sync = () => ({ owner: user.id, modified_at: Date.now(), deleted: false });
  const t = await api('/api/collections/targets/records', {
    token: user.token,
    body: {
      id: newId(),
      ...sync(),
      valid_from: toLocalDate(),
      ...target,
      fibre_g: 30,
      day_type: 'all',
    },
  });
  if (t.status !== 200) throw new Error(`completeOnboarding: target ${JSON.stringify(t.body)}`);
  const p = await api('/api/collections/profiles/records', {
    token: user.token,
    body: {
      id: newId(),
      ...sync(),
      birth_year: 1990,
      sex: 'female',
      height_cm: 170,
      activity: 'light',
      goal: 'maintain',
      pace_kg_week: 0,
      show_calories: true,
      no_numbers: false,
      activity_adjust: 'off',
      macro_mode: 'grams',
      sources: { weight: 'manual', activity: 'manual' },
      onboarded: true,
    },
  });
  if (p.status !== 200) throw new Error(`completeOnboarding: profile ${JSON.stringify(p.body)}`);
}

/** A user with finished onboarding (profile + target), ready for app pages. */
export async function createOnboardedUser(
  options: Parameters<typeof createUser>[0] = {},
): Promise<TestUser> {
  const user = await createUser(options);
  await completeOnboarding(user);
  return user;
}

/** Creates a household and assigns the user to it (superuser; role/household are hook-only). */
export async function assignHousehold(user: TestUser, name = 'E2E-Haushalt'): Promise<string> {
  const token = await superuserToken();
  const household = await api<{ id: string }>('/api/collections/households/records', {
    token,
    body: { name },
  });
  if (household.status !== 200) throw new Error('assignHousehold: create failed');
  const updated = await api(`/api/collections/users/records/${user.id}`, {
    method: 'PATCH',
    token,
    body: { household: household.body.id },
  });
  if (updated.status !== 200) throw new Error('assignHousehold: update failed');
  return household.body.id;
}
