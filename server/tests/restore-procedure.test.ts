// The manual restore in docs/operations.md must not destroy backups. Without S3 the auto backups
// live in pb_data/backups, inside the volume being restored. Wiping the volume deleted all of
// them, and it deleted the chosen backup before unzip could read it. This test runs the
// documented shell block against a fake volume, with docker and sudo stubbed.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const doc = readFileSync(join(import.meta.dirname, '..', '..', 'docs', 'operations.md'), 'utf8');
const restore = doc.slice(doc.indexOf('## Restore'), doc.indexOf('## Updating'));
const block = /\*\*By hand[^\n]*\n+```sh\n([\s\S]*?)```/.exec(restore)?.[1] ?? '';

// docker only answers `volume inspect`; sudo runs the command but skips chown (not root here).
const stubs = `
docker() { if [ "$1" = volume ]; then printf '%s\\n' "$FAKE_VOL"; fi; }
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
});
