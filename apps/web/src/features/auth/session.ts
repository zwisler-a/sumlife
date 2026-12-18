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

// ------------------------------------------------- single sign-on (ADR-0036, OIDC ADR)

/** OAuth2 providers the app knows: Google and the generic OIDC provider (e.g. Authelia). */
export type SsoProviderName = 'google' | 'oidc';
export type SsoProvider = { name: SsoProviderName; displayName: string };
/** What the server offers on the login page (from PocketBase's auth-methods). */
export type SignInOptions = { password: boolean; providers: SsoProvider[] };

/** Without an answer from the server: password form, no SSO buttons (the old behaviour). */
export const DEFAULT_SIGN_IN_OPTIONS: SignInOptions = { password: true, providers: [] };
const SIGN_IN_OPTIONS_KEY = 'sumlife.signInOptions';

function isSsoName(name: string): name is SsoProviderName {
  return name === 'google' || name === 'oidc';
}

/**
 * Asks the server which sign-in methods it offers (password on/off via PASSWORD_LOGIN, Google,
 * OIDC). Null when the server cannot be asked (offline).
 */
export async function fetchSignInOptions(): Promise<SignInOptions | null> {
  try {
    const methods = await pb.collection('users').listAuthMethods({ requestKey: null });
    const providers = methods.oauth2.enabled
      ? methods.oauth2.providers
          .filter((p) => isSsoName(p.name))
          .map((p) => ({
            name: p.name as SsoProviderName,
            displayName: p.name === 'google' ? 'Google' : p.displayName || 'SSO',
          }))
      : [];
    // Password sign-in can only be off when there is another way in (server rule, too).
    const options = { password: methods.password.enabled || providers.length === 0, providers };
    try {
      localStorage.setItem(SIGN_IN_OPTIONS_KEY, JSON.stringify(options));
    } catch {
      // storage full or blocked: only the first paint of the next visit is affected
    }
    return options;
  } catch {
    return null;
  }
}

/** Last answer of `fetchSignInOptions` on this device, so the login page does not flicker. */
export function cachedSignInOptions(): SignInOptions {
  try {
    const raw = localStorage.getItem(SIGN_IN_OPTIONS_KEY);
    if (!raw) return DEFAULT_SIGN_IN_OPTIONS;
    const parsed = JSON.parse(raw) as Partial<SignInOptions>;
    const providers = Array.isArray(parsed.providers)
      ? parsed.providers.filter(
          (p): p is SsoProvider =>
            !!p && typeof p.displayName === 'string' && isSsoName(String(p.name)),
        )
      : [];
    return { password: parsed.password !== false || providers.length === 0, providers };
  } catch {
    return DEFAULT_SIGN_IN_OPTIONS;
  }
}

/**
 * True when the server offers Google sign-in (GOOGLE_CLIENT_ID/SECRET set, off by default).
 * False when it does not or cannot be asked (offline).
 */
export async function googleSignInAvailable(): Promise<boolean> {
  const options = await fetchSignInOptions();
  return !!options?.providers.some((p) => p.name === 'google');
}

/**
 * Signs in with an OAuth2 provider (popup flow of the PocketBase SDK). New accounts follow the
 * registration rules on the server: `inviteCode` is required unless this is the first user or
 * the server lets OIDC accounts join automatically (OIDC_AUTO_JOIN).
 */
export async function loginWithProvider(
  provider: SsoProviderName,
  options: { inviteCode?: string; name?: string } = {},
): Promise<{ user: SessionUser; isNew: boolean }> {
  const createData: Record<string, string> = {};
  if (options.inviteCode?.trim()) createData.invite_code = options.inviteCode.trim();
  if (options.name?.trim()) createData.name = options.name.trim();
  // A second click cancels a pending flow (e.g. after the user closed the popup window).
  const res = await pb
    .collection('users')
    .authWithOAuth2({ provider, createData, requestKey: `sumlife-${provider}` });
  signedIn();
  const user = toSessionUser(res.record);
  if (!user) throw new Error('unexpected auth record');
  return { user, isNew: res.meta?.isNew === true };
}

/** Signs in with Google (see `loginWithProvider`). */
export function loginWithGoogle(
  options: { inviteCode?: string; name?: string } = {},
): Promise<{ user: SessionUser; isNew: boolean }> {
  return loginWithProvider('google', options);
}

/** German error for a failed SSO sign-in; empty when the user closed the window. */
export function ssoError(err: unknown, provider: SsoProvider): string {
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
  if (provider.name === 'google') return t('auth.google.failed');
  return t('sso.failed', { name: provider.displayName });
}

/** German error for a failed Google sign-in; empty when the user closed the window. */
export function googleError(err: unknown): string {
  return ssoError(err, { name: 'google', displayName: 'Google' });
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
  'no_household',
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
