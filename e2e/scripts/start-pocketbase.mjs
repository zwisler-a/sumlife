// Starts an isolated PocketBase for one e2e run: fresh temp data dir, migrations applied,
// e2e superuser created, Gemini mocked. Removes the data dir on exit.
// Env: SUMLIFE_PORT_BASE (PocketBase port), E2E_SUPERUSER_EMAIL / E2E_SUPERUSER_PASSWORD,
//      E2E_PB_LOG=1 to show PocketBase output, E2E_RATE_LIMITS=prod to keep the production rate
//      limits (default: switched off, see e2e/scripts/pb_migrations_e2e).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateVapidKeys } from '../../scripts/vapid.mjs';
import { startMockPushy } from './mock-pushy.mjs';
import { startMockMealie } from './mock-mealie.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const serverDir = join(root, 'server');
const bin = join(serverDir, 'bin', 'pocketbase');
const port = Number(process.env.SUMLIFE_PORT_BASE ?? 8090);
const email = process.env.E2E_SUPERUSER_EMAIL ?? 'e2e-admin@sumlife.invalid';
const password = process.env.E2E_SUPERUSER_PASSWORD ?? 'e2e-superuser-password';

if (!existsSync(bin)) {
  const fetched = spawnSync('sh', [join(serverDir, 'scripts', 'fetch-pocketbase.sh')], {
    stdio: 'inherit',
  });
  if (fetched.status !== 0) process.exit(fetched.status ?? 1);
}

// Remove data dirs left behind by runs whose process is gone (e.g. killed with SIGKILL).
const PREFIX = 'sumlife-e2e-';
for (const name of readdirSync(tmpdir())) {
  const match = new RegExp(`^${PREFIX}(\\d+)-`).exec(name);
  if (!match) continue;
  try {
    process.kill(Number(match[1]), 0);
  } catch {
    rmSync(join(tmpdir(), name), { recursive: true, force: true });
  }
}

const dataDir = mkdtempSync(join(tmpdir(), `${PREFIX}${process.pid}-`));
const dirs = [
  `--dir=${dataDir}`,
  `--migrationsDir=${join(serverDir, 'pb_migrations')}`,
  `--hooksDir=${join(serverDir, 'pb_hooks')}`,
];
// OFF_MOCK=1: Open Food Facts answered from recorded fixtures (server/pb_hooks/fixtures/off)
const env = { ...process.env, GEMINI_MOCK: '1', GEMINI_API_KEY: '', OFF_MOCK: '1' };
// T13: Web Push with throwaway VAPID keys; PUSH_ALLOW_HTTP=1 lets tests use a local mock
// push service (http://127.0.0.1:…) as subscription endpoint.
if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
  const vapid = generateVapidKeys();
  env.VAPID_PUBLIC_KEY = vapid.publicKey;
  env.VAPID_PRIVATE_KEY = vapid.privateKey;
  env.VAPID_SUBJECT = 'mailto:e2e@sumlife.invalid';
}
env.PUSH_ALLOW_HTTP = '1';
// Pushy channel: a local mock Pushy server on SUMLIFE_PORT_BASE + 3 (e2e/scripts/mock-pushy.mjs)
// unless PUSHY_URL is given. Tests read what it received from GET /messages.
let mockPushy = null;
if (!env.PUSHY_URL) {
  mockPushy = await startMockPushy(port + 3);
  env.PUSHY_URL = mockPushy.url;
}
// Mealie recipes (ADR-0088): a local mock Mealie on SUMLIFE_PORT_BASE + 4
// (e2e/scripts/mock-mealie.mjs) unless MEALIE_URL is given or E2E_MEALIE=off (isolated
// PocketBases of single specs: their base + 4 may be another isolated instance's port). Tests read
// what it received from GET /__requests (Sumlife must only send GETs).
let mockMealie = null;
if (!env.MEALIE_URL && process.env.E2E_MEALIE !== 'off') {
  mockMealie = await startMockMealie(port + 4);
  env.MEALIE_URL = mockMealie.url;
  env.MEALIE_API_TOKEN = mockMealie.token;
  env.MEALIE_PUBLIC_URL = 'https://mealie.e2e.invalid';
}
const quiet = process.env.E2E_PB_LOG === '1' ? 'inherit' : 'ignore';

const cleanup = () => {
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // ignore
  }
};

const migrate = spawnSync(bin, ['migrate', 'up', ...dirs], { env, stdio: quiet });
if (migrate.status !== 0) {
  cleanup();
  console.error('PocketBase migrations failed');
  process.exit(1);
}
// The suite logs in far more often from 127.0.0.1 than the production limits allow (ADR-0041).
if (process.env.E2E_RATE_LIMITS !== 'prod') {
  const relax = spawnSync(
    bin,
    [
      'migrate',
      'up',
      `--dir=${dataDir}`,
      `--migrationsDir=${join(root, 'e2e', 'scripts', 'pb_migrations_e2e')}`,
      `--hooksDir=${join(serverDir, 'pb_hooks')}`,
    ],
    { env, stdio: quiet },
  );
  if (relax.status !== 0) {
    cleanup();
    console.error('Switching off rate limits for e2e failed');
    process.exit(1);
  }
}
const upsert = spawnSync(bin, ['superuser', 'upsert', email, password, ...dirs], {
  env,
  stdio: quiet,
});
if (upsert.status !== 0) {
  cleanup();
  console.error('Creating the e2e superuser failed');
  process.exit(1);
}

const child = spawn(bin, ['serve', `--http=127.0.0.1:${port}`, ...dirs], { env, stdio: quiet });
console.log(`[e2e] PocketBase on http://127.0.0.1:${port} (data: ${dataDir})`);

let stopping = false;
const stop = (signal) => {
  if (stopping) return;
  stopping = true;
  child.kill(signal);
};
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop(signal));
child.on('exit', (code) => {
  cleanup();
  void mockPushy?.close();
  void mockMealie?.close();
  process.exit(stopping ? 0 : (code ?? 1));
});
