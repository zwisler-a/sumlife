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

function isPrivateIPv4(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

/**
 * Checks a URL. Returns { ok: true, url } or { ok: false, code }. Without `allowPrivate`, hosts
 * that are obviously local (localhost, *.local, private/loopback IPv4, any IPv6 literal, bare
 * names without a dot) are refused.
 */
function checkUrl(value, allowPrivate) {
  const url = String(value || '').trim();
  if (url.length > 2000) return { ok: false, code: 'invalid_url' };
  const m = /^(https?):\/\/(?:[^@/?#]*@)?(\[[^\]]+\]|[^/?#:]+)(?::(\d{1,5}))?([/?#].*)?$/i.exec(
    url,
  );
  if (!m) return { ok: false, code: 'invalid_url' };
  const host = m[2].toLowerCase();
  if (!allowPrivate) {
    if (
      host.startsWith('[') ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.indexOf('.') < 0 ||
      isPrivateIPv4(host)
    ) {
      return { ok: false, code: 'blocked_url' };
    }
  }
  return { ok: true, url: url };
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

/** Fetches a page (PocketBase JSVM). Returns { status, html } or throws on network errors. */
function fetchPage(url) {
  const res = $http.send({
    url: url,
    method: 'GET',
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'de-DE,de;q=0.9',
    },
    timeout: TIMEOUT_S,
  });
  let html = '';
  if (res.body !== undefined && res.body !== null) html = toString(res.body);
  else if (typeof res.raw === 'string') html = res.raw;
  return { status: res.statusCode, html: html };
}

module.exports = {
  ERRORS,
  USER_AGENT,
  allowPrivateHosts,
  checkUrl,
  cleanText,
  extractJsonLd,
  findRecipe,
  parseYield,
  mapRecipe,
  recipeFromHtml,
  fetchPage,
};
