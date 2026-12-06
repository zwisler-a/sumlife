// docker-compose.example.yml must not publish PocketBase on every host interface. Port 8090 is
// plain HTTP and serves auth, the superuser dashboard /_/ and the first-start pbinstall link from
// the logs. The documented reverse proxy reaches it at 127.0.0.1:8090 (ADR-0063).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = join(import.meta.dirname, '..', '..');
const exampleText = readFileSync(join(root, 'docker-compose.example.yml'), 'utf8');
const example = parse(exampleText) as {
  services: { sumlife: { ports?: unknown[] } };
};
const operations = readFileSync(join(root, 'docs', 'operations.md'), 'utf8');

function dockerCompose(): boolean {
  try {
    execFileSync('docker', ['compose', 'version'], { stdio: 'ignore', timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

describe('docker-compose.example.yml port exposure', () => {
  it('publishes 8090 on the loopback interface only', () => {
    const ports = example.services.sumlife.ports ?? [];
    expect(ports).toEqual(['127.0.0.1:8090:8090']);
  });

  it('has no published port without a host IP', () => {
    for (const p of example.services.sumlife.ports ?? []) {
      // "HOST:CONTAINER" or a bare "CONTAINER" binds 0.0.0.0 (all interfaces).
      expect(String(p).split(':')).toHaveLength(3);
      expect(String(p)).not.toMatch(/^0\.0\.0\.0:/);
    }
  });

  it('matches the reverse proxy target in docs/operations.md', () => {
    expect(operations).toContain('reverse_proxy 127.0.0.1:8090');
    expect(operations).toContain("ports: ['10.0.0.1:8090:8090']");
  });

  it.skipIf(!dockerCompose())(
    'docker compose resolves the port to host_ip 127.0.0.1',
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'sumlife-compose-'));
      try {
        writeFileSync(join(dir, 'docker-compose.yml'), exampleText);
        writeFileSync(join(dir, '.env'), '');
        const out = execFileSync('docker', ['compose', 'config', '--format', 'json'], {
          cwd: dir,
          encoding: 'utf8',
          timeout: 30_000,
        });
        const ports = (
          JSON.parse(out) as {
            services: {
              sumlife: { ports: { host_ip?: string; target: number; published: string }[] };
            };
          }
        ).services.sumlife.ports;
        expect(ports).toHaveLength(1);
        expect(ports[0]).toMatchObject({ host_ip: '127.0.0.1', target: 8090, published: '8090' });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    60_000,
  );
});
