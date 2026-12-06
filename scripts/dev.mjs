// `pnpm dev`: PocketBase (port base) + Vite dev server (port base + 1, proxies /api).
// Data lives in server/pb_data (gitignored). Secrets come from the .env file (see lib.mjs).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { envFilePath, loadEnvFile, ports, repoRoot } from './lib.mjs';

const { pocketbase, vite } = ports();
const serverDir = join(repoRoot, 'server');
const bin = join(serverDir, 'bin', 'pocketbase');

if (!existsSync(bin)) {
  const res = spawnSync('sh', [join(serverDir, 'scripts', 'fetch-pocketbase.sh')], {
    stdio: 'inherit',
  });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

const envFile = envFilePath();
const fileEnv = loadEnvFile(envFile);
const env = { ...fileEnv, ...process.env };
if (!env.GEMINI_API_KEY) env.GEMINI_MOCK = '1';
console.log(
  `[dev] env file: ${envFile ?? 'none'} · Gemini: ${env.GEMINI_MOCK === '1' ? 'mock' : 'live'}`,
);

const children = [];
function run(name, command, args, extraEnv = {}) {
  const child = spawn(command, args, {
    cwd: repoRoot,
    env: { ...env, ...extraEnv },
    stdio: 'inherit',
    // own process group so shutdown also reaches grandchildren (pnpm → vite)
    detached: true,
  });
  child.on('exit', (code) => {
    console.log(`[dev] ${name} exited (${code ?? 'signal'})`);
    shutdown(code ?? 0);
  });
  children.push(child);
}

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
  setTimeout(() => process.exit(code), 500);
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => shutdown(0));

run('pocketbase', bin, [
  'serve',
  '--dev',
  `--http=127.0.0.1:${pocketbase}`,
  `--dir=${join(serverDir, 'pb_data')}`,
  `--migrationsDir=${join(serverDir, 'pb_migrations')}`,
  `--hooksDir=${join(serverDir, 'pb_hooks')}`,
]);
run('vite', 'pnpm', ['--filter', '@sumlife/web', 'dev'], {
  SUMLIFE_PORT_BASE: String(ports().base),
});

console.log(`[dev] App:        http://127.0.0.1:${vite}`);
console.log(`[dev] PocketBase: http://127.0.0.1:${pocketbase}/_/`);
console.log(
  `[dev] Create a superuser once: server/bin/pocketbase superuser upsert EMAIL PASS --dir server/pb_data`,
);
