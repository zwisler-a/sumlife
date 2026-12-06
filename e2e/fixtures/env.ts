/**
 * Shared e2e configuration. Two modes:
 * - local (default): Playwright starts an isolated PocketBase on SUMLIFE_PORT_BASE and a Vite
 *   preview on SUMLIFE_PORT_BASE + 2 (which proxies /api to PocketBase).
 * - external: E2E_BASE_URL points at a running Sumlife container that serves app + API
 *   (used by CI to test the Docker image).
 */
export const portBase = Number(process.env.SUMLIFE_PORT_BASE ?? 8090);
export const externalBaseUrl = process.env.E2E_BASE_URL?.replace(/\/$/, '');

export const pocketbaseUrl = externalBaseUrl ?? `http://127.0.0.1:${portBase}`;
export const appUrl = externalBaseUrl ?? `http://127.0.0.1:${portBase + 2}`;

export const superuser = {
  email: process.env.E2E_SUPERUSER_EMAIL ?? 'e2e-admin@sumlife.invalid',
  password: process.env.E2E_SUPERUSER_PASSWORD ?? 'e2e-superuser-password',
};
