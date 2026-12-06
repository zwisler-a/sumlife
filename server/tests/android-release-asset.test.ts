// The Android release asset says whether it is debug-signed (ADR-0062), and the docs name the
// files android.yml really attaches. A debug-signed APK cannot be replaced by a release-signed
// one, so users must be able to tell them apart before installing.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = join(import.meta.dirname, '..', '..');
const script = join(root, 'android', 'scripts', 'release-asset.mjs');

interface Step {
  name?: string;
  id?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
}
const workflow = parse(readFileSync(join(root, '.github', 'workflows', 'android.yml'), 'utf8')) as {
  jobs: { apk: { steps: Step[] } };
};
const steps = workflow.jobs.apk.steps;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function run(built: string[], version = '1.2.3') {
  const dir = mkdtempSync(join(tmpdir(), 'sumlife-apk-'));
  dirs.push(dir);
  const dist = join(dir, 'dist');
  const output = join(dir, 'github-output');
  mkdirSync(dist);
  for (const f of built) writeFileSync(join(dist, f), 'apk');
  writeFileSync(output, '');
  const res = spawnSync('node', [script, dist, version], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_OUTPUT: output },
  });
  const outputs = Object.fromEntries(
    readFileSync(output, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
  return { status: res.status, stderr: res.stderr, dist, outputs };
}

describe('android release asset (ADR-0062)', () => {
  it('names a release-signed APK sumlife-<version>.apk without a debug warning', () => {
    const r = run(['sumlife-release.apk']);
    expect(r.status).toBe(0);
    expect(readdirSync(r.dist).filter((f) => f.endsWith('.apk'))).toEqual(['sumlife-1.2.3.apk']);
    expect(r.outputs).toMatchObject({ asset: 'sumlife-1.2.3.apk', signing: 'release' });
    const body = readFileSync(r.outputs.body_path!, 'utf8');
    expect(body).toContain('Sumlife für Android');
    expect(body).not.toMatch(/debug/i);
  });

  it('marks a debug-signed APK in the file name and the release body', () => {
    const r = run(['sumlife-debug.apk']);
    expect(r.status).toBe(0);
    expect(readdirSync(r.dist).filter((f) => f.endsWith('.apk'))).toEqual([
      'sumlife-1.2.3-debug.apk',
    ]);
    expect(r.outputs).toMatchObject({ asset: 'sumlife-1.2.3-debug.apk', signing: 'debug' });
    const body = readFileSync(r.outputs.body_path!, 'utf8');
    expect(body).toContain('Debug-signiertes APK');
    expect(body).toContain('deinstallieren');
  });

  it('fails instead of guessing when the build output is missing or ambiguous', () => {
    expect(run([]).status).not.toBe(0);
    expect(run(['sumlife-debug.apk', 'sumlife-release.apk']).status).not.toBe(0);
    expect(run(['sumlife-release.apk'], '../evil').status).not.toBe(0);
  });

  it('android.yml uses the script and attaches only its asset with its body', () => {
    const build = steps.findIndex((s) => s.name === 'Build APK');
    const asset = steps.findIndex((s) => s.id === 'asset');
    expect(build).toBeGreaterThanOrEqual(0);
    expect(asset).toBeGreaterThan(build);
    expect(steps[asset]!.run).toMatch(/node android\/scripts\/release-asset\.mjs android\/dist /);
    // The old inline rename dropped the signing from the name.
    expect(steps.map((s) => s.run ?? '').join('\n')).not.toMatch(/\bmv\b.*\.apk/);
    const release = steps.find((s) => s.uses?.startsWith('softprops/action-gh-release'))!;
    expect(release.with?.files).toBe('android/dist/${{ steps.asset.outputs.asset }}');
    expect(release.with?.body_path).toBe('${{ steps.asset.outputs.body_path }}');
    expect(release.with?.body).toBeUndefined();
  });

  it('docs name the assets android.yml really attaches', () => {
    for (const doc of ['operations.md', 'android.md']) {
      const text = readFileSync(join(root, 'docs', doc), 'utf8');
      expect(text, doc).toContain('`sumlife-<version>.apk`');
      expect(text, doc).toContain('`sumlife-<version>-debug.apk`');
      expect(text, doc).not.toMatch(/android\.yml`?\s+attaches\s+`sumlife-release\.apk`/);
    }
  });
});
