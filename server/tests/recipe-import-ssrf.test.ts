// SSRF protection of the recipe URL import (lib/recipeImport.js, ADR-0040): numeric host
// shorthands, wildcard-DNS names, resolved addresses and redirect hops. fetchPage gets a fake
// command runner that plays getent and curl.
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

type Checked = { ok: boolean; code?: string; url?: string; host?: string; port?: number };
type Page = { ok: boolean; code?: string; status?: number; html?: string; url?: string };
type Run = (name: string, args: string[]) => string;
type ImportLib = {
  MAX_REDIRECTS: number;
  checkUrl: (url: unknown, allowPrivate: boolean) => Checked;
  isPublicAddress: (ip: string) => boolean;
  parseIPv6: (ip: string) => number[] | null;
  parseGetent: (out: string) => string[];
  parseDscacheutil: (out: string) => string[];
  resolveHost: (host: string, run: Run) => string[];
  curlArgs: (url: string, port: number, pin: string | null) => string[];
  parseCurlOutput: (out: string) => { status: number; redirect: string; html: string };
  fetchPage: (url: string, allowPrivate: boolean, run: Run) => Page;
};

const require = createRequire(import.meta.url);
const lib = require('../pb_hooks/lib/recipeImport.js') as ImportLib;

const META = '\n--sumlife-curl-meta--\n';
const curlOut = (status: number, body = '', redirect = '') =>
  `${body}${META}${status}\n${redirect}`;
const RECIPE_HTML =
  '<script type="application/ld+json">{"@type":"Recipe","name":"R","recipeIngredient":["1 Ei"]}</script>';

/** Fake runner: `dns` maps host → addresses, `pages` maps URL → curl output. Records calls. */
function fakeRun(dns: Record<string, string[]>, pages: Record<string, string>) {
  const calls: { name: string; args: string[] }[] = [];
  const run: Run = (name, args) => {
    calls.push({ name, args });
    if (name === 'getent') {
      const ips = dns[args[1]!];
      if (!ips) throw new Error('exit status 2');
      return ips.map((ip) => `${ip}       STREAM ${args[1]}\n`).join('');
    }
    if (name === 'curl') {
      const url = args[args.indexOf('--url') + 1]!;
      const out = pages[url];
      if (out === undefined) throw new Error('curl: (7) Failed to connect');
      return out;
    }
    throw new Error(`unexpected command ${name}`);
  };
  return { run, calls, curlUrls: () => calls.filter((c) => c.name === 'curl').map((c) => c.args) };
}

describe('recipe import URL check', () => {
  it('refuses numeric host shorthands that resolve to loopback', () => {
    for (const u of [
      'http://127.1:8977/x',
      'http://0177.0.0.1:8977/x',
      'http://0x7f.0.0.1/',
      'http://0x7f000001/',
      'http://2130706433/',
      'http://127.000.000.001/',
      'http://8.8.8.08/',
      'http://1.2.3.256/',
    ]) {
      expect(lib.checkUrl(u, false).code, u).toBe('blocked_url');
      // with private hosts allowed the forms stay refused: only canonical IPv4 is accepted
      expect(lib.checkUrl(u, true).code, u).toBe('blocked_url');
    }
    expect(lib.checkUrl('http://93.184.215.14/x', false)).toMatchObject({
      ok: true,
      host: '93.184.215.14',
      port: 80,
    });
  });

  it('refuses names with an embedded private IPv4 (wildcard DNS) and reserved ranges', () => {
    for (const u of [
      'http://redir.127.0.0.1.nip.io:8978/redir',
      'http://127.0.0.1.nip.io:8977/api/health',
      'http://app-10-0-0-1.sslip.io/',
      'http://192-168-1-1.traefik.me/',
      'http://169.254.169.254.nip.io/latest/meta-data',
      'http://100.64.0.1/',
      'http://198.18.0.1/',
      'http://localhost./',
      'http://[::ffff:127.0.0.1]/',
    ]) {
      expect(lib.checkUrl(u, false).code, u).toBe('blocked_url');
    }
    expect(lib.checkUrl('https://www.chefkoch.de/rezepte/1', false)).toMatchObject({
      ok: true,
      host: 'www.chefkoch.de',
      port: 443,
    });
  });

  it('refuses characters URL parsers disagree on', () => {
    for (const u of [
      'http://example.com\\@127.0.0.1/',
      'http://exa mple.com/',
      'http://example.com/\nHost: x',
      'http://example.com/\u0000x',
      'http://example.com\u0001.evil/',
      'http://example.com/\u007f',
      'http://exämple.de/',
      'http://-bad.example/',
      'http://example.com:99999/',
    ]) {
      expect(lib.checkUrl(u, false).code, u).toBe('invalid_url');
    }
  });
});

describe('recipe import address check', () => {
  it('accepts only public addresses', () => {
    const allowed = [
      '93.184.215.14',
      '172.32.0.1',
      '2a00:1450:4001:82a::2004',
      '2002:5db8:d70e::1',
    ];
    const refused = [
      '127.0.0.1',
      '10.1.2.3',
      '169.254.169.254',
      '192.168.0.1',
      '0.0.0.0',
      '::1',
      '::',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      'fe80::1',
      'fd00::1',
      'fc00::1',
      '2001:db8::1',
      '2001:0:4136:e378::1',
      '2002:7f00:0001::1',
      '2002:c0a8:0101::1',
      '64:ff9b::7f00:1',
      'fe80::1%en0',
      'kein-ip',
    ];
    for (const ip of allowed) expect(lib.isPublicAddress(ip), ip).toBe(true);
    for (const ip of refused) expect(lib.isPublicAddress(ip), ip).toBe(false);
    expect(lib.parseIPv6('::ffff:1.2.3.4')).toEqual([0, 0, 0, 0, 0, 0xffff, 0x0102, 0x0304]);
    expect(lib.parseIPv6('1::2:3::4')).toBeNull();
  });

  it('parses resolver output from getent and dscacheutil', () => {
    expect(
      lib.parseGetent(
        '172.66.147.243  STREAM example.com\n172.66.147.243  DGRAM  example.com\n2606:4700::6812:1 STREAM example.com\n',
      ),
    ).toEqual(['172.66.147.243', '2606:4700::6812:1']);
    expect(
      lib.parseDscacheutil(
        'name: localtest.me\nip_address: 127.0.0.1\n\nname: localtest.me\nipv6_address: ::1\n',
      ),
    ).toEqual(['127.0.0.1', '::1']);
  });

  it('falls back to dscacheutil when getent is missing', () => {
    const run: Run = (name) => {
      if (name === 'getent') throw new Error('exec: "getent": executable file not found in $PATH');
      return 'name: a.example\nip_address: 93.184.215.14\n';
    };
    expect(lib.resolveHost('a.example', run)).toEqual(['93.184.215.14']);
    const noName: Run = () => {
      throw new Error('exit status 2');
    };
    expect(lib.resolveHost('nix.example', noName)).toEqual([]);
  });
});

describe('recipe import fetch', () => {
  it('pins curl to the checked address and never follows redirects itself', () => {
    const args = lib.curlArgs('https://r.example/p', 443, '93.184.215.14');
    expect(args[0]).toBe('-q');
    expect(args).toContain('--max-filesize');
    expect(args.slice(args.indexOf('--max-redirs'), args.indexOf('--max-redirs') + 2)).toEqual([
      '--max-redirs',
      '0',
    ]);
    expect(args.slice(args.indexOf('--proto'), args.indexOf('--proto') + 2)).toEqual([
      '--proto',
      '=http,https',
    ]);
    expect(args).not.toContain('-L');
    expect(args).not.toContain('--location');
    expect(args.slice(-4)).toEqual([
      '--connect-to',
      '::93.184.215.14:443',
      '--url',
      'https://r.example/p',
    ]);
    expect(lib.curlArgs('http://r.example/', 80, '2a00:1450::1')).toContain('::[2a00:1450::1]:80');
    expect(lib.curlArgs('http://127.0.0.1:9/', 9, null)).not.toContain('--connect-to');
  });

  it('splits curl output into body, status and redirect target', () => {
    expect(lib.parseCurlOutput(curlOut(302, '', 'http://x.example/a'))).toEqual({
      status: 302,
      redirect: 'http://x.example/a',
      html: '',
    });
    // a page that prints the marker itself cannot fake the status: the last one wins
    expect(lib.parseCurlOutput(curlOut(200, `a${META}302\nhttp://evil/`))).toMatchObject({
      status: 200,
      redirect: '',
    });
    expect(() => lib.parseCurlOutput('ohne Status')).toThrow();
  });

  it('refuses a redirect to a blocked address without requesting it', () => {
    const f = fakeRun(
      { 'redir.example': ['93.184.215.14'] },
      {
        'http://redir.example/redir': curlOut(302, '', 'http://127.0.0.1:8978/internal'),
        'http://127.0.0.1:8978/internal': curlOut(200, RECIPE_HTML),
      },
    );
    expect(lib.fetchPage('http://redir.example/redir', false, f.run)).toEqual({
      ok: false,
      code: 'blocked_url',
    });
    expect(f.curlUrls()).toHaveLength(1);
  });

  it('refuses a redirect to a name that resolves to a private address', () => {
    const f = fakeRun(
      { 'redir.example': ['93.184.215.14'], 'meta.example': ['169.254.169.254'] },
      {
        'http://redir.example/': curlOut(301, '', 'http://meta.example/latest/meta-data'),
        'http://meta.example/latest/meta-data': curlOut(200, 'secret'),
      },
    );
    expect(lib.fetchPage('http://redir.example/', false, f.run).code).toBe('blocked_url');
    expect(f.curlUrls()).toHaveLength(1);
  });

  it('refuses redirects to other schemes', () => {
    const f = fakeRun(
      { 'redir.example': ['93.184.215.14'] },
      { 'http://redir.example/': curlOut(302, '', 'file:///etc/passwd') },
    );
    expect(lib.fetchPage('http://redir.example/', false, f.run).code).toBe('blocked_url');
  });

  it('refuses names that resolve to loopback, also when only one address is private', () => {
    for (const ips of [['127.0.0.1'], ['::1'], ['93.184.215.14', '10.0.0.5']]) {
      const f = fakeRun(
        { 'localtest.example': ips },
        { 'http://localtest.example:8977/api/health': curlOut(200, '{}') },
      );
      expect(lib.fetchPage('http://localtest.example:8977/api/health', false, f.run)).toEqual({
        ok: false,
        code: 'blocked_url',
      });
      expect(f.curlUrls(), ips.join()).toHaveLength(0);
    }
  });

  it('fails on names that do not resolve, without calling curl', () => {
    const f = fakeRun({}, {});
    expect(() => lib.fetchPage('http://nix.example/', false, f.run)).toThrow(/resolve/);
    expect(f.curlUrls()).toHaveLength(0);
  });

  it('follows checked redirects to public hosts, pinning every hop', () => {
    const f = fakeRun(
      { 'r.example': ['93.184.215.14'], 'www.r.example': ['2a00:1450::1', '93.184.215.15'] },
      {
        'http://r.example/p': curlOut(301, '', 'https://www.r.example/p'),
        'https://www.r.example/p': curlOut(200, RECIPE_HTML),
      },
    );
    expect(lib.fetchPage('http://r.example/p', false, f.run)).toEqual({
      ok: true,
      status: 200,
      html: RECIPE_HTML,
      url: 'https://www.r.example/p',
    });
    const [first, second] = f.curlUrls();
    expect(first).toContain('::93.184.215.14:80');
    // IPv4 preferred when a name has both
    expect(second).toContain('::93.184.215.15:443');
  });

  it('stops after the redirect limit', () => {
    const pages: Record<string, string> = {};
    for (let i = 0; i <= lib.MAX_REDIRECTS + 1; i++) {
      pages[`http://loop.example/${i}`] = curlOut(302, '', `http://loop.example/${i + 1}`);
    }
    const f = fakeRun({ 'loop.example': ['93.184.215.14'] }, pages);
    expect(() => lib.fetchPage('http://loop.example/0', false, f.run)).toThrow(/redirects/);
    expect(f.curlUrls()).toHaveLength(lib.MAX_REDIRECTS + 1);
  });

  it('with private hosts allowed, skips resolution but still checks each hop', () => {
    const f = fakeRun(
      {},
      {
        'http://127.0.0.1:9/a': curlOut(302, '', 'http://127.0.0.1:9/b'),
        'http://127.0.0.1:9/b': curlOut(302, '', 'gopher://127.0.0.1:9/'),
      },
    );
    expect(lib.fetchPage('http://127.0.0.1:9/a', true, f.run).code).toBe('blocked_url');
    expect(f.calls.filter((c) => c.name === 'getent')).toHaveLength(0);
    expect(f.curlUrls()).toHaveLength(2);
    expect(f.curlUrls()[0]).not.toContain('--connect-to');
  });

  it('returns 3xx without a target and error statuses as they are', () => {
    const f = fakeRun(
      { 'r.example': ['93.184.215.14'] },
      { 'http://r.example/a': curlOut(304), 'http://r.example/b': curlOut(404, 'nope') },
    );
    expect(lib.fetchPage('http://r.example/a', false, f.run)).toMatchObject({
      ok: true,
      status: 304,
    });
    expect(lib.fetchPage('http://r.example/b', false, f.run)).toMatchObject({
      ok: true,
      status: 404,
    });
  });
});
