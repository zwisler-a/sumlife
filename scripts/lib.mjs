// Helpers shared by repo scripts (dev server, docker test).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Ports derived from SUMLIFE_PORT_BASE (default 8090). */
export function ports() {
  const base = Number(process.env.SUMLIFE_PORT_BASE ?? 8090);
  if (!Number.isInteger(base) || base < 1024 || base > 65000) {
    throw new Error(`Invalid SUMLIFE_PORT_BASE: ${process.env.SUMLIFE_PORT_BASE}`);
  }
  return { base, pocketbase: base, vite: base + 1, preview: base + 2 };
}

/**
 * Finds the secrets file: SUMLIFE_ENV_FILE, then <repo>/.env, then the main checkout's .env
 * (worktrees have no .env of their own). Returns undefined when none exists.
 */
export function envFilePath() {
  const candidates = [
    process.env.SUMLIFE_ENV_FILE,
    join(repoRoot, '.env'),
    '/Users/zwisler/workspace/sumlife/.env',
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p));
}

/** Parses a dotenv file (KEY=value, # comments, optional quotes). Never logs values. */
export function loadEnvFile(path) {
  const env = {};
  if (!path) return env;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    let value = match[2].replace(/\s+#.*$/, '');
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    if (value !== '') env[match[1]] = value;
  }
  return env;
}
