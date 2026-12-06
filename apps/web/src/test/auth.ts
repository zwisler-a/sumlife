// Test helpers for the session (T02). Not used by production code.
import { ClientResponseError } from 'pocketbase';
import { vi } from 'vitest';
import { pb } from '../api/pocketbase';
import { markOnboarded } from '../features/auth/session';

function base64url(value: object): string {
  return btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

/** A syntactically valid (unsigned) PocketBase JWT that expires in one hour. */
export function fakeToken(userId: string): string {
  const header = base64url({ alg: 'HS256', typ: 'JWT' });
  const payload = base64url({
    id: userId,
    type: 'auth',
    collectionId: '_pb_users_auth_',
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  return `${header}.${payload}.signature`;
}

export type TestSessionOptions = {
  id?: string;
  role?: 'admin' | 'member';
  /** Mark onboarding as finished in the local cache (default true). */
  onboarded?: boolean;
};

/** Signs in a fake user in the PocketBase auth store. */
export function signInForTest(options: TestSessionOptions = {}) {
  const id = options.id ?? 'testuser0000001';
  pb.authStore.save(fakeToken(id), {
    id,
    collectionId: '_pb_users_auth_',
    collectionName: 'users',
    email: 'test@sumlife.invalid',
    name: 'Testperson',
    role: options.role ?? 'member',
    household: '',
  });
  if (options.onboarded ?? true) markOnboarded(id);
  return id;
}

/** Makes the profile lookup answer "no profile yet" (404) instead of hitting the network. */
export function mockNoProfile() {
  return vi
    .spyOn(pb.collection('profiles'), 'getFirstListItem')
    .mockRejectedValue(new ClientResponseError({ status: 404, response: {} }));
}

export function resetSession() {
  pb.authStore.clear();
  localStorage.clear();
  vi.restoreAllMocks();
}
