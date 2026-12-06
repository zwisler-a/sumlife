import { api, superuserToken } from './pocketbase';

export type TestUser = {
  id: string;
  email: string;
  password: string;
  name: string;
  role: 'admin' | 'member';
  /** PocketBase auth token (value for the Authorization header). */
  token: string;
};

let counter = 0;

/**
 * Creates a user directly via the superuser API (bypasses the invite flow) and logs in.
 * Emails are unique per call so parallel tests never collide.
 */
export async function createUser(
  options: { email?: string; password?: string; name?: string; role?: 'admin' | 'member' } = {},
): Promise<TestUser> {
  counter += 1;
  const unique = `${Date.now().toString(36)}${process.pid}${counter}${Math.random().toString(36).slice(2, 6)}`;
  const email = options.email ?? `user-${unique}@sumlife.invalid`;
  const password = options.password ?? 'test-password-123';
  const name = options.name ?? `Testperson ${counter}`;
  const role = options.role ?? 'member';

  const created = await api<{ id: string }>('/api/collections/users/records', {
    token: await superuserToken(),
    body: { email, password, passwordConfirm: password, name, role, verified: true },
  });
  if (created.status !== 200) {
    throw new Error(`createUser failed (${created.status}): ${JSON.stringify(created.body)}`);
  }
  const login = await api<{ token: string }>('/api/collections/users/auth-with-password', {
    body: { identity: email, password },
  });
  if (login.status !== 200) throw new Error(`login failed (${login.status})`);
  return { id: created.body.id, email, password, name, role, token: login.body.token };
}
