// The release builds linux/amd64 and linux/arm64. The PWA build and the PocketBase download do not
// depend on the CPU they run on, so those stages run on $BUILDPLATFORM and skip QEMU; only the
// runtime stage is built per target (ADR-0065).
//
// SUMLIFE_DOCKER_BUILD_TEST=1 also cross-builds the pocketbase stage for the other architecture
// and checks the binary inside it (needs Docker buildx and network).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, openSync, readFileSync, readSync, closeSync, rmSync } from 'node:fs';
import { arch, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..', '..');
const dockerfile = readFileSync(join(root, 'Dockerfile'), 'utf8');

interface Stage {
  platform: string | null;
  image: string;
  name: string | null;
  body: string;
}

function stages(text: string): Stage[] {
  const out: Stage[] = [];
  const lines = text.split('\n');
  for (const line of lines) {
    const m = /^FROM\s+(?:--platform=(\S+)\s+)?(\S+)(?:\s+AS\s+(\S+))?\s*$/i.exec(line);
    if (m) {
      out.push({ platform: m[1] ?? null, image: m[2]!, name: m[3] ?? null, body: '' });
    } else if (out.length > 0) {
      out[out.length - 1]!.body += `${line}\n`;
    }
  }
  return out;
}

const all = stages(dockerfile);
const byName = (name: string) => all.find((s) => s.name === name);

describe('Dockerfile stage platforms (ADR-0065)', () => {
  it('has the web, pocketbase and runtime stages', () => {
    expect(all.map((s) => s.name)).toEqual(['web', 'pocketbase', null]);
  });

  it('builds the PWA on the build platform', () => {
    expect(byName('web')?.platform).toBe('$BUILDPLATFORM');
  });

  it('fetches PocketBase on the build platform, for the target architecture', () => {
    const pb = byName('pocketbase');
    expect(pb?.platform).toBe('$BUILDPLATFORM');
    expect(pb?.body).toMatch(/^ARG TARGETARCH$/m);
    expect(pb?.body).toMatch(/fetch-pocketbase\.sh linux "\$\{TARGETARCH/);
  });

  it('builds the runtime stage for the target platform', () => {
    const runtime = all[all.length - 1]!;
    expect(runtime.platform).toBeNull();
    expect(runtime.body).toContain('COPY --from=pocketbase /out/pocketbase /pb/pocketbase');
    expect(runtime.body).toContain('COPY --from=web /app/apps/web/dist /pb/pb_public');
    // curl was only needed by the recipe import (ADR-0040), removed with recipes (ADR-0086)
    expect(runtime.body).toMatch(/^RUN apk add --no-cache ca-certificates tzdata/m);
    expect(runtime.body).not.toMatch(/^RUN apk add --no-cache [^\n]*\bcurl\b/m);
  });

  it('the release builds both architectures', () => {
    const ci = readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
    expect(ci).toContain('platforms: linux/amd64,linux/arm64');
  });
});

// ELF e_machine: 0x3e x86-64, 0xb7 AArch64.
const ELF_MACHINE: Record<string, number> = { amd64: 0x3e, arm64: 0xb7 };

describe.runIf(process.env.SUMLIFE_DOCKER_BUILD_TEST === '1')(
  'pocketbase stage cross-build (ADR-0065)',
  () => {
    const foreign = arch() === 'arm64' ? 'amd64' : 'arm64';

    it(`ships a ${foreign} binary when built for linux/${foreign}`, () => {
      const out = mkdtempSync(join(tmpdir(), 'sumlife-pb-stage-'));
      try {
        execFileSync(
          'docker',
          [
            'buildx',
            'build',
            '--target',
            'pocketbase',
            '--platform',
            `linux/${foreign}`,
            '--output',
            `type=local,dest=${out}`,
            root,
          ],
          { stdio: 'inherit', timeout: 300_000 },
        );
        const fd = openSync(join(out, 'out', 'pocketbase'), 'r');
        const head = Buffer.alloc(20);
        readSync(fd, head, 0, 20, 0);
        closeSync(fd);
        expect(head.subarray(0, 4).toString('latin1')).toBe('\x7fELF');
        expect(head.readUInt16LE(18)).toBe(ELF_MACHINE[foreign]);
      } finally {
        rmSync(out, { recursive: true, force: true });
      }
    }, 300_000);
  },
);
