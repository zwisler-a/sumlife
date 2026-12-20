import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { portBase } from './env';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

export type IsolatedPocketBase = {
  url: string;
  /** Same shape as `api()`, but against this instance. */
  api: <T = Record<string, unknown>>(
    path: string,
    options?: { method?: string; token?: string; body?: unknown },
  ) => Promise<{ status: number; body: T }>;
  stop: () => Promise<void>;
};

/**
 * Starts a second, empty PocketBase (fresh data dir, migrations, e2e superuser) for tests that
 * need a server without any users, e.g. "the first user becomes admin". Port: base + `offset`.
 * `env` adds environment variables (e.g. Google OAuth settings pointing at a mock provider).
 */
export async function startIsolatedPocketBase(
  offset = 7,
  env: Record<string, string> = {},
): Promise<IsolatedPocketBase> {
  const port = portBase + offset;
  const url = `http://127.0.0.1:${port}`;
  const child: ChildProcess = spawn('node', ['e2e/scripts/start-pocketbase.mjs'], {
    cwd: repoRoot,
    // no mock Mealie (ADR-0088): its port (base + offset + 4) can be another instance's port
    env: { ...process.env, E2E_MEALIE: 'off', ...env, SUMLIFE_PORT_BASE: String(port) },
    stdio: 'ignore',
  });

  const deadline = Date.now() + 60_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error('isolated PocketBase exited during startup');
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) break;
    } catch {
      // not up yet
    }
    if (Date.now() > deadline) {
      child.kill('SIGTERM');
      throw new Error('isolated PocketBase did not start');
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  const api: IsolatedPocketBase['api'] = async (path, options = {}) => {
    const headers: Record<string, string> = {};
    if (options.token) headers.Authorization = options.token;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${url}${path}`, {
      method: options.method ?? (options.body !== undefined ? 'POST' : 'GET'),
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : {}) as never };
  };

  const stop = () =>
    new Promise<void>((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', () => resolve());
      child.kill('SIGTERM');
    });

  return { url, api, stop };
}
