// ADR-0069: the migration that removes meal categories and water tracking upgrades existing data
// cleanly. Runs the real PocketBase binary: every migration before ADR-0069, a fixture that
// writes old-style data (meals, water), the ADR-0069 migration, then a fixture that reports the
// resulting schema and records.
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const server = join(import.meta.dirname, '..');
const bin = join(server, 'bin', 'pocketbase');
const MIGRATION = '1797100000_no_meals_no_water.js';
const fixtures = join(import.meta.dirname, 'fixtures', 'migration-no-meals');

type Row = Record<string, unknown>;
type Report = {
  fields: Record<'log_entries' | 'meal_templates' | 'reminders' | 'profiles', string[]>;
  water_entries: boolean;
  log_entries: Row[];
  meal_templates: Row[];
  reminders: Row[];
  profiles: Row[];
};

let dir: string;
let report: Report;

beforeAll(() => {
  if (!existsSync(bin)) {
    const fetched = spawnSync('sh', [join(server, 'scripts', 'fetch-pocketbase.sh')], {
      stdio: 'inherit',
    });
    if (fetched.status !== 0) throw new Error('could not fetch PocketBase');
  }
  dir = mkdtempSync(join(tmpdir(), 'sumlife-migration-'));
  const migrations = join(dir, 'migrations');
  mkdirSync(migrations);
  for (const f of readdirSync(join(server, 'pb_migrations'))) {
    if (f.endsWith('.js') && f <= MIGRATION) {
      copyFileSync(join(server, 'pb_migrations', f), join(migrations, f));
    }
  }
  for (const f of readdirSync(fixtures)) copyFileSync(join(fixtures, f), join(migrations, f));
  const out = join(dir, 'report.json');
  const res = spawnSync(
    bin,
    [
      'migrate',
      'up',
      `--dir=${join(dir, 'data')}`,
      `--migrationsDir=${migrations}`,
      // earlier migrations load helpers from the hooks (e.g. the food seed)
      `--hooksDir=${join(server, 'pb_hooks')}`,
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, MIGRATION_TEST_OUT: out },
      // the food seed can log a lot of SQL; the default 1 MB buffer would abort the run
      maxBuffer: 512 * 1024 * 1024,
    },
  );
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(`migrate up failed:\n${res.stdout}\n${res.stderr}`);
  report = JSON.parse(readFileSync(out, 'utf8')) as Report;
}, 60_000);

afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('migration: no meal categories, no water tracking (ADR-0069)', () => {
  it('drops the meal field from entries and templates, keeping logged_at order', () => {
    expect(report.fields.log_entries).not.toContain('meal');
    expect(report.fields.meal_templates).not.toContain('meal');
    expect(report.log_entries.map((e) => [e.name, e.logged_at])).toEqual([
      ['Brot', 1000],
      ['Apfel', 2000],
      ['Suppe', 3000],
    ]);
    for (const e of report.log_entries) expect(e).not.toHaveProperty('meal');
    expect(report.meal_templates).toHaveLength(1);
    expect(report.meal_templates[0]).toMatchObject({ name: 'Brotzeit' });
    expect(report.meal_templates[0]).not.toHaveProperty('meal');
  });

  it('turns per-meal reminders into label-less times, keeping time and on/off state', () => {
    expect(report.fields.reminders).toContain('label');
    expect(report.fields.reminders).not.toContain('meal');
    expect(report.reminders.map((r) => [r.label, r.local_time, r.enabled])).toEqual([
      ['', '08:00', true],
      ['', '18:30', false],
    ]);
  });

  it('drops the water goal and the water_entries collection', () => {
    expect(report.fields.profiles).not.toContain('water_goal_ml');
    expect(report.profiles).toHaveLength(1);
    expect(report.profiles[0]).not.toHaveProperty('water_goal_ml');
    expect(report.water_entries).toBe(false);
  });
});
