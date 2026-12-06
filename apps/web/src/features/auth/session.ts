/**
 * Session handling (ACC-1). The PocketBase SDK keeps the auth token in localStorage
 * ("pocketbase_auth"), so each device stays signed in. The app is local-first: a stored session
 * counts as signed in even when the token cannot be checked (offline); the token is refreshed
 * on app start when online and the session is cleared only when the server rejects it.
 *
 * Local data (ADR-0044): an empty auth store only pauses the data session. The local database is
 * deleted by an explicit `logout()` (which the UI confirms when unsynced changes exist) or when a
 * different user signs in, never because the server rejected the token.
 */
import { useSyncExternalStore } from 'react';
import { ClientResponseError, type RecordModel } from 'pocketbase';
import { pb } from '../../api/pocketbase';
import { registerAccount } from '../../api/sumlife';
import { signOut } from '../../data/session';
import { releasePushSubscription } from '../push/pushClient';
import type { RegisterRequest } from '@sumlife/shared';
import { t } from '../../i18n';

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'member';
  household: string;
};

function toSessionUser(record: RecordModel | null): SessionUser | null {
  if (!record || typeof record.id !== 'string') return null;
  if (record.collectionName && record.collectionName !== 'users') return null;
  const r = record as Record<string, unknown>;
  return {
    id: record.id,
    email: typeof r.email === 'string' ? r.email : '',
    name: typeof r.name === 'string' ? r.name : '',
    role: r.role === 'admin' ? 'admin' : 'member',
    household: typeof r.household === 'string' ? r.household : '',
  };
}

let cachedKey = '';
let cachedUser: SessionUser | null = null;

/** Current user (stable reference while the auth store is unchanged). */
export function currentUser(): SessionUser | null {
  const record = pb.authStore.token ? pb.authStore.record : null;
  const key = record ? `${pb.authStore.token}|${JSON.stringify(record)}` : '';
  if (key !== cachedKey) {
    cachedKey = key;
    cachedUser = toSessionUser(record);
  }
  return cachedUser;
}

function subscribe(callback: () => void): () => void {
  // LocalAuthStore also fires onChange when another tab signs in or out.
  return pb.authStore.onChange(() => callback());
}

/** React hook: the signed-in user or null. */
export function useSessionUser(): SessionUser | null {
  return useSyncExternalStore(subscribe, currentUser, currentUser);
}

/** True after an explicit sign-out (the guard then skips the `?next=` redirect). */
let signedOutExplicitly = false;
export function wasSignedOutExplicitly(): boolean {
  return signedOutExplicitly;
}

/** True after the server rejected the stored session (the login page asks to sign in again). */
let sessionExpired = false;
export function wasSessionExpired(): boolean {
  return sessionExpired;
}

function signedIn(): void {
  signedOutExplicitly = false;
  sessionExpired = false;
}

export async function login(email: string, password: string): Promise<SessionUser> {
  const res = await pb.collection('users').authWithPassword(email.trim(), password);
  signedIn();
  const user = toSessionUser(res.record);
  if (!user) throw new Error('unexpected auth record');
  return user;
}

export async function register(input: RegisterRequest): Promise<SessionUser> {
  const res = await registerAccount(input);
  signedIn();
  pb.authStore.save(res.token, res.record as RecordModel);
  const user = toSessionUser(res.record as RecordModel);
  if (!user) throw new Error('unexpected auth record');
  return user;
}

// ---------------------------------------------------------------- Google sign-in (ADR-0036)

/**
 * True when the server offers Google sign-in (GOOGLE_CLIENT_ID/SECRET set, off by default).
 * False when it does not or cannot be asked (offline).
 */
export async function googleSignInAvailable(): Promise<boolean> {
  try {
    const methods = await pb.collection('users').listAuthMethods({ requestKey: null });
    return methods.oauth2.enabled && methods.oauth2.providers.some((p) => p.name === 'google');
  } catch {
    return false;
  }
}

/**
 * Signs in with Google (popup flow of the PocketBase SDK). New accounts follow the registration
 * rules on the server: `inviteCode` is required unless this is the first user.
 */
export async function loginWithGoogle(
  options: { inviteCode?: string; name?: string } = {},
): Promise<{ user: SessionUser; isNew: boolean }> {
  const createData: Record<string, string> = {};
  if (options.inviteCode?.trim()) createData.invite_code = options.inviteCode.trim();
  if (options.name?.trim()) createData.name = options.name.trim();
  // A second click cancels a pending flow (e.g. after the user closed the popup window).
  const res = await pb
    .collection('users')
    .authWithOAuth2({ provider: 'google', createData, requestKey: 'sumlife-google' });
  signedIn();
  const user = toSessionUser(res.record);
  if (!user) throw new Error('unexpected auth record');
  return { user, isNew: res.meta?.isNew === true };
}

/** German error for a failed Google sign-in; empty when the user closed the window. */
export function googleError(err: unknown): string {
  if (err instanceof ClientResponseError) {
    if (err.isAbort) return '';
    if (err.status === 0) return t('auth.errors.network');
    if (err.status === 429) return t('auth.errors.tooManyRequests');
    const data = (err.response?.data ?? {}) as Record<string, { code?: string; message?: string }>;
    const field = Object.values(data).find(
      (v) => v?.message && v.code && REGISTER_CODES.has(v.code),
    );
    if (field?.message) return field.message;
  }
  return t('auth.google.failed');
}

/**
 * Explicit sign-out: removes this device's push subscription (best effort, while the token is
 * still valid, ADR-0067), clears the session and deletes all local data on this device, including
 * unsynced changes (callers confirm first, see `sessionManager().unsyncedCount()`).
 */
export async function logout(): Promise<void> {
  signedOutExplicitly = true;
  sessionExpired = false;
  await releasePushSubscription();
  await signOut(pb);
}

let refreshPromise: Promise<void> | null = null;

/**
 * Extends the session (once per app start). When the server rejects the token (401/403/404:
 * password changed, sessions ended by the admin, token expired) the auth store is cleared so the
 * user signs in again; the local database and its unsynced changes stay (ADR-0044). Network
 * errors keep the session so the app keeps working offline.
 */
export function refreshSession(): Promise<void> {
  if (!pb.authStore.token) return Promise.resolve();
  refreshPromise ??= pb
    .collection('users')
    .authRefresh()
    .then(() => undefined)
    .catch((err: unknown) => {
      if (err instanceof ClientResponseError && [401, 403, 404].includes(err.status)) {
        sessionExpired = true;
        pb.authStore.clear();
      }
      refreshPromise = null;
    });
  return refreshPromise;
}

// ---------------------------------------------------------------- onboarding cache

const ONBOARDED_KEY = 'sumlife.onboarded.';

/** Remembers that the user finished onboarding, so the guard needs no network round trip. */
export function markOnboarded(userId: string): void {
  try {
    localStorage.setItem(ONBOARDED_KEY + userId, '1');
  } catch {
    // storage unavailable — the guard falls back to the server
  }
}

export function isOnboardedCached(userId: string): boolean {
  try {
    return localStorage.getItem(ONBOARDED_KEY + userId) === '1';
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- errors

export type FieldErrors = Partial<Record<string, string>>;

const REGISTER_CODES = new Set([
  'required',
  'invalid',
  'taken',
  'used',
  'expired',
  'too_short',
  'too_long',
]);

/** Converts an API error into German form errors (`form` = general message). */
export function authErrors(err: unknown, context: 'login' | 'register'): FieldErrors {
  if (err instanceof ClientResponseError) {
    if (err.status === 0) return { form: t('auth.errors.network') };
    if (err.status === 429) return { form: t('auth.errors.tooManyRequests') };
    if (context === 'login' && (err.status === 400 || err.status === 401 || err.status === 403)) {
      return { form: t('auth.errors.invalidCredentials') };
    }
    if (context === 'register' && err.status === 400) {
      // The register route answers with German messages and these codes (server lib/auth.js).
      const data = (err.response?.data ?? {}) as Record<
        string,
        { code?: string; message?: string }
      >;
      const fields: FieldErrors = {};
      for (const [key, value] of Object.entries(data)) {
        if (value?.message && value.code && REGISTER_CODES.has(value.code)) {
          fields[key] = value.message;
        }
      }
      if (Object.keys(fields).length > 0) return fields;
    }
  }
  return { form: t('auth.errors.generic') };
}

/** Client-side validation with German messages (same rules as the server). */
export function validateCredentials(
  values: { email: string; password: string; name?: string },
  context: 'login' | 'register',
): FieldErrors {
  const errors: FieldErrors = {};
  if (context === 'register' && !values.name?.trim()) errors.name = t('auth.errors.nameRequired');
  const email = values.email.trim();
  if (!email) errors.email = t('auth.errors.emailRequired');
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = t('auth.errors.emailInvalid');
  if (!values.password) errors.password = t('auth.errors.passwordRequired');
  else if (context === 'register' && values.password.length < 8) {
    errors.password = t('auth.errors.passwordShort');
  }
  return errors;
}
