// The manual restore in docs/operations.md must not destroy backups. Without S3 the auto backups
// live in pb_data/backups, inside the volume being restored. Wiping the volume deleted all of
// them, and it deleted the chosen backup before unzip could read it. This test runs the
// documented shell block against a fake volume, with docker and sudo stubbed.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/** True when a Docker daemon answers and the given image is present locally (no pulls in tests). */
function dockerWithImage(image: string): boolean {
  try {
    execFileSync('docker', ['image', 'inspect', image], { stdio: 'ignore', timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

const doc = readFileSync(join(import.meta.dirname, '..', '..', 'docs', 'operations.md'), 'utf8');
const restore = doc.slice(doc.indexOf('## Restore'), doc.indexOf('## Updating'));
const block = /\*\*By hand[\s\S]*?```sh\n([\s\S]*?)```/.exec(restore)?.[1] ?? '';

// docker answers `compose ps -aq sumlife` with a container id and `inspect` of that container
// with the /pb/pb_data mount source; sudo runs the command but skips chown (not root here).
const stubs = `
docker() {
  case "$*" in
    'compose ps -aq sumlife') echo cid123 ;;
    inspect\\ *cid123) case "$*" in *'"/pb/pb_data"'*'.Source'*) printf '%s\\n' "$FAKE_VOL" ;; esac ;;
  esac
}
sudo() { if [ "$1" = chown ]; then return 0; fi; "$@"; }
`;

let root: string;
let vol: string;

const sh = (script: string, cwd: string) =>
  execFileSync('bash', ['-euc', script], { cwd, env: { ...process.env, FAKE_VOL: vol } });

/** Builds a PocketBase-style backup zip (no backups/ inside) whose data.db holds `marker`. */
function makeBackup(path: string, marker: string) {
  const src = mkdtempSync(join(root, 'src-'));
  mkdirSync(join(src, 'storage', 'c1'), { recursive: true });
  writeFileSync(join(src, 'data.db'), marker);
  writeFileSync(join(src, 'auxiliary.db'), marker);
  writeFileSync(join(src, 'storage', 'c1', 'photo.jpg'), marker);
  sh(`zip -qr ${JSON.stringify(path)} .`, src);
}

function runRestore(backup: string) {
  const script = block.replace(/^BACKUP=.*$/m, `BACKUP=${JSON.stringify(backup)}`);
  sh(stubs + script, root);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sumlife-restore-'));
  vol = join(root, 'vol');
  // Live volume: current data, a stale WAL, an extra stored file and two on-volume backups.
  mkdirSync(join(vol, 'storage', 'old'), { recursive: true });
  mkdirSync(join(vol, 'backups'));
  writeFileSync(join(vol, 'data.db'), 'live');
  writeFileSync(join(vol, 'data.db-wal'), 'live-wal');
  writeFileSync(join(vol, 'storage', 'old', 'gone.jpg'), 'live');
  makeBackup(join(vol, 'backups', 'auto_a.zip'), 'from-a');
  makeBackup(join(vol, 'backups', 'auto_b.zip'), 'from-b');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('manual restore procedure (docs/operations.md)', () => {
  it('has a runnable By hand block with a BACKUP variable', () => {
    expect(block).toMatch(/^BACKUP=/m);
    expect(block).toContain('docker compose stop sumlife');
    expect(block).toContain('docker compose start sumlife');
  });

  it('never wipes the whole volume', () => {
    expect(block).not.toMatch(/rm -rf "\$VOL"\/\*/);
  });

  it('restores from a backup inside the volume and keeps every backup', () => {
    runRestore(join(vol, 'backups', 'auto_a.zip'));
    const read = (p: string) => readFileSync(join(vol, p), 'utf8');
    expect(read('data.db')).toBe('from-a');
    expect(read('auxiliary.db')).toBe('from-a');
    expect(read('storage/c1/photo.jpg')).toBe('from-a');
    // Stale live files are gone, so nothing from the old database mixes into the restore.
    expect(existsSync(join(vol, 'data.db-wal'))).toBe(false);
    expect(existsSync(join(vol, 'storage', 'old'))).toBe(false);
    // Both on-volume backups survive.
    expect(existsSync(join(vol, 'backups', 'auto_a.zip'))).toBe(true);
    expect(existsSync(join(vol, 'backups', 'auto_b.zip'))).toBe(true);
  });

  it('restores from a downloaded backup outside the volume and keeps on-volume backups', () => {
    makeBackup(join(root, 'pb_backup.zip'), 'downloaded');
    runRestore('./pb_backup.zip');
    expect(readFileSync(join(vol, 'data.db'), 'utf8')).toBe('downloaded');
    expect(existsSync(join(vol, 'backups', 'auto_a.zip'))).toBe(true);
    expect(existsSync(join(vol, 'backups', 'auto_b.zip'))).toBe(true);
  });

  it('warns explicitly against wiping the volume', () => {
    expect(restore).toMatch(/Never wipe the whole volume/);
    expect(restore).toContain('$VOL/backups');
  });

  it('finds the volume by the container mount, not by a project-prefixed volume name', () => {
    // Compose names the volume <project>_sumlife-data, and the project defaults to the directory
    // name, so a hard-coded sumlife_sumlife-data only works in a directory called sumlife.
    expect(block).not.toMatch(/\w_sumlife-data/);
    expect(block).toContain('docker compose ps -aq sumlife');
    expect(block).toMatch(/\/pb\/pb_data/);
  });
});

// Runs the documented VOL line against real Docker: the example compose file in a directory that
// is not called "sumlife". Skipped without a Docker daemon or the local alpine image.
const IMAGE = 'alpine:3.22';
describe.skipIf(!dockerWithImage(IMAGE))('restore VOL lookup against real docker compose', () => {
  it('resolves the volume mountpoint in a project directory not named sumlife', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'sumlife-vol-')), 'mydeploy');
    mkdirSync(dir);
    const example = readFileSync(
      join(import.meta.dirname, '..', '..', 'docker-compose.example.yml'),
      'utf8',
    );
    writeFileSync(join(dir, 'docker-compose.yml'), example);
    writeFileSync(
      join(dir, 'docker-compose.override.yml'),
      `services:\n  sumlife:\n    image: ${IMAGE}\n    pull_policy: never\n    container_name: sumlife-voltest-${process.pid}\n`,
    );
    writeFileSync(join(dir, '.env'), '');
    const run = (script: string) =>
      execFileSync('bash', ['-euc', script], { cwd: dir, encoding: 'utf8', timeout: 60_000 });
    try {
      run(
        'docker compose create --quiet-pull sumlife 2>/dev/null || docker compose create sumlife',
      );
      const volLine = /^VOL=.*$/m.exec(block)?.[0] ?? '';
      expect(volLine).not.toBe('');
      const got = run(`${volLine}\nprintf '%s' "$VOL"`);
      const want = run(
        `docker volume inspect -f '{{ .Mountpoint }}' mydeploy_sumlife-data | tr -d '\\n'`,
      );
      expect(want).toMatch(/mydeploy_sumlife-data/);
      expect(got).toBe(want);
    } finally {
      try {
        run('docker compose down -v --remove-orphans >/dev/null 2>&1');
      } finally {
        rmSync(join(dir, '..'), { recursive: true, force: true });
      }
    }
  }, 90_000);
});
