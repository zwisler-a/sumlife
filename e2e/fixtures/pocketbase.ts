import { pocketbaseUrl, superuser } from './env';

export type ApiResult<T = Record<string, unknown>> = { status: number; body: T };

/** Minimal PocketBase REST client for tests (no SDK, so tests see raw status codes). */
export async function api<T = Record<string, unknown>>(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = options.token;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${pocketbaseUrl}${path}`, {
    method: options.method ?? (options.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let body: unknown = {};
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }
  }
  return { status: res.status, body: body as T };
}

let cachedSuperuserToken: string | undefined;

/** Auth token of the e2e superuser (created by e2e/scripts/start-pocketbase.mjs). */
export async function superuserToken(): Promise<string> {
  if (cachedSuperuserToken) return cachedSuperuserToken;
  const res = await api<{ token: string }>('/api/collections/_superusers/auth-with-password', {
    body: { identity: superuser.email, password: superuser.password },
  });
  if (res.status !== 200) throw new Error(`superuser login failed: ${res.status}`);
  cachedSuperuserToken = res.body.token;
  return cachedSuperuserToken;
}

/** Generates a PocketBase-format record id (15 chars [a-z0-9]), as the client does. */
export function newId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let i = 0; i < 15; i++) id += alphabet[Math.floor(Math.random() * alphabet.length)];
  return id;
}

export type ListResult<T = Record<string, unknown>> = {
  items: T[];
  totalItems: number;
  page: number;
  perPage: number;
};
