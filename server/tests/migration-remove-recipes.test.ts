// ADR-0086: the migration that removes recipes upgrades existing data cleanly. Runs the real
// PocketBase binary: every migration before ADR-0086, a fixture that writes a recipe and an entry
// logged from it, the ADR-0086 migration, then a fixture that reports the resulting schema and
// records. A second run applies the migration to a fresh database (no recipes left to drop).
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
const MIGRATION = '1797300000_remove_recipes.js';
const fixtures = join(import.meta.dirname, 'fixtures', 'migration-remove-recipes');

type Row = Record<string, unknown>;
type Report = {
  recipes: boolean;
  log_entry_fields: string[];
  input_methods: string[];
  log_entries: Row[];
  meal_templates: Row[];
};

const dirs: string[] = [];

/** Runs the migrations up to and including ADR-0086 with the given fixtures in between. */
function migrate(fixtureFiles: string[]): Report {
  const dir = mkdtempSync(join(tmpdir(), 'sumlife-migration-'));
  dirs.push(dir);
  const migrations = join(dir, 'migrations');
  mkdirSync(migrations);
  for (const f of readdirSync(join(server, 'pb_migrations'))) {
    if (f.endsWith('.js') && f <= MIGRATION) {
      copyFileSync(join(server, 'pb_migrations', f), join(migrations, f));
    }
  }
  for (const f of fixtureFiles) copyFileSync(join(fixtures, f), join(migrations, f));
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
  return JSON.parse(readFileSync(out, 'utf8')) as Report;
}

let upgraded: Report;
let fresh: Report;

beforeAll(() => {
  if (!existsSync(bin)) {
    const fetched = spawnSync('sh', [join(server, 'scripts', 'fetch-pocketbase.sh')], {
      stdio: 'inherit',
    });
    if (fetched.status !== 0) throw new Error('could not fetch PocketBase');
  }
  upgraded = migrate(readdirSync(fixtures));
  fresh = migrate(['1797350000_report.js']);
}, 120_000);

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe('migration: remove recipes (ADR-0086)', () => {
  it('drops the recipes collection and the entries’ link to it', () => {
    expect(upgraded.recipes).toBe(false);
    expect(upgraded.log_entry_fields).not.toContain('recipe');
    expect(upgraded.log_entry_fields).toEqual(expect.arrayContaining(['food', 'nutrients']));
  });

  it('keeps entries logged from a recipe with their stored nutrients', () => {
    expect(upgraded.log_entries.map((e) => [e.name, e.input_method, e.quantity, e.unit])).toEqual([
      ['Linsen-Curry', 'recipe', 1.5, 'serving'],
      ['Apfel', 'search', 150, 'g'],
    ]);
    expect(upgraded.log_entries[0]).toMatchObject({ grams: 300, nutrients: { kcal: 630 } });
    expect(upgraded.log_entries[0]).not.toHaveProperty('recipe');
    // old entries stay valid: "recipe" is still an accepted input method
    expect(upgraded.input_methods).toContain('recipe');
  });

  it('keeps Vorlagen', () => {
    expect(upgraded.meal_templates).toHaveLength(1);
    expect(upgraded.meal_templates[0]).toMatchObject({ name: 'Brotzeit' });
  });

  it('runs on a database without recipe data too', () => {
    expect(fresh.recipes).toBe(false);
    expect(fresh.log_entry_fields).not.toContain('recipe');
  });
});
