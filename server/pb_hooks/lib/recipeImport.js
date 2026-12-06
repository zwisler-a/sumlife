// Recipe import from a URL (T16, DB-6): fetch the page, find the schema.org Recipe in its JSON-LD
// and return a draft { name, yield_servings, ingredients, source_url, image_url }. Ingredient lines
// are matched to foods on the client, where the user confirms every match.
//
// Pure helpers (URL check, JSON-LD extraction, mapping) run in Node unit tests too.
// Load inside handlers with: const recipeImport = require(`${__hooks}/lib/recipeImport.js`);

const USER_AGENT = 'Sumlife/0.1 (private self-hosted; recipe import)';
const TIMEOUT_S = 15;
const MAX_HTML_CHARS = 3000000;
const MAX_INGREDIENTS = 100;
const MAX_YIELD = 100;

const ERRORS = {
  invalid_url: 'Bitte eine gültige Webadresse (http oder https) eingeben.',
  blocked_url: 'Diese Adresse kann nicht importiert werden (lokales Netzwerk).',
  fetch_failed: 'Die Seite konnte nicht geladen werden. Bitte prüfe die Adresse.',
  no_recipe: 'Auf dieser Seite wurde kein Rezept gefunden.',
};

/** Whether hosts in private networks may be fetched (tests and special setups only). */
function allowPrivateHosts() {
  try {
    return $os.getenv('RECIPE_IMPORT_ALLOW_PRIVATE') === '1';
  } catch {
    return false;
  }
}

/** Parses a strict dotted-quad IPv4 ("1.2.3.4", decimal, no leading zeros); null otherwise. */
function parseIPv4(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(host));
  if (!m) return null;
  const parts = [m[1], m[2], m[3], m[4]];
  for (const p of parts) {
    if (p.length > 1 && p[0] === '0') return null;
    if (Number(p) > 255) return null;
  }
  return parts.map(Number);
}

/** Whether an IPv4 address (parts) is in a private, loopback, link-local or reserved range. */
function isPrivateIPv4Parts(p) {
  const a = p[0];
  const b = p[1];
  const c = p[2];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function isPrivateIPv4(host) {
  const p = parseIPv4(host);
  return p !== null && isPrivateIPv4Parts(p);
}

/** Expands an IPv6 literal (no brackets, no zone) into 8 numbers; null when it does not parse. */
function parseIPv6(value) {
  let s = String(value).toLowerCase();
  if (s.indexOf('%') >= 0 || !/^[0-9a-f:.]+$/.test(s)) return null;
  let tail = [];
  const v4 = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4) {
    const p = parseIPv4(v4[2]);
    if (!p) return null;
    tail = [(p[0] << 8) | p[1], (p[2] << 8) | p[3]];
    // keep "::" whole, drop the single ":" before the IPv4 part
    s = v4[1].endsWith('::') ? v4[1] : v4[1].slice(0, -1);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const toGroups = (part) => (part === '' ? [] : part.split(':'));
  const head = toGroups(halves[0]);
  const rest = halves.length === 2 ? toGroups(halves[1]) : [];
  const groups = [];
  for (const g of head.concat(rest)) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
  }
  const missing = 8 - tail.length - head.length - rest.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  for (const g of head) groups.push(parseInt(g, 16));
  for (let i = 0; i < (halves.length === 2 ? missing : 0); i++) groups.push(0);
  for (const g of rest) groups.push(parseInt(g, 16));
  return groups.concat(tail);
}

/**
 * Whether a resolved address may be fetched: public IPv4, or IPv6 in global unicast 2000::/3
 * (6to4 checked by its embedded IPv4; Teredo, documentation and ORCHID ranges refused).
 */
function isPublicAddress(ip) {
  const v4 = parseIPv4(ip);
  if (v4) return !isPrivateIPv4Parts(v4);
  const g = parseIPv6(ip);
  if (!g) return false;
  if ((g[0] & 0xe000) !== 0x2000) return false; // outside 2000::/3: ::1, ::ffff:…, fc00::/7, fe80::/10, …
  if (g[0] === 0x2001 && g[1] === 0) return false; // Teredo
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false; // documentation
  if (g[0] === 0x2001 && (g[1] & 0xfff0) === 0x0010) return false; // ORCHID
  if (g[0] === 0x2002) {
    return !isPrivateIPv4Parts([g[1] >> 8, g[1] & 0xff, g[2] >> 8, g[2] & 0xff]);
  }
  return true;
}

const HOST_RE = /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)*\.?$/;
const NUMERIC_LABEL_RE = /^(0x[0-9a-f]*|[0-9]+)$/i;

/** Whether a host name carries a private IPv4 inside it, like 127.0.0.1.nip.io or 10-0-0-1.sslip.io. */
function embedsPrivateIPv4(host) {
  const labels = host.split('.');
  for (let i = 0; i + 4 <= labels.length; i++) {
    if (isPrivateIPv4(labels.slice(i, i + 4).join('.'))) return true;
  }
  for (const label of labels) {
    const m = /(^|[^0-9])(\d{1,3}-\d{1,3}-\d{1,3}-\d{1,3})($|[^0-9])/.exec(label);
    if (m && isPrivateIPv4(m[2].replace(/-/g, '.'))) return true;
  }
  return false;
}

/** Whether a string holds an ASCII control character (U+0000–U+001F or U+007F). */
function hasControlChar(value) {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

/**
 * Checks a URL. Returns { ok: true, url, host, port } or { ok: false, code }. The host must be
 * a plain ASCII name or a dotted-quad IPv4; numeric shorthands (127.1, 0177.0.0.1, 0x7f.1,
 * 2130706433) and other parser-dependent forms are refused. Without `allowPrivate`, hosts that are
 * obviously local (localhost, *.local, *.internal, private/loopback/reserved IPv4, IPv6
 * literals, dotless names, names with an embedded private IPv4 such as 127.0.0.1.nip.io) are
 * refused. Names are additionally checked after DNS resolution in fetchPage.
 */
function checkUrl(value, allowPrivate) {
  const url = String(value || '').trim();
  if (url.length > 2000) return { ok: false, code: 'invalid_url' };
  // no whitespace, control characters or backslashes: URL parsers disagree on them
  if (/[\s\\]/.test(url) || hasControlChar(url)) return { ok: false, code: 'invalid_url' };
  const m = /^(https?):\/\/(?:[^@/?#]*@)?(\[[^\]]+\]|[^/?#:@]+)(?::(\d{1,5}))?([/?#].*)?$/i.exec(
    url,
  );
  if (!m) return { ok: false, code: 'invalid_url' };
  const scheme = m[1].toLowerCase();
  const port = m[3] ? Number(m[3]) : scheme === 'https' ? 443 : 80;
  if (port < 1 || port > 65535) return { ok: false, code: 'invalid_url' };
  const host = m[2].toLowerCase();
  if (host.startsWith('[')) {
    if (!allowPrivate || !parseIPv6(host.slice(1, -1))) return { ok: false, code: 'blocked_url' };
    return { ok: true, url: url, host: host, port: port };
  }
  if (!HOST_RE.test(host)) return { ok: false, code: 'invalid_url' };
  const bare = host.endsWith('.') ? host.slice(0, -1) : host;
  const labels = bare.split('.');
  if (NUMERIC_LABEL_RE.test(labels[labels.length - 1])) {
    // looks like an IP address: only the canonical dotted-quad form is accepted
    if (!parseIPv4(bare)) return { ok: false, code: 'blocked_url' };
  }
  if (!allowPrivate) {
    if (
      bare === 'localhost' ||
      bare.endsWith('.localhost') ||
      bare.endsWith('.local') ||
      bare.endsWith('.internal') ||
      bare.indexOf('.') < 0 ||
      isPrivateIPv4(bare) ||
      embedsPrivateIPv4(bare)
    ) {
      return { ok: false, code: 'blocked_url' };
    }
  }
  return { ok: true, url: url, host: bare, port: port };
}

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  auml: 'ä',
  ouml: 'ö',
  uuml: 'ü',
  Auml: 'Ä',
  Ouml: 'Ö',
  Uuml: 'Ü',
  szlig: 'ß',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  eacute: 'é',
  egrave: 'è',
};

/** Decodes HTML entities, strips tags and collapses whitespace. */
function cleanText(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&([a-z0-9]+);/gi, (all, name) =>
      ENTITIES[name] !== undefined ? ENTITIES[name] : all,
    )
    .replace(/\s+/g, ' ')
    .trim();
}

/** All JSON-LD blocks of a page that parse as JSON. */
function extractJsonLd(html) {
  const out = [];
  const re = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const raw = m[1]
      .trim()
      .replace(/^<!\[CDATA\[/, '')
      .replace(/\]\]>$/, '')
      .replace(/^<!--/, '')
      .replace(/-->$/, '')
      .trim();
    try {
      out.push(JSON.parse(raw));
    } catch {
      // some sites put raw newlines into strings
      try {
        out.push(JSON.parse(raw.replace(/[\r\n\t]+/g, ' ')));
      } catch {
        // ignore broken blocks
      }
    }
  }
  return out;
}

function isRecipeType(type) {
  const types = Array.isArray(type) ? type : [type];
  return types.some((t) => typeof t === 'string' && /(^|[/:])Recipe$/.test(t));
}

/** First schema.org Recipe node (searches arrays, @graph and nested objects). */
function findRecipe(node, depth) {
  const d = depth || 0;
  if (!node || typeof node !== 'object' || d > 8) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findRecipe(item, d + 1);
      if (found) return found;
    }
    return null;
  }
  if (isRecipeType(node['@type'])) return node;
  for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item']) {
    if (node[key]) {
      const found = findRecipe(node[key], d + 1);
      if (found) return found;
    }
  }
  return null;
}

/** Servings from recipeYield: 4, "4", "4 Portionen", ["4", "4 servings"] → 4 (default 1). */
function parseYield(value) {
  const list = Array.isArray(value) ? value : [value];
  for (const v of list) {
    if (typeof v === 'number' && v > 0) return Math.min(MAX_YIELD, Math.max(1, Math.round(v)));
    if (typeof v === 'string') {
      const m = /(\d+)/.exec(v);
      if (m && Number(m[1]) > 0) return Math.min(MAX_YIELD, Number(m[1]));
    }
  }
  return 1;
}

function imageUrl(value) {
  const v = Array.isArray(value) ? value[0] : value;
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && typeof v.url === 'string') return v.url;
  return '';
}

/** Maps a Recipe node to the import draft. */
function mapRecipe(recipe, sourceUrl) {
  const raw = recipe.recipeIngredient || recipe.ingredients || [];
  const lines = (Array.isArray(raw) ? raw : [raw])
    .map((x) => cleanText(typeof x === 'object' && x ? x.name || x.text || '' : x))
    .filter((x) => x !== '')
    .slice(0, MAX_INGREDIENTS);
  const image = imageUrl(recipe.image);
  return {
    name: cleanText(recipe.name || recipe.headline || '').slice(0, 200),
    yield_servings: parseYield(recipe.recipeYield),
    ingredients: lines,
    source_url: sourceUrl,
    image_url: /^https?:\/\//.test(image) ? image : '',
  };
}

/** Finds the recipe in an HTML page; null when there is none. */
function recipeFromHtml(html, sourceUrl) {
  const text = String(html || '').slice(0, MAX_HTML_CHARS);
  for (const block of extractJsonLd(text)) {
    const recipe = findRecipe(block, 0);
    if (recipe) return mapRecipe(recipe, sourceUrl);
  }
  return null;
}

const MAX_REDIRECTS = 5;
const WRITE_OUT_MARK = '\n--sumlife-curl-meta--\n';

/** Runs an external command (PocketBase JSVM) and returns its stdout; throws on a non-zero exit. */
function runCommand(name, args) {
  return toString($os.cmd(name, ...args).output());
}

/** Addresses from `getent ahosts` output (first column, unique). */
function parseGetent(output) {
  const out = [];
  for (const line of String(output || '').split('\n')) {
    const ip = line.trim().split(/\s+/)[0];
    if (ip && out.indexOf(ip) < 0) out.push(ip);
  }
  return out;
}

/** Addresses from macOS `dscacheutil -q host -a name …` output. */
function parseDscacheutil(output) {
  const out = [];
  const re = /^\s*ipv?6?_address:\s*(\S+)/gm;
  let m;
  while ((m = re.exec(String(output || '')))) {
    if (out.indexOf(m[1]) < 0) out.push(m[1]);
  }
  return out;
}

/**
 * Resolves a host name with the system resolver: `getent ahosts` (Linux, the Docker image) or
 * `dscacheutil` (macOS development). Returns [] when the name does not resolve.
 */
function resolveHost(host, run) {
  try {
    return parseGetent(run('getent', ['ahosts', host]));
  } catch (err) {
    if (!/not found|no such file/i.test(String(err))) return [];
  }
  try {
    return parseDscacheutil(run('dscacheutil', ['-q', 'host', '-a', 'name', host]));
  } catch {
    return [];
  }
}

/**
 * curl arguments for one request: no redirects followed, http(s) only, size and time limits,
 * no proxy and no ~/.curlrc. With `pin`, every connection goes to that address (`--connect-to`
 * with empty source host and port matches whatever host curl parses), so curl neither resolves
 * the name again nor reaches another host.
 */
function curlArgs(url, port, pin) {
  const args = [
    '-q',
    '--silent',
    '--show-error',
    '--proto',
    '=http,https',
    '--max-redirs',
    '0',
    '--max-time',
    String(TIMEOUT_S),
    '--connect-timeout',
    '10',
    '--max-filesize',
    String(MAX_HTML_CHARS),
    '--noproxy',
    '*',
    '--user-agent',
    USER_AGENT,
    '-H',
    'Accept: text/html,application/xhtml+xml',
    '-H',
    'Accept-Language: de-DE,de;q=0.9',
    '--write-out',
    WRITE_OUT_MARK + '%{http_code}\n%{redirect_url}',
  ];
  if (pin) {
    const target = pin.indexOf(':') >= 0 ? '[' + pin + ']' : pin;
    args.push('--connect-to', '::' + target + ':' + port);
  }
  args.push('--url', url);
  return args;
}

/** Splits curl's stdout into body, status and redirect target. */
function parseCurlOutput(output) {
  const text = String(output || '');
  const at = text.lastIndexOf(WRITE_OUT_MARK);
  if (at < 0) throw new Error('curl output without status');
  const meta = text.slice(at + WRITE_OUT_MARK.length).split('\n');
  return {
    status: Number(meta[0]) || 0,
    redirect: (meta[1] || '').trim(),
    html: text.slice(0, at),
  };
}

/**
 * Fetches a page (PocketBase JSVM) through curl. Every hop is checked: the URL with checkUrl,
 * and — unless private hosts are allowed — every address the name resolves to must be public;
 * the connection is then pinned to a checked address. Redirects are followed by hand (at most
 * MAX_REDIRECTS), each target checked the same way. Pages over MAX_HTML_CHARS bytes fail.
 *
 * Returns { ok: true, status, html, url } or { ok: false, code: 'blocked_url' }; throws on
 * network errors, unresolvable names and redirect loops. `run` replaces the command runner in
 * unit tests.
 */
function fetchPage(url, allowPrivate, run) {
  const exec = run || runCommand;
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const checked = checkUrl(current, allowPrivate);
    if (!checked.ok) return { ok: false, code: hop === 0 ? checked.code : 'blocked_url' };
    let pin = null;
    if (!allowPrivate) {
      const ips = parseIPv4(checked.host) ? [checked.host] : resolveHost(checked.host, exec);
      if (ips.length === 0) throw new Error('host does not resolve: ' + checked.host);
      if (ips.some((ip) => !isPublicAddress(ip))) return { ok: false, code: 'blocked_url' };
      pin = ips.find((ip) => parseIPv4(ip) !== null) || ips[0];
    }
    const res = parseCurlOutput(exec('curl', curlArgs(checked.url, checked.port, pin)));
    if (res.status >= 300 && res.status < 400 && res.redirect) {
      current = res.redirect;
      continue;
    }
    return { ok: true, status: res.status, html: res.html, url: checked.url };
  }
  throw new Error('too many redirects');
}

module.exports = {
  ERRORS,
  USER_AGENT,
  MAX_REDIRECTS,
  allowPrivateHosts,
  checkUrl,
  isPublicAddress,
  parseIPv6,
  parseGetent,
  parseDscacheutil,
  resolveHost,
  curlArgs,
  parseCurlOutput,
  cleanText,
  extractJsonLd,
  findRecipe,
  parseYield,
  mapRecipe,
  recipeFromHtml,
  fetchPage,
};
