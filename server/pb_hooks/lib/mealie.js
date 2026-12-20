// Mealie recipes (ADR-0088): read-only access to the owner's Mealie instance. Users search
// Mealie recipes in Sumlife, open one and log N portions with per-serving nutrients. Nutrients
// come from Mealie's nutrition block when it is filled, otherwise from an AI estimate of the
// ingredient list (the text-logging AI path, lib/gemini.js), cached once per recipe version in
// the server-only collection `mealie_estimates` (migration 1797500000_mealie_estimates.js).
//
// Sumlife never writes to Mealie: every request below is a GET.
//
// Env: MEALIE_URL (internal URL, e.g. http://mealie:9000; unset = feature off),
// MEALIE_API_TOKEN (Mealie → Benutzerprofil → API-Tokens), MEALIE_PUBLIC_URL (optional https
// link „In Mealie öffnen“), MEALIE_GROUP_SLUG (optional, else read from /api/groups/self),
// MEALIE_RATE_LIMIT_PER_MINUTE (per user, default 240; images count too).
//
// The parsing and the request flow are plain functions with injected `deps`, so Node tests run
// them against a fake Mealie; the PocketBase glue (route handlers, cache, AI) is at the end.
// Load inside handlers with: const mealie = require(`${__hooks}/lib/mealie.js`);

/** Seconds to wait for Mealie; it is on the local Docker network and should answer fast. */
const TIMEOUT_SECONDS = 8;
const IMAGE_TIMEOUT_SECONDS = 10;
/** Largest image the proxy passes through (Mealie's min-original.webp is ~100 KB). */
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
/** Image variants Mealie generates for every recipe image. */
const IMAGE_FILES = {
  tiny: 'tiny-original.webp',
  min: 'min-original.webp',
  original: 'original.webp',
};
const IMAGE_TYPES = ['image/webp', 'image/jpeg', 'image/png'];
const DEFAULT_PER_PAGE = 20;
const MAX_PER_PAGE = 50;
const MAX_PAGE = 1000;
const MAX_QUERY_LENGTH = 100;
const MAX_SERVINGS = 100;
const MAX_INGREDIENTS = 60;
const MAX_INGREDIENT_LENGTH = 200;
/** Per-serving energy above this is treated as a typo in Mealie (ignored → estimate). */
const MAX_KCAL_PER_SERVING = 5000;
const DEFAULT_RATE_LIMIT_PER_MINUTE = 240;
const KJ_PER_KCAL = 4.184;
/** Salt = sodium × 2.5 (EU labelling rule). */
const SALT_PER_SODIUM = 2.5;
const NUTRIENT_KEYS = [
  'kcal',
  'kj',
  'protein_g',
  'carbs_g',
  'sugar_g',
  'fat_g',
  'sat_fat_g',
  'fibre_g',
  'salt_g',
];
/** Mealie recipe ids are UUIDs (with or without dashes). */
const ID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
/** Mealie slugs are ASCII (python-slugify): letters, digits, '-', '_' and '.'. */
const SLUG_RE = /^[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,199})$/;
const ESTIMATES = 'mealie_estimates';

const ERRORS = {
  not_configured: { status: 404, message: 'Mealie ist auf diesem Server nicht eingerichtet.' },
  unavailable: {
    status: 502,
    message: 'Mealie ist gerade nicht erreichbar. Bitte versuche es später erneut.',
  },
  unauthorized: {
    status: 502,
    message: 'Mealie hat den Zugriff abgelehnt. Bitte das Mealie-API-Token auf dem Server prüfen.',
  },
  not_found: { status: 404, message: 'Dieses Rezept gibt es in Mealie nicht (mehr).' },
  invalid_slug: { status: 400, message: 'Ungültige Rezept-Adresse.' },
  invalid_id: { status: 400, message: 'Ungültige Rezept-ID.' },
  invalid_size: { status: 400, message: 'Ungültige Bildgröße (tiny, min oder original).' },
  invalid_query: {
    status: 400,
    message: 'Der Suchbegriff ist zu lang (höchstens ' + MAX_QUERY_LENGTH + ' Zeichen).',
  },
  invalid_page: { status: 400, message: 'Ungültige Seite.' },
  invalid_servings: {
    status: 400,
    message: 'Die Portionenzahl muss größer als 0 und höchstens ' + MAX_SERVINGS + ' sein.',
  },
  image_not_found: { status: 404, message: 'Für dieses Rezept gibt es kein Bild.' },
  image_too_large: { status: 502, message: 'Das Rezeptbild ist zu groß.' },
  image_invalid: { status: 502, message: 'Mealie hat kein gültiges Bild geliefert.' },
  rate_limited: {
    status: 429,
    message: 'Zu viele Rezept-Anfragen in kurzer Zeit. Bitte warte einen Moment.',
  },
};

/** Messages when no nutrients could be determined (the recipe still opens). */
const ESTIMATE_ERRORS = {
  no_ingredients:
    'Das Rezept hat in Mealie weder Nährwerte noch Zutaten. Trage die Nährwerte in Mealie ein.',
  failed: 'Die Nährwerte konnten nicht geschätzt werden. Bitte versuche es später erneut.',
};

function mealieError(code) {
  const def = ERRORS[code] || ERRORS.unavailable;
  return { code: code, status: def.status, message: def.message };
}

/** Loads a sibling lib in the JSVM (__hooks) and in Node tests (relative path). */
function lib(name) {
  if (typeof __hooks !== 'undefined') return require(`${__hooks}/lib/${name}`);
  return require('./' + name);
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function round(value, decimals) {
  const f = Math.pow(10, decimals);
  return Math.round(value * f) / f;
}

function cleanString(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

// ---------------------------------------------------------------- settings

/**
 * Normalised http(s) base URL without trailing slash ('' when unset or not an http(s) URL).
 * The URL is admin-configured, so plain http is fine (internal Docker network).
 */
function normalizeBaseUrl(raw) {
  const s = String(raw || '').trim();
  if (!/^https?:\/\/[^\s/?#@]+(\/[^\s?#]*)?$/i.test(s)) return '';
  return s.replace(/\/+$/, '');
}

/** Mealie settings from the environment. Pure: `getenv` is passed in (Node tests). */
function resolveMealieSettings(getenv) {
  const env = function (name) {
    const v = getenv(name);
    return typeof v === 'string' ? v.trim() : '';
  };
  const url = normalizeBaseUrl(env('MEALIE_URL'));
  const publicUrl = normalizeBaseUrl(env('MEALIE_PUBLIC_URL'));
  const limit = Number(env('MEALIE_RATE_LIMIT_PER_MINUTE'));
  const group = env('MEALIE_GROUP_SLUG');
  return {
    enabled: !!url,
    url: url,
    token: env('MEALIE_API_TOKEN'),
    // the link is shown to users: only https
    publicUrl: /^https:\/\//i.test(publicUrl) ? publicUrl : '',
    groupSlug: SLUG_RE.test(group) ? group : '',
    rateLimit: isFinite(limit) && limit > 0 ? Math.floor(limit) : DEFAULT_RATE_LIMIT_PER_MINUTE,
  };
}

/** Settings from the process environment (JSVM only). */
function mealieSettings() {
  return resolveMealieSettings(function (name) {
    return $os.getenv(name);
  });
}

// ---------------------------------------------------------------- parsing

const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };

/**
 * First number in a German or English string: "350 kcal" → 350, "12,5 g" → 12.5,
 * "1.200 kcal" → 1200, "1,234.5" → 1234.5, "1 ½" → 1.5, "½" → 0.5, "2-3" → 2.
 * Numbers pass through; anything without a number → NaN.
 */
function parseNumber(raw) {
  if (typeof raw === 'number') return isFinite(raw) ? raw : NaN;
  if (typeof raw !== 'string') return NaN;
  const m = /(\d[\d.,]*)(?:\s*([½¼¾⅓⅔⅛]))?|([½¼¾⅓⅔⅛])/.exec(raw);
  if (!m) return NaN;
  if (m[3]) return FRACTIONS[m[3]];
  let s = m[1].replace(/[.,]+$/, '');
  const dot = s.indexOf('.') >= 0;
  const comma = s.indexOf(',') >= 0;
  if (dot && comma) {
    // the separator that comes last is the decimal one
    s =
      s.lastIndexOf(',') > s.lastIndexOf('.')
        ? s.replace(/\./g, '').replace(',', '.')
        : s.replace(/,/g, '');
  } else if (comma) {
    s = (s.match(/,/g) || []).length > 1 ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (dot) {
    // "1.200" (German thousands) vs "12.5" (English decimal)
    const parts = s.split('.');
    const thousands =
      parts.length > 2 || (parts[1].length === 3 && parts[0] !== '0' && parts[0].length <= 3);
    if (thousands) s = parts.join('');
  }
  let n = Number(s);
  if (!isFinite(n)) return NaN;
  if (m[2]) n += FRACTIONS[m[2]];
  return n;
}

/**
 * Servings from a yield text: "2 Portionen" → 2, "Für 4 Personen" → 4, "2 Wraps (1 Portion)" → 1
 * (a number before Portion/Person/Serving wins over the first number), "" → 0.
 */
function parseYield(text) {
  const s = String(text || '');
  const named = /(\d[\d.,]*(?:\s*[½¼¾⅓⅔⅛])?|[½¼¾⅓⅔⅛])\s*(?:portion|pers|serving|port\.)/i.exec(s);
  const n = parseNumber(named ? named[1] : s);
  if (!isFinite(n) || n <= 0) return 0;
  return Math.min(round(n, 2), MAX_SERVINGS);
}

/**
 * How many servings the recipe makes: recipeServings, else recipeYieldQuantity, else the number
 * in recipeYield, else 1. `source`: mealie | yield | default.
 */
function recipeServings(recipe) {
  const r = recipe || {};
  for (const key of ['recipeServings', 'recipeYieldQuantity']) {
    const n = parseNumber(r[key]);
    if (isFinite(n) && n > 0)
      return { servings: Math.min(round(n, 2), MAX_SERVINGS), source: 'mealie' };
  }
  const fromYield = parseYield(r.recipeYield);
  if (fromYield > 0) return { servings: fromYield, source: 'yield' };
  return { servings: 1, source: 'default' };
}

/** A nutrient value in grams: "12 g" / "12" → 12, "500 mg" → 0.5. NaN when missing. */
function gramsValue(raw) {
  const n = parseNumber(raw);
  if (!isFinite(n) || n < 0) return NaN;
  if (typeof raw === 'string' && /\d\s*mg\b/i.test(raw)) return n / 1000;
  if (typeof raw === 'string' && /\d\s*(µg|mcg)\b/i.test(raw)) return n / 1000000;
  return n;
}

/** Sodium in grams: Mealie stores milligrams ("350" / "350 mg"); "0,4 g" is grams. */
function sodiumGrams(raw) {
  const n = parseNumber(raw);
  if (!isFinite(n) || n < 0) return NaN;
  if (typeof raw === 'string' && /\d\s*g\b/i.test(raw) && !/\d\s*mg\b/i.test(raw)) return n;
  return n / 1000;
}

/** Energy in kcal: "350", "350 kcal", "1465 kJ" → 350. */
function kcalValue(raw) {
  const n = parseNumber(raw);
  if (!isFinite(n) || n < 0) return NaN;
  if (typeof raw === 'string' && /kj/i.test(raw) && !/kcal/i.test(raw)) return n / KJ_PER_KCAL;
  return n;
}

function emptyNutrients() {
  const n = {};
  for (const k of NUTRIENT_KEYS) n[k] = 0;
  return n;
}

/** Rounding like the app: energy integers, grams 1 decimal, salt 2 decimals. */
function roundNutrients(n) {
  const out = {};
  for (const k of NUTRIENT_KEYS) {
    const v = typeof n[k] === 'number' && isFinite(n[k]) ? n[k] : 0;
    out[k] = round(v, k === 'kcal' || k === 'kj' ? 0 : k === 'salt_g' ? 2 : 1);
  }
  return out;
}

/**
 * Per-serving nutrients from Mealie's `nutrition` block (schema.org NutritionInformation, per
 * serving, all strings or null). null when no energy and no macros are filled in.
 */
function nutritionFromMealie(nutrition) {
  if (!isObject(nutrition)) return null;
  const value = function (fn, key) {
    const v = fn(nutrition[key]);
    return isFinite(v) ? v : 0;
  };
  const out = emptyNutrients();
  out.kcal = value(kcalValue, 'calories');
  out.protein_g = value(gramsValue, 'proteinContent');
  out.carbs_g = value(gramsValue, 'carbohydrateContent');
  out.sugar_g = value(gramsValue, 'sugarContent');
  out.fat_g = value(gramsValue, 'fatContent');
  out.sat_fat_g = value(gramsValue, 'saturatedFatContent');
  out.fibre_g = value(gramsValue, 'fiberContent');
  out.salt_g = value(sodiumGrams, 'sodiumContent') * SALT_PER_SODIUM;
  const macros = out.protein_g + out.carbs_g + out.fat_g;
  if (out.kcal <= 0 && macros <= 0) return null;
  if (out.kcal <= 0) {
    // energy missing: Atwater factors
    out.kcal = out.protein_g * 4 + out.carbs_g * 4 + out.fat_g * 9 + out.fibre_g * 2;
  }
  if (out.kcal > MAX_KCAL_PER_SERVING) return null;
  out.kj = out.kcal * KJ_PER_KCAL;
  out.sugar_g = Math.min(out.sugar_g, out.carbs_g);
  out.sat_fat_g = Math.min(out.sat_fat_g, out.fat_g);
  return roundNutrients(out);
}

function multiply(n, factor) {
  const out = emptyNutrients();
  for (const k of NUTRIENT_KEYS) out[k] = (Number(n[k]) || 0) * factor;
  return out;
}

/** Ingredient lines as shown in Mealie ("150 g Kirschtomaten"); section titles are skipped. */
function ingredientLines(recipe) {
  const list = recipe && Array.isArray(recipe.recipeIngredient) ? recipe.recipeIngredient : [];
  const lines = [];
  for (const ing of list) {
    if (lines.length >= MAX_INGREDIENTS) break;
    if (typeof ing === 'string') {
      const s = cleanString(ing, MAX_INGREDIENT_LENGTH);
      if (s) lines.push(s);
      continue;
    }
    if (!isObject(ing)) continue;
    let text = cleanString(ing.display, MAX_INGREDIENT_LENGTH);
    if (!text) {
      const parts = [];
      const q = parseNumber(ing.quantity);
      if (isFinite(q) && q > 0) parts.push(String(round(q, 2)).replace('.', ','));
      if (isObject(ing.unit) && ing.unit.name) parts.push(ing.unit.name);
      if (isObject(ing.food) && ing.food.name) parts.push(ing.food.name);
      if (ing.note) parts.push(ing.note);
      text = cleanString(parts.join(' '), MAX_INGREDIENT_LENGTH);
    }
    if (!text) text = cleanString(ing.originalText, MAX_INGREDIENT_LENGTH);
    if (text) lines.push(text);
  }
  return lines;
}

/**
 * Text for the AI estimate (the text-logging prompt, lib/gemini.js buildTextPrompt): the whole
 * recipe, so the result is the total for all servings and does not depend on the servings count.
 * Kept below the text limit of the AI route by dropping trailing lines.
 */
function buildEstimateText(name, lines, maxLength) {
  const max = maxLength || 2000;
  const head =
    'Gericht nach dem Rezept „' +
    cleanString(name, 120) +
    '“, das ganze Rezept (alle Portionen zusammen). Zutaten mit Mengen:';
  let text = head;
  for (const line of lines) {
    const next = text + '\n- ' + line;
    if (next.length > max) break;
    text = next;
  }
  return text;
}

/** Total nutrients of AI items ({ grams, nutrients_per_100 }); null when there is no energy. */
function totalFromItems(items) {
  const total = emptyNutrients();
  for (const item of items || []) {
    const grams = Number(item.grams) || 0;
    const per100 = item.nutrients_per_100 || {};
    for (const k of NUTRIENT_KEYS) total[k] += ((Number(per100[k]) || 0) * grams) / 100;
  }
  if (!(total.kcal > 0)) return null;
  if (!(total.kj > 0)) total.kj = total.kcal * KJ_PER_KCAL;
  return roundNutrients(total);
}

// ---------------------------------------------------------------- output shapes

function isoDate(value) {
  return typeof value === 'string' ? value.slice(0, 40) : '';
}

function versionOf(raw) {
  return cleanString(raw.updatedAt || raw.dateUpdated || raw.update_at || '', 64);
}

function listItemOut(raw) {
  const servings = recipeServings(raw);
  return {
    id: String(raw.id),
    slug: String(raw.slug),
    name: cleanString(raw.name, 200) || String(raw.slug),
    description: cleanString(raw.description, 300),
    image: !!raw.image,
    servings: servings.servings,
    yield_text: cleanString(raw.recipeYield, 60),
    total_time: cleanString(raw.totalTime, 40),
    updated_at: isoDate(versionOf(raw)),
  };
}

function recipeLink(settings, groupSlug, slug) {
  if (!settings.publicUrl || !groupSlug) return '';
  return (
    settings.publicUrl + '/g/' + encodeURIComponent(groupSlug) + '/r/' + encodeURIComponent(slug)
  );
}

// ---------------------------------------------------------------- Mealie requests (GET only)

function headerValue(headers, name) {
  if (!headers) return '';
  const want = name.toLowerCase();
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() !== want) continue;
    const v = headers[k];
    return String(Array.isArray(v) ? v[0] || '' : v || '');
  }
  return '';
}

function requestHeaders(settings, accept) {
  const h = { Accept: accept };
  if (settings.token) h.Authorization = 'Bearer ' + settings.token;
  return h;
}

/** GET a JSON path from Mealie. Returns { ok, json } or { error } (never throws). */
function getJson(settings, path, deps) {
  let res;
  try {
    res = deps.send({
      url: settings.url + path,
      method: 'GET',
      headers: requestHeaders(settings, 'application/json'),
      timeout: TIMEOUT_SECONDS,
    });
  } catch (err) {
    return { error: mealieError('unavailable'), detail: String(err).split('\n')[0].slice(0, 200) };
  }
  const status = res.statusCode;
  if (status === 401 || status === 403) return { error: mealieError('unauthorized') };
  if (status === 404) return { error: mealieError('not_found') };
  if (status < 200 || status >= 300) {
    return { error: mealieError('unavailable'), detail: 'status ' + status };
  }
  let json = res.json;
  if (json === undefined || json === null) {
    try {
      json = JSON.parse(typeof res.raw === 'string' ? res.raw : '');
    } catch {
      json = null;
    }
  }
  if (!isObject(json)) return { error: mealieError('unavailable'), detail: 'invalid json' };
  return { ok: true, json: json };
}

/** Validates list parameters ({ q, page, per_page } strings or numbers). */
function listParams(input) {
  const q = cleanString(input && input.q !== undefined ? String(input.q) : '', 1000);
  if (q.length > MAX_QUERY_LENGTH) return { error: mealieError('invalid_query') };
  const page = input && input.page !== undefined && input.page !== '' ? Number(input.page) : 1;
  if (!(page >= 1 && page <= MAX_PAGE && Math.floor(page) === page)) {
    return { error: mealieError('invalid_page') };
  }
  let perPage =
    input && input.per_page !== undefined && input.per_page !== ''
      ? Number(input.per_page)
      : DEFAULT_PER_PAGE;
  if (!(perPage >= 1) || Math.floor(perPage) !== perPage)
    return { error: mealieError('invalid_page') };
  perPage = Math.min(perPage, MAX_PER_PAGE);
  return { value: { q: q, page: page, perPage: perPage } };
}

/** Search/list recipes. Returns { ok, value: { page, per_page, total, total_pages, items } }. */
function searchRecipes(settings, input, deps) {
  if (!settings.enabled) return { error: mealieError('not_configured') };
  const params = listParams(input);
  if (params.error) return params;
  const p = params.value;
  let qs = 'page=' + p.page + '&perPage=' + p.perPage + '&orderBy=name&orderDirection=asc';
  if (p.q) qs += '&search=' + encodeURIComponent(p.q);
  const res = getJson(settings, '/api/recipes?' + qs, deps);
  if (res.error) return res;
  const items = (Array.isArray(res.json.items) ? res.json.items : [])
    .filter(function (r) {
      return isObject(r) && typeof r.id === 'string' && typeof r.slug === 'string';
    })
    .filter(function (r) {
      return ID_RE.test(r.id) && SLUG_RE.test(r.slug);
    })
    .map(listItemOut);
  const total = Number(res.json.total);
  const totalPages = Number(res.json.total_pages);
  return {
    ok: true,
    value: {
      page: p.page,
      per_page: p.perPage,
      total: isFinite(total) && total >= 0 ? total : items.length,
      total_pages: isFinite(totalPages) && totalPages >= 0 ? totalPages : 1,
      items: items,
    },
  };
}

function servingsParam(raw) {
  if (raw === undefined || raw === null || raw === '') return { value: 0 };
  const n = typeof raw === 'number' ? raw : parseNumber(String(raw));
  if (!isFinite(n) || n <= 0 || n > MAX_SERVINGS) return { error: mealieError('invalid_servings') };
  return { value: round(n, 2) };
}

/** Group slug for the public link: MEALIE_GROUP_SLUG, else GET /api/groups/self (cached). */
function groupSlug(settings, deps) {
  if (settings.groupSlug) return settings.groupSlug;
  const cached = deps.cachedGroupSlug ? deps.cachedGroupSlug() : '';
  if (cached) return cached;
  const res = getJson(settings, '/api/groups/self', deps);
  const slug = res.ok && typeof res.json.slug === 'string' ? res.json.slug : '';
  if (!SLUG_RE.test(slug)) return '';
  if (deps.rememberGroupSlug) deps.rememberGroupSlug(slug);
  return slug;
}

/**
 * One recipe with servings and per-serving nutrients.
 * options: { servings?: number|string (override), estimate?: boolean (default false; always reuse valid cache) }.
 * deps: { send, cache?: { get(id, version), put(record) }, estimate?(text) → { ok, items, notes }
 * | { ok: false, message }, aiMock?: boolean }.
 * Returns { ok, value } or { error } (Mealie failures). A failed estimate is not an error: the
 * recipe comes back without nutrients and with `estimate_error`.
 */
function recipeDetail(settings, slug, options, deps) {
  if (!settings.enabled) return { error: mealieError('not_configured') };
  const s = String(slug || '');
  if (!SLUG_RE.test(s)) return { error: mealieError('invalid_slug') };
  const opts = options || {};
  const override = servingsParam(opts.servings);
  if (override.error) return override;
  const res = getJson(settings, '/api/recipes/' + encodeURIComponent(s), deps);
  if (res.error) return res;
  const raw = res.json;
  if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) {
    return { error: mealieError('unavailable'), detail: 'recipe without id' };
  }
  const base = recipeServings(raw);
  const servings = override.value > 0 ? override.value : base.servings;
  const lines = ingredientLines(raw);
  const version = versionOf(raw);
  const out = listItemOut(raw);
  out.slug = SLUG_RE.test(String(raw.slug)) ? String(raw.slug) : s;
  out.servings = servings;
  out.servings_source = override.value > 0 ? 'user' : base.source;
  out.mealie_servings = base.servings;
  out.ingredients = lines;
  out.nutrition_source = null;
  out.nutrients_total = null;
  out.nutrients_per_serving = null;
  out.estimate = null;
  out.estimate_error = null;

  const fromMealie = nutritionFromMealie(raw.nutrition);
  let total = null;
  if (fromMealie) {
    // Mealie's values are per serving of the recipe's own yield
    total = roundNutrients(multiply(fromMealie, base.servings));
    out.nutrition_source = 'mealie';
  } else {
    const cache = deps.cache;
    let cached = cache ? cache.get(raw.id, version) : null;
    // a mock estimate (dev/e2e) is never reused by a real AI provider and vice versa
    if (cached && !!cached.mock !== !!deps.aiMock) cached = null;
    if (cached) {
      total = cached.total;
      out.estimate = { cached: true, notes: cached.notes || '', items: cached.items || [] };
    } else if (lines.length === 0) {
      out.estimate_error = ESTIMATE_ERRORS.no_ingredients;
    } else if (opts.estimate === true) {
      const est = deps.estimate && deps.estimate(buildEstimateText(raw.name, lines));
      const estTotal = est && est.ok ? totalFromItems(est.items) : null;
      if (estTotal) {
        total = estTotal;
        const items = est.items.map(function (i) {
          return { name: String(i.name_de || ''), grams: Number(i.grams) || 0 };
        });
        out.estimate = { cached: false, notes: cleanString(est.notes, 500), items: items };
        if (cache) {
          cache.put({
            recipe_id: raw.id,
            version: version,
            servings: base.servings,
            total: total,
            items: items,
            notes: out.estimate.notes,
            mock: !!deps.aiMock,
          });
        }
      } else {
        out.estimate_error = (est && est.message) || ESTIMATE_ERRORS.failed;
      }
    }
    if (total) out.nutrition_source = 'estimate';
  }
  if (total) {
    out.nutrients_total = total;
    out.nutrients_per_serving = roundNutrients(multiply(total, 1 / servings));
  }
  out.mealie_url = settings.publicUrl
    ? recipeLink(settings, groupSlug(settings, deps), out.slug)
    : '';
  return { ok: true, value: out };
}

/** Image bytes of a recipe (only Mealie's recipe media path). Returns { ok, bytes, type }. */
function fetchImage(settings, id, size, deps) {
  if (!settings.enabled) return { error: mealieError('not_configured') };
  const recipeId = String(id || '');
  if (!ID_RE.test(recipeId)) return { error: mealieError('invalid_id') };
  const key = size === undefined || size === null || size === '' ? 'min' : String(size);
  if (!Object.prototype.hasOwnProperty.call(IMAGE_FILES, key)) {
    return { error: mealieError('invalid_size') };
  }
  let res;
  try {
    res = deps.send({
      url: settings.url + '/api/media/recipes/' + recipeId + '/images/' + IMAGE_FILES[key],
      method: 'GET',
      headers: requestHeaders(settings, 'image/webp,image/*'),
      timeout: IMAGE_TIMEOUT_SECONDS,
    });
  } catch (err) {
    return { error: mealieError('unavailable'), detail: String(err).split('\n')[0].slice(0, 200) };
  }
  if (res.statusCode === 404) return { error: mealieError('image_not_found') };
  if (res.statusCode === 401 || res.statusCode === 403)
    return { error: mealieError('unauthorized') };
  if (res.statusCode < 200 || res.statusCode >= 300) {
    return { error: mealieError('unavailable'), detail: 'status ' + res.statusCode };
  }
  const bytes = res.body || [];
  if (bytes.length > MAX_IMAGE_BYTES) return { error: mealieError('image_too_large') };
  const declared = headerValue(res.headers, 'Content-Type').split(';')[0].trim().toLowerCase();
  const sniffed = lib('gemini.js').sniffImageMime(bytes);
  if (bytes.length === 0 || IMAGE_TYPES.indexOf(declared) < 0 || sniffed !== declared) {
    return { error: mealieError('image_invalid') };
  }
  return { ok: true, bytes: bytes, type: sniffed };
}

// ---------------------------------------------------------------- PocketBase glue (JSVM only)

/** Estimate cache in `mealie_estimates`: one record per recipe id + version. */
function pocketbaseCache(app) {
  return {
    get: function (recipeId, version) {
      let r;
      try {
        r = app.findFirstRecordByFilter(ESTIMATES, 'recipe_id = {:id} && version = {:v}', {
          id: recipeId,
          v: version,
        });
      } catch {
        return null;
      }
      const parse = function (field, fallback) {
        try {
          return JSON.parse(r.getString(field) || 'null') || fallback;
        } catch {
          return fallback;
        }
      };
      const total = parse('nutrients', null);
      if (!isObject(total)) return null;
      return {
        total: roundNutrients(total),
        items: parse('items', []),
        notes: r.getString('notes'),
        mock: r.getBool('mock'),
      };
    },
    put: function (rec) {
      try {
        // older versions of the same recipe are stale now
        const old = app.findRecordsByFilter(ESTIMATES, 'recipe_id = {:id}', '', 0, 0, {
          id: rec.recipe_id,
        });
        for (const o of old) app.delete(o);
        const r = new Record(app.findCollectionByNameOrId(ESTIMATES));
        r.set('recipe_id', rec.recipe_id);
        r.set('version', rec.version);
        r.set('servings', rec.servings);
        r.set('nutrients', rec.total);
        r.set('items', rec.items);
        r.set('notes', rec.notes);
        r.set('mock', rec.mock);
        app.save(r);
      } catch (err) {
        // a parallel request may have stored the same version first (unique index)
        app.logger().warn('Mealie estimate not cached', 'error', String(err).slice(0, 200));
      }
    },
  };
}

/** The AI estimate through the text-logging path; counts against the user's AI rate limit. */
function pocketbaseEstimate(app, userId, settings) {
  return function (text) {
    const gemini = lib('gemini.js');
    const limit =
      Number($os.getenv('AI_RATE_LIMIT_PER_MINUTE')) || gemini.DEFAULT_RATE_LIMIT_PER_MINUTE;
    const storeKey = 'sumlife_ai_rate_' + userId;
    const step = gemini.rateLimitStep(app.store().get(storeKey) || '', Date.now(), limit, 60000);
    if (!step.allowed) return { ok: false, message: gemini.AI_ERRORS.local_rate_limit.message };
    app.store().set(storeKey, step.state);
    const request = { text: text };
    const started = Date.now();
    const result = gemini.runGemini('text', request, gemini.aiDeps(settings, 'text', request));
    if (!result.ok) {
      app
        .logger()
        .warn(
          'Mealie estimate failed',
          'provider',
          settings.provider,
          'code',
          result.error.code,
          'detail',
          result.detail,
        );
      return { ok: false, message: result.error.message };
    }
    app.logger().info('Mealie estimate', 'provider', settings.provider, 'ms', Date.now() - started);
    return { ok: true, items: result.value.items, notes: result.value.notes };
  };
}

/** deps for the request flow inside PocketBase. */
function pocketbaseDeps(app, userId) {
  const ai = lib('config.js').aiSettings();
  return {
    send: function (req) {
      return $http.send(req);
    },
    cache: pocketbaseCache(app),
    estimate: pocketbaseEstimate(app, userId, ai),
    aiMock: ai.mock,
    cachedGroupSlug: function () {
      return app.store().get('sumlife_mealie_group') || '';
    },
    rememberGroupSlug: function (slug) {
      app.store().set('sumlife_mealie_group', slug);
    },
  };
}

function sendError(e, err, headers) {
  if (headers) for (const k of Object.keys(headers)) e.response.header().set(k, String(headers[k]));
  return e.json(err.status, { status: err.status, message: err.message, data: { code: err.code } });
}

/** Per-user fixed-window limit for the Mealie routes. Returns null or a sent error. */
function checkRateLimit(e, settings) {
  const gemini = lib('gemini.js');
  const key = 'sumlife_mealie_rate_' + e.auth.id;
  const step = gemini.rateLimitStep(
    $app.store().get(key) || '',
    Date.now(),
    settings.rateLimit,
    60000,
  );
  if (!step.allowed) {
    return sendError(e, mealieError('rate_limited'), { 'Retry-After': step.retryAfterSeconds });
  }
  $app.store().set(key, step.state);
  return null;
}

function logFailure(what, result) {
  $app
    .logger()
    .warn(
      'Mealie request failed',
      'what',
      what,
      'code',
      result.error.code,
      'detail',
      result.detail || '',
    );
}

/** GET /api/sumlife/mealie/config → { enabled }. */
function handleConfig(e) {
  e.response.header().set('Cache-Control', 'no-store');
  return e.json(200, { enabled: mealieSettings().enabled });
}

/** GET /api/sumlife/mealie/recipes?q=&page=&per_page= */
function handleList(e) {
  const settings = mealieSettings();
  if (!settings.enabled) return sendError(e, mealieError('not_configured'));
  const limited = checkRateLimit(e, settings);
  if (limited) return limited;
  const q = e.request.url.query();
  const result = searchRecipes(
    settings,
    { q: q.get('q'), page: q.get('page'), per_page: q.get('per_page') },
    pocketbaseDeps($app, e.auth.id),
  );
  if (result.error) {
    if (result.error.status >= 500) logFailure('list', result);
    return sendError(e, result.error);
  }
  e.response.header().set('Cache-Control', 'no-store');
  return e.json(200, result.value);
}

/** GET /api/sumlife/mealie/recipes/{slug}?servings= */
function handleDetail(e) {
  const settings = mealieSettings();
  if (!settings.enabled) return sendError(e, mealieError('not_configured'));
  const limited = checkRateLimit(e, settings);
  if (limited) return limited;
  const result = recipeDetail(
    settings,
    e.request.pathValue('slug'),
    {
      servings: e.request.url.query().get('servings'),
      estimate: e.request.url.query().get('estimate') === 'true',
    },
    pocketbaseDeps($app, e.auth.id),
  );
  if (result.error) {
    if (result.error.status >= 500) logFailure('detail', result);
    return sendError(e, result.error);
  }
  e.response.header().set('Cache-Control', 'no-store');
  return e.json(200, result.value);
}

/** GET /api/sumlife/mealie/images/{id}?size=tiny|min|original */
function handleImage(e) {
  const settings = mealieSettings();
  if (!settings.enabled) return sendError(e, mealieError('not_configured'));
  const limited = checkRateLimit(e, settings);
  if (limited) return limited;
  const result = fetchImage(
    settings,
    e.request.pathValue('id'),
    e.request.url.query().get('size'),
    { send: (req) => $http.send(req) },
  );
  if (result.error) {
    if (result.error.status >= 500) logFailure('image', result);
    return sendError(e, result.error);
  }
  const h = e.response.header();
  h.set('Cache-Control', 'private, max-age=86400');
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Content-Security-Policy', "default-src 'none'");
  return e.blob(200, result.type, result.bytes);
}

/**
 * Mealie access for the MCP tools (lib/mcp.js): `enabled`, `search(input)` and
 * `recipe(slug, options)`; failures throw `{ mealieError: true, message }`.
 * `getDeps()` is called on first use (Node tests pass fake deps).
 */
function mcpAdapterFor(settings, getDeps) {
  let deps = null;
  const d = function () {
    if (!deps) deps = getDeps();
    return deps;
  };
  const unwrap = function (result) {
    if (result.error) throw { mealieError: true, message: result.error.message };
    return result.value;
  };
  return {
    enabled: settings.enabled,
    search: function (input) {
      return unwrap(searchRecipes(settings, input, d()));
    },
    recipe: function (slug, options) {
      return unwrap(recipeDetail(settings, slug, options, d()));
    },
  };
}

/** The MCP adapter inside PocketBase (JSVM only). */
function mcpAdapter(app, userId) {
  return mcpAdapterFor(mealieSettings(), function () {
    return pocketbaseDeps(app, userId);
  });
}

module.exports = {
  TIMEOUT_SECONDS,
  IMAGE_TIMEOUT_SECONDS,
  MAX_IMAGE_BYTES,
  IMAGE_FILES,
  DEFAULT_PER_PAGE,
  MAX_PER_PAGE,
  MAX_QUERY_LENGTH,
  MAX_SERVINGS,
  DEFAULT_RATE_LIMIT_PER_MINUTE,
  ERRORS,
  ESTIMATE_ERRORS,
  ID_RE,
  SLUG_RE,
  resolveMealieSettings,
  mealieSettings,
  parseNumber,
  parseYield,
  recipeServings,
  nutritionFromMealie,
  ingredientLines,
  buildEstimateText,
  totalFromItems,
  listParams,
  searchRecipes,
  recipeDetail,
  fetchImage,
  handleConfig,
  handleList,
  handleDetail,
  handleImage,
  mcpAdapterFor,
  mcpAdapter,
};
