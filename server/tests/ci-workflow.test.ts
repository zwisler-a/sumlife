// The release image must only reach ghcr.io after CI passed (ADR-0060). Owners update with
// `docker compose pull` against :latest, so an ungated push would ship a red build.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

interface Step {
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
}
interface Job {
  needs?: string | string[];
  if?: string;
  permissions?: Record<string, string>;
  steps?: Step[];
}
interface Workflow {
  on: Record<string, unknown>;
  permissions?: Record<string, string>;
  jobs: Record<string, Job>;
}

const dir = join(import.meta.dirname, '..', '..', '.github', 'workflows');
const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
const load = (file: string) => parse(readFileSync(join(dir, file), 'utf8')) as Workflow;
const ci = load('ci.yml');

const needs = (job: Job) => (job.needs === undefined ? [] : [job.needs].flat());
const pushesImage = (job: Job) =>
  (job.steps ?? []).some(
    (s) =>
      (s.uses?.startsWith('docker/build-push-action') && s.with?.push === true) ||
      /docker\s+push|ghcr\.io/.test(s.run ?? ''),
  );

/** Jobs that `name` depends on, directly or transitively. */
function ancestors(wf: Workflow, name: string, seen = new Set<string>()): Set<string> {
  for (const dep of needs(wf.jobs[name]!)) {
    if (!seen.has(dep)) {
      seen.add(dep);
      ancestors(wf, dep, seen);
    }
  }
  return seen;
}

describe('release gating (ADR-0060)', () => {
  it('only the release job in ci.yml pushes an image', () => {
    const pushers = files.flatMap((f) =>
      Object.entries(load(f).jobs)
        .filter(([, job]) => pushesImage(job))
        .map(([name]) => `${f}:${name}`),
    );
    expect(pushers).toEqual(['ci.yml:release']);
  });

  it('release needs the checks and the container e2e', () => {
    const deps = ancestors(ci, 'release');
    expect(deps).toContain('checks');
    expect(deps).toContain('image-e2e');
    // image-e2e must really run the e2e suite against the image, or the gate is empty.
    const runs = (ci.jobs['image-e2e']!.steps ?? []).map((s) => s.run ?? '').join('\n');
    expect(runs).toMatch(/DOCKER_E2E=1 .*scripts\/docker-test\.sh/);
    const checks = (ci.jobs.checks!.steps ?? []).map((s) => s.run ?? '');
    for (const cmd of ['pnpm lint', 'pnpm typecheck', 'pnpm test']) expect(checks).toContain(cmd);
  });

  it('release does not override the implicit success() gate', () => {
    // A status function in `if:` (always(), failure(), cancelled()) would let it run after a red job.
    expect(ci.jobs.release!.if ?? '').not.toMatch(/always\(|failure\(|cancelled\(/);
  });

  it('release only runs for main, never for pull requests', () => {
    const cond = ci.jobs.release!.if ?? '';
    expect(cond).toContain("github.ref == 'refs/heads/main'");
    expect(cond).not.toContain('pull_request');
    expect(cond).toMatch(/github\.event_name == 'push'/);
  });

  it('registry write access is limited to the release job', () => {
    expect(ci.permissions).toEqual({ contents: 'read' });
    for (const [name, job] of Object.entries(ci.jobs)) {
      if (name !== 'release') expect(job.permissions?.packages).not.toBe('write');
    }
    expect(ci.jobs.release!.permissions?.packages).toBe('write');
  });

  it('deploy waits for the release and keeps the webhook in secrets (ADR-0074)', () => {
    expect(needs(ci.jobs.deploy!)).toContain('release');
    const raw = readFileSync(join(dir, 'ci.yml'), 'utf8');
    expect(raw).toContain('${{ secrets.DEPLOY_WEBHOOK_URL }}');
    expect(raw).toContain('${{ secrets.DEPLOY_WEBHOOK_PASSWORD }}');
    expect(raw).not.toMatch(/https:\/\/[^\s'"]*\/webhook\//);
  });
});
